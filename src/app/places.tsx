import { router, Stack } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { DriveImage } from '@/components/media';
import { ThemedText } from '@/components/themed-text';
import { Button, Card, Field, Row, Screen, SectionTitle } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useArchive } from '@/lib/archive-context';
import { formatShort } from '@/lib/dates';
import {
  answerGroup,
  guessOf,
  placeStats,
  reviewQueue,
  syncDayPlaces,
  type PhotoGroup,
} from '@/lib/places/groups';
import { findPlaces, loadEntriesWithMedia, type FindProgress, type FindResult } from '@/lib/places/run';
import { loadPlaceSettings, savePlaceSettings, type PlaceSettings } from '@/lib/places/settings';
import type { Entry } from '@/lib/types';

const REVIEW_PAGE = 10;

function ReviewCard({
  group,
  onAnswer,
}: {
  group: PhotoGroup;
  onAnswer: (place: { name: string; lat?: number; lng?: number } | null) => Promise<void>;
}) {
  const guess = guessOf(group);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const answer = async (place: { name: string; lat?: number; lng?: number } | null) => {
    setBusy(true);
    try {
      await onAnswer(place);
    } finally {
      setBusy(false);
    }
  };
  const thumbs = group.items.filter((m) => m.mimeType.startsWith('image/')).slice(0, 4);
  const pct = guess ? Math.round(guess.confidence * 100) : 0;
  return (
    <Card>
      <ThemedText type="smallBold">
        {formatShort(group.date)} · {group.items.length} {group.items.length === 1 ? 'photo' : 'photos'}
      </ThemedText>
      {group.folder ? (
        <ThemedText type="small" themeColor="textSecondary">
          {group.folder}
        </ThemedText>
      ) : null}
      {thumbs.length ? (
        <View style={styles.thumbs}>
          {thumbs.map((m) => (
            <DriveImage key={m.id} fileId={m.driveFileId} style={styles.thumb} />
          ))}
        </View>
      ) : null}
      {guess?.name ? (
        <ThemedText>
          Best guess: <ThemedText type="smallBold">{guess.name}</ThemedText> ({pct}% sure)
        </ThemedText>
      ) : (
        <ThemedText>Couldn’t tell where this was. Type the place below.</ThemedText>
      )}
      {guess?.note ? (
        <ThemedText type="small" themeColor="textSecondary">
          {guess.note}
        </ThemedText>
      ) : null}
      <Row>
        {guess?.name ? (
          <Button
            label="Yes, that’s right"
            variant="primary"
            disabled={busy}
            onPress={() => answer({ name: guess.name, lat: guess.lat, lng: guess.lng })}
          />
        ) : null}
        {(guess?.alternatives ?? []).map((a) => (
          <Button key={a.name} label={a.name} disabled={busy} onPress={() => answer(a)} />
        ))}
      </Row>
      <Row>
        <View style={{ flex: 1, minWidth: 180 }}>
          <Field
            placeholder="Somewhere else? Type the place"
            value={typed}
            onChangeText={setTyped}
            onSubmitEditing={() => typed.trim() && answer({ name: typed.trim() })}
          />
        </View>
        <Button label="Save" disabled={busy || !typed.trim()} onPress={() => answer({ name: typed.trim() })} />
        <Button label="Don’t know" disabled={busy} onPress={() => answer(null)} />
      </Row>
    </Card>
  );
}

export default function PlacesScreen() {
  const { archive, rows, refresh, reportError, saveEntry } = useArchive();
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [loadProgress, setLoadProgress] = useState({ done: 0, total: 0 });
  const [settings, setSettings] = useState<PlaceSettings | null>(null);
  const [draft, setDraft] = useState<PlaceSettings>({ apiKey: '', homes: '' });
  const [editing, setEditing] = useState(false);
  const [progress, setProgress] = useState<FindProgress | null>(null);
  const [result, setResult] = useState<FindResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(REVIEW_PAGE);
  const signal = useRef({ cancelled: false });
  const started = useRef(false);

  useEffect(() => {
    loadPlaceSettings().then((s) => {
      setSettings(s);
      setDraft(s);
      setEditing(!s.apiKey);
    });
  }, []);

  const hasRows = Object.keys(rows).length > 0;
  useEffect(() => {
    if (!archive || !hasRows || started.current) return;
    started.current = true;
    loadEntriesWithMedia(archive, rows, setLoadProgress)
      .then(setEntries)
      .catch((e) => {
        started.current = false;
        reportError(e);
      });
  }, [archive, rows, hasRows, reportError]);

  const stats = useMemo(() => (entries ? placeStats(entries) : null), [entries]);
  const queue = useMemo(() => (entries ? reviewQueue(entries) : []), [entries]);
  const running = progress !== null;

  const saveSettings = async () => {
    await savePlaceSettings(draft);
    const s = { apiKey: draft.apiKey.trim(), homes: draft.homes.trim() };
    setSettings(s);
    setEditing(!s.apiKey);
  };

  const run = async () => {
    if (!archive || !entries || !settings) return;
    setError(null);
    setResult(null);
    signal.current = { cancelled: false };
    setProgress({ phase: 'nearby', done: 0, total: 0, filled: 0, named: 0, guessed: 0, review: 0 });
    try {
      const res = await findPlaces({
        archive,
        rows,
        entries,
        apiKey: settings.apiKey,
        homes: settings.homes,
        onProgress: setProgress,
        signal: signal.current,
      });
      setEntries(res.entries);
      setResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setProgress(null);
      await refresh();
    }
  };

  const answer = (group: PhotoGroup) => async (place: { name: string; lat?: number; lng?: number } | null) => {
    const entry = entries?.find((e) => e.date === group.date);
    if (!entry) return;
    const updated = syncDayPlaces(answerGroup(entry, group.key, place));
    try {
      await saveEntry(updated);
      setEntries((list) => list?.map((e) => (e.date === updated.date ? { ...updated } : e)) ?? null);
    } catch {
      // saveEntry already shows the error.
    }
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Places' }} />
      <ThemedText type="subtitle">Where were your photos taken?</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Places come from the camera’s GPS first, named with OpenStreetMap. Photos without GPS borrow it from a
        photo taken around the same time. For the rest, Gemini looks at a few photos from each event and the
        folder names, and asks you when it isn’t sure. Without a Gemini key, you get a suggestion from nearby
        days to confirm instead. Your photos in Drive are not changed.
      </ThemedText>

      {!entries ? (
        <Card>
          <Row>
            <ActivityIndicator />
            <ThemedText type="small">
              {hasRows
                ? `Reading your diary… ${loadProgress.done} of ${loadProgress.total} days`
                : 'Reading your diary…'}
            </ThemedText>
          </Row>
        </Card>
      ) : stats ? (
        <Card>
          <ThemedText type="smallBold">
            {stats.located} of {stats.photos} {stats.photos === 1 ? 'photo has' : 'photos have'} a place
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {stats.missing} without a place yet · {stats.review} {stats.review === 1 ? 'guess' : 'guesses'} to check
          </ThemedText>
        </Card>
      ) : null}

      {settings ? (
        <Card>
          <ThemedText type="smallBold">Gemini key (free, optional)</ThemedText>
          {editing ? (
            <>
              <ThemedText type="small" themeColor="textSecondary">
                Guessing places from photos uses Google’s Gemini on its free tier. Get a free key at
                aistudio.google.com (Get API key) and paste it here; no card needed. It is kept only on this
                device and sent only to Google. Each event sends up to 4 small copies of its photos. The free tier
                allows a limited number of guesses a day: if it runs out, run it again the next day.
              </ThemedText>
              <Field
                label="Gemini API key"
                placeholder="AIza…"
                value={draft.apiKey}
                onChangeText={(apiKey) => setDraft((d) => ({ ...d, apiKey }))}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
              />
              <Field
                label="Where you lived, and when (optional, helps the guesses)"
                placeholder={'2019–2023: Bhubaneswar, India\n2023 onwards: London, UK'}
                value={draft.homes}
                onChangeText={(homes) => setDraft((d) => ({ ...d, homes }))}
                multiline
                style={{ minHeight: 72 }}
              />
              <Row>
                <Button label="Save" variant="primary" onPress={saveSettings} />
                {settings.apiKey ? <Button label="Cancel" onPress={() => setEditing(false)} /> : null}
              </Row>
            </>
          ) : (
            <Row>
              <ThemedText type="small" themeColor="textSecondary" style={{ flex: 1 }}>
                Saved on this device.{settings.homes ? ` Places lived: ${settings.homes.replace(/\n/g, '; ')}` : ''}
              </ThemedText>
              <Button
                label="Change"
                onPress={() => {
                  setDraft(settings);
                  setEditing(true);
                }}
              />
            </Row>
          )}
        </Card>
      ) : null}

      {entries && !running ? (
        <Row>
          <Button
            label={settings?.apiKey ? 'Find places' : 'Find places (no AI)'}
            variant="primary"
            onPress={run}
            disabled={!stats || stats.missing === 0}
          />
          {stats && stats.missing === 0 ? (
            <ThemedText type="small" themeColor="textSecondary">
              Every photo has a place or a guess.
            </ThemedText>
          ) : null}
        </Row>
      ) : null}

      {running && progress ? (
        <Card>
          <Row>
            <ActivityIndicator />
            <ThemedText type="smallBold">
              {progress.phase === 'saving'
                ? 'Saving to your diary…'
                : progress.phase === 'nearby'
                  ? 'Copying camera GPS to nearby photos…'
                  : progress.phase === 'naming'
                    ? `Naming GPS spots ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…`
                    : `Looking at event ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…`}
            </ThemedText>
          </Row>
          <ThemedText type="small" themeColor="textSecondary">
            {progress.filled} filled from camera GPS · {progress.named} named · {progress.guessed} guessed ·{' '}
            {progress.review} to check.
            Keep this page open; what’s done is saved as it goes.
          </ThemedText>
          <Button label="Stop" onPress={() => (signal.current.cancelled = true)} />
        </Card>
      ) : null}

      {result && !running ? (
        <Card>
          <ThemedText type="smallBold">
            {result.stoppedEarly ? 'Stopped. ' : 'Done. '}
            {result.filled} {result.filled === 1 ? 'photo' : 'photos'} filled from camera GPS, {result.named} named,{' '}
            {result.guessed} {result.guessed === 1 ? 'event' : 'events'} guessed.
          </ThemedText>
          {result.review ? (
            <ThemedText type="small" themeColor="textSecondary">
              {result.review} {result.review === 1 ? 'guess needs' : 'guesses need'} a quick check below.
            </ThemedText>
          ) : null}
          {result.notice ? <ThemedText type="small">{result.notice}</ThemedText> : null}
          {result.done < result.total || result.stoppedEarly ? (
            <ThemedText type="small" themeColor="textSecondary">
              Run it again any time to carry on from where it stopped.
            </ThemedText>
          ) : null}
        </Card>
      ) : null}

      {error ? (
        <ThemedText type="small" themeColor="textSecondary">
          {error}
        </ThemedText>
      ) : null}

      {queue.length ? (
        <View style={{ gap: Spacing.three }}>
          <SectionTitle>Check these ({queue.length})</SectionTitle>
          {queue.slice(0, shown).map((g) => (
            <ReviewCard key={g.key} group={g} onAnswer={answer(g)} />
          ))}
          {queue.length > shown ? (
            <Button label={`Show more (${queue.length - shown} left)`} onPress={() => setShown((n) => n + REVIEW_PAGE)} />
          ) : null}
        </View>
      ) : null}

      <Button label="Open calendar" onPress={() => router.replace('/calendar')} />
      <ThemedText type="small" themeColor="textSecondary">
        Place names © OpenStreetMap contributors.
      </ThemedText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  thumbs: { flexDirection: 'row', gap: Spacing.two, flexWrap: 'wrap' },
  thumb: { width: 96, height: 96, borderRadius: 8 },
});
