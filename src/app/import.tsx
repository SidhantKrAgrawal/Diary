import { router, Stack } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button, Card, Field, Row, Screen, SectionTitle } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useArchive } from '@/lib/archive-context';
import { hasScope, requestScope } from '@/lib/auth/google';
import { DRIVE_READONLY_SCOPE } from '@/lib/config';
import { formatShort, isDayKey } from '@/lib/dates';
import { listChildren, searchFolders, type DriveItem } from '@/lib/drive';
import {
  applyImport,
  planImport,
  scanFolder,
  type ApplyProgress,
  type ScannedFile,
  type ScanProgress,
} from '@/lib/import/importer';

type Step = 'access' | 'browse' | 'scanning' | 'review' | 'importing' | 'done';
type Crumb = { id: string; name: string };

function FolderBrowser({ onChoose }: { onChoose: (folder: Crumb, path: Crumb[]) => void }) {
  const theme = useTheme();
  const { reportError } = useArchive();
  const [path, setPath] = useState<Crumb[]>([{ id: 'root', name: 'My Drive' }]);
  const [folders, setFolders] = useState<DriveItem[] | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<DriveItem[] | null>(null);
  const current = path[path.length - 1];

  const find = async () => {
    const q = query.trim();
    if (!q) return;
    setResults(null);
    try {
      setResults(await searchFolders(q));
    } catch (e) {
      setResults([]);
      reportError(e);
    }
  };

  useEffect(() => {
    let cancelled = false;
    listChildren(current.id, { foldersOnly: true })
      .then((f) => !cancelled && setFolders(f))
      .catch((e) => {
        if (!cancelled) setFolders([]);
        reportError(e);
      });
    return () => {
      cancelled = true;
    };
  }, [current.id, reportError]);

  const open = (next: Crumb[]) => {
    setFolders(null);
    setPath(next);
  };

  return (
    <View style={{ gap: Spacing.three }}>
      <ThemedText type="small" themeColor="textSecondary">
        Choose the folder that holds your organised photos, for example “Organised Photos”. Everything
        inside it is included. Folders backed up from your computer (under “Computers” in Drive) are
        easiest to find by name.
      </ThemedText>
      <Row>
        <View style={{ flex: 1, minWidth: 180 }}>
          <Field
            placeholder="Find a folder by name"
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={find}
            returnKeyType="search"
            autoCapitalize="none"
          />
        </View>
        <Button label="Find" onPress={find} disabled={!query.trim()} />
      </Row>
      {query.trim() && results ? (
        <View style={{ gap: Spacing.one }}>
          {results.length === 0 ? (
            <ThemedText type="small" themeColor="textSecondary">
              No folder called “{query.trim()}”.
            </ThemedText>
          ) : (
            results.map((f) => (
              <Pressable
                key={f.id}
                onPress={() => {
                  setResults(null);
                  setQuery('');
                  open([path[0], { id: f.id, name: f.name }]);
                }}
                style={({ pressed }) => [
                  styles.folder,
                  { backgroundColor: theme.backgroundElement, opacity: pressed ? 0.7 : 1 },
                ]}>
                <ThemedText>{f.name}</ThemedText>
                <ThemedText themeColor="textSecondary">Open ›</ThemedText>
              </Pressable>
            ))
          )}
        </View>
      ) : null}
      <Row>
        {path.map((c, i) => (
          <Pressable key={c.id} onPress={() => open(path.slice(0, i + 1))}>
            <ThemedText type="small" themeColor={i === path.length - 1 ? 'text' : 'textSecondary'}>
              {i > 0 ? '› ' : ''}
              {c.name}
            </ThemedText>
          </Pressable>
        ))}
      </Row>
      {current.id !== 'root' ? (
        <Button
          label={`Import everything in “${current.name}”`}
          variant="primary"
          onPress={() => onChoose(current, path)}
        />
      ) : null}
      {folders === null ? (
        <ActivityIndicator />
      ) : folders.length === 0 ? (
        <ThemedText type="small" themeColor="textSecondary">
          No folders inside.
        </ThemedText>
      ) : (
        <View style={{ gap: Spacing.one }}>
          {folders.map((f) => (
            <Pressable
              key={f.id}
              onPress={() => open([...path, { id: f.id, name: f.name }])}
              style={({ pressed }) => [
                styles.folder,
                { backgroundColor: theme.backgroundElement, opacity: pressed ? 0.7 : 1 },
              ]}>
              <ThemedText>{f.name}</ThemedText>
              <ThemedText themeColor="textSecondary">›</ThemedText>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

function dateRange(first?: string, last?: string): string {
  if (!first || !last) return '';
  return first === last ? formatShort(first) : `${formatShort(first)} to ${formatShort(last)}`;
}

export default function ImportScreen() {
  const { archive, rows, refresh, reportError } = useArchive();
  const [step, setStep] = useState<Step>(() => (hasScope(DRIVE_READONLY_SCOPE) ? 'browse' : 'access'));
  const [accessError, setAccessError] = useState<string | null>(null);
  const [root, setRoot] = useState<Crumb | null>(null);
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
  const [files, setFiles] = useState<ScannedFile[]>([]);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [overrideText, setOverrideText] = useState<Record<string, string>>({});
  const [applyProgress, setApplyProgress] = useState<ApplyProgress | null>(null);
  const [result, setResult] = useState<{ days: number; added: number } | null>(null);
  const signal = useRef({ cancelled: false });

  const plan = useMemo(() => planImport(files, overrides), [files, overrides]);
  const undatedCount = plan.undated.reduce((n, g) => n + g.files.length, 0);

  const grant = async () => {
    setAccessError(null);
    const ok = await requestScope(DRIVE_READONLY_SCOPE);
    if (ok) setStep('browse');
    else setAccessError('Read access was not granted. Tick the Drive permission on Google’s screen.');
  };

  const scan = async (folder: Crumb) => {
    setRoot(folder);
    setStep('scanning');
    signal.current = { cancelled: false };
    try {
      const found = await scanFolder(folder.id, setScanProgress, signal.current);
      setFiles(found);
      setStep('review');
    } catch (e) {
      reportError(e);
      setStep('browse');
    }
  };

  const runImport = async () => {
    if (!archive) return;
    setStep('importing');
    try {
      const res = await applyImport(archive, plan, rows, setApplyProgress);
      setResult(res);
      await refresh();
      setStep('done');
    } catch (e) {
      reportError(e);
      await refresh();
      setStep('review');
    }
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Import photo folders' }} />
      <ThemedText type="subtitle">Import your photo folders</ThemedText>

      {step === 'access' ? (
        <Card>
          <ThemedText>
            Life Archive will read your Drive folders and link each photo and video to the right day.
            Nothing is copied, moved or changed, so nothing takes extra storage.
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Google will ask you to allow Life Archive to see your Google Drive files. Because the app is
            in testing, you may see an “unverified app” notice first.
          </ThemedText>
          <Button label="Allow read access to my Drive" variant="primary" onPress={grant} />
          {accessError ? (
            <ThemedText type="small" themeColor="textSecondary">
              {accessError}
            </ThemedText>
          ) : null}
        </Card>
      ) : null}

      {step === 'browse' ? <FolderBrowser onChoose={scan} /> : null}

      {step === 'scanning' ? (
        <Card>
          <Row>
            <ActivityIndicator />
            <ThemedText type="smallBold">Scanning “{root?.name}”…</ThemedText>
          </Row>
          <ThemedText type="small">
            {scanProgress?.folders ?? 0} folders, {scanProgress?.files ?? 0} photos and videos found
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>
            {scanProgress?.current}
          </ThemedText>
          <Button
            label="Stop"
            onPress={() => {
              signal.current.cancelled = true;
            }}
          />
        </Card>
      ) : null}

      {step === 'review' ? (
        <>
          <Card>
            <ThemedText type="smallBold">
              {plan.totalFiles} photos and videos in “{root?.name}”
            </ThemedText>
            <ThemedText type="small">
              {plan.totalFiles - undatedCount} will be added to {plan.days.length} days.
              {undatedCount ? ` ${undatedCount} have no date yet (below).` : ''}
            </ThemedText>
            <Row>
              <Button
                label={`Add to ${plan.days.length} days`}
                variant="primary"
                onPress={runImport}
                disabled={plan.days.length === 0}
              />
              <Button label="Choose another folder" onPress={() => setStep('browse')} />
            </Row>
          </Card>

          {plan.undated.length ? (
            <>
              <SectionTitle>No date found</SectionTitle>
              <ThemedText type="small" themeColor="textSecondary">
                Type a date to put a whole folder on that day, or leave it out for now.
              </ThemedText>
              {plan.undated.map((g) => (
                <Card key={g.folder}>
                  <ThemedText type="smallBold">{g.folder}</ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {g.files.length} {g.files.length === 1 ? 'file' : 'files'} · {g.reason}
                    {g.hint ? ` (folder says ${g.hint})` : ''}
                  </ThemedText>
                  <Row>
                    <View style={{ flex: 1, minWidth: 160 }}>
                      <Field
                        placeholder="YYYY-MM-DD"
                        value={overrideText[g.folder] ?? ''}
                        onChangeText={(t) => setOverrideText((o) => ({ ...o, [g.folder]: t }))}
                        autoCapitalize="none"
                      />
                    </View>
                    <Button
                      label="Use this date"
                      disabled={!isDayKey(overrideText[g.folder] ?? '')}
                      onPress={() =>
                        setOverrides((o) => ({ ...o, [g.folder]: overrideText[g.folder] }))
                      }
                    />
                  </Row>
                </Card>
              ))}
            </>
          ) : null}

          <SectionTitle>Folders</SectionTitle>
          {plan.folders.map((f) => (
            <View key={f.folder} style={styles.summaryRow}>
              <ThemedText type="small" style={{ flex: 1 }}>
                {f.folder}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {f.files} · {dateRange(f.firstDay, f.lastDay) || 'no date'}
              </ThemedText>
            </View>
          ))}
        </>
      ) : null}

      {step === 'importing' ? (
        <Card>
          <Row>
            <ActivityIndicator />
            <ThemedText type="smallBold">Adding photos to your days…</ThemedText>
          </Row>
          <ThemedText type="small">
            {applyProgress
              ? `${Math.round((applyProgress.done / Math.max(applyProgress.total, 1)) * 100)}% · ${applyProgress.added} linked`
              : 'Starting'}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Keep this page open. If it stops, run the import again: days already done are skipped.
          </ThemedText>
        </Card>
      ) : null}

      {step === 'done' && result ? (
        <Card>
          <ThemedText type="smallBold">
            Done: {result.added} photos and videos linked across {result.days}{' '}
            {result.days === 1 ? 'day' : 'days'}.
          </ThemedText>
          <Row>
            <Button label="Open calendar" variant="primary" onPress={() => router.replace('/calendar')} />
            <Button label="Import another folder" onPress={() => setStep('browse')} />
          </Row>
        </Card>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  folder: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: Spacing.two + 2,
    paddingHorizontal: Spacing.three,
    borderRadius: 10,
  },
  summaryRow: { flexDirection: 'row', gap: Spacing.two, paddingVertical: 2 },
});
