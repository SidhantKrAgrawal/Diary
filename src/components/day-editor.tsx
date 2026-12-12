import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { emptyEntry, isEntryEmpty, type NewMedia } from '@/lib/archive';
import { useArchive } from '@/lib/archive-context';
import { addDays, formatLong, monthDay, parseExifDate, todayKey } from '@/lib/dates';
import { PROMPT_LABELS, type DayKey, type Entry, type MediaItem } from '@/lib/types';

import { EntryCard } from './entry-card';
import { MediaGrid, VoiceNote } from './media';
import { ThemedText } from './themed-text';
import { Button, Card, Field, Row, SectionTitle } from './ui';
import { VoiceRecorder, type Recording } from './voice-recorder';

const AUTOSAVE_MS = 1500;

function parseList(text: string): string[] {
  return text
    .split(',')
    .map((s) => s.trim().replace(/^#/, ''))
    .filter(Boolean);
}

function confirm(title: string, message: string): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(window.confirm(`${title}\n\n${message}`));
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Remove', style: 'destructive', onPress: () => resolve(true) },
    ])
  );
}

function assetToMedia(asset: ImagePicker.ImagePickerAsset, origin: 'camera' | 'gallery'): NewMedia {
  const kind = asset.type === 'video' || asset.type === 'pairedVideo' ? 'video' : 'photo';
  const mimeType = asset.mimeType ?? (kind === 'video' ? 'video/mp4' : 'image/jpeg');
  const ext = mimeType.split('/')[1]?.replace('quicktime', 'mov') ?? 'bin';
  const exif = asset.exif as Record<string, unknown> | null | undefined;
  return {
    source: { uri: asset.uri, blob: asset.file ?? undefined },
    kind,
    mimeType,
    name: asset.fileName ?? `${kind}-${Date.now()}.${ext}`,
    takenAt: parseExifDate(exif?.DateTimeOriginal ?? exif?.DateTime),
    durationSec: asset.duration ? asset.duration / 1000 : undefined,
    origin,
  };
}

function yearsAgoLabel(current: DayKey, past: DayKey): string {
  const years = Number(current.slice(0, 4)) - Number(past.slice(0, 4));
  return `${years === 1 ? '1 year' : `${years} years`} ago · ${past.slice(0, 4)}`;
}

export function DayEditor({ date }: { date: DayKey }) {
  const theme = useTheme();
  const { archive, rows, saveEntry, reportError } = useArchive();
  const row = rows[date];

  const [entry, setEntry] = useState<Entry | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [upload, setUpload] = useState<{ done: number; total: number } | null>(null);
  const [tagsText, setTagsText] = useState('');
  const [peopleText, setPeopleText] = useState('');
  const [showPrompts, setShowPrompts] = useState(false);

  const entryRef = useRef<Entry | null>(null);
  const rowRef = useRef(row);
  useLayoutEffect(() => {
    entryRef.current = entry;
    rowRef.current = row;
  });

  // Load once per day: cached copy first, then the Drive copy.
  useEffect(() => {
    if (!archive) return;
    let cancelled = false;
    const apply = (e: Entry) => {
      if (cancelled) return;
      setEntry(e);
      setTagsText(e.tags.join(', '));
      setPeopleText(e.people.join(', '));
      setShowPrompts(Object.values(e.prompts).some(Boolean));
    };
    (async () => {
      const cached = await archive.cachedEntry(date);
      if (cached) apply(cached);
      try {
        const fresh = await archive.loadEntry(rowRef.current);
        if (fresh) apply(fresh);
        else if (!cached) apply(emptyEntry(date));
      } catch (e) {
        if (!cached) apply(emptyEntry(date));
        reportError(e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [archive, date, reportError]);

  const update = useCallback((patch: Partial<Entry>) => {
    setEntry((e) => (e ? { ...e, ...patch } : e));
    setDirty(true);
  }, []);

  const save = useCallback(async () => {
    const current = entryRef.current;
    if (!current) return;
    if (isEntryEmpty(current) && !rowRef.current) {
      setDirty(false);
      return;
    }
    setSaving(true);
    setDirty(false);
    try {
      await saveEntry(current);
    } catch {
      setDirty(true);
    } finally {
      setSaving(false);
    }
  }, [saveEntry]);

  // Autosave shortly after typing stops.
  useEffect(() => {
    if (!dirty || saving || upload) return;
    const t = setTimeout(save, AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [dirty, saving, upload, entry, save]);

  const addMedia = async (items: NewMedia[]) => {
    if (!archive || items.length === 0) return;
    setUpload({ done: 0, total: items.length });
    try {
      const added = await archive.uploadMedia(date, items, rowRef.current, (done, total) =>
        setUpload({ done, total })
      );
      setEntry((e) => (e ? { ...e, media: [...e.media, ...added] } : e));
      setDirty(true);
    } catch (e) {
      reportError(e);
    } finally {
      setUpload(null);
    }
  };

  const pickFromLibrary = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      allowsMultipleSelection: true,
      exif: true,
      quality: 1,
    });
    if (!res.canceled) await addMedia(res.assets.map((a) => assetToMedia(a, 'gallery')));
  };

  const takePhoto = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted && Platform.OS !== 'web') return;
    const res = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images', 'videos'],
      exif: true,
      quality: 1,
    });
    if (!res.canceled) await addMedia(res.assets.map((a) => assetToMedia(a, 'camera')));
  };

  const addRecording = (rec: Recording) =>
    addMedia([
      {
        source: { uri: rec.uri },
        kind: 'audio',
        mimeType: rec.mimeType,
        name: `voice-${date}-${new Date().toTimeString().slice(0, 5).replace(':', '')}.${rec.extension}`,
        durationSec: rec.durationSec,
        origin: 'recorder',
      },
    ]);

  const removeMedia = async (item: MediaItem) => {
    if (!archive) return;
    const what = item.kind === 'audio' ? 'voice note' : item.kind;
    const ok = await confirm(
      `Remove this ${what}?`,
      item.linked
        ? 'It is only removed from this day. The original stays in your Drive folder.'
        : 'It moves to the bin in your Google Drive, where you can restore it for 30 days.'
    );
    if (!ok) return;
    try {
      await archive.trashMedia(item);
      setEntry((e) => (e ? { ...e, media: e.media.filter((m) => m.id !== item.id) } : e));
      setDirty(true);
    } catch (e) {
      reportError(e);
    }
  };

  const onThisDay = useMemo(
    () =>
      Object.values(rows)
        .filter((r) => r.date !== date && monthDay(r.date) === monthDay(date) && r.date < date)
        .sort((a, b) => b.date.localeCompare(a.date)),
    [rows, date]
  );

  const status = upload
    ? `Uploading ${upload.done + 1 > upload.total ? upload.total : upload.done + 1} of ${upload.total}…`
    : saving
      ? 'Saving to Drive…'
      : dirty
        ? 'Unsaved changes'
        : row
          ? 'Saved to Drive'
          : '';

  const isToday = date === todayKey();
  const voiceNotes = entry?.media.filter((m) => m.kind === 'audio') ?? [];

  return (
    <View style={{ gap: Spacing.three }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Button
          label="‹ Previous"
          onPress={() => router.replace({ pathname: '/day/[date]', params: { date: addDays(date, -1) } })}
        />
        {!isToday ? (
          <Button
            label="Next ›"
            onPress={() => router.replace({ pathname: '/day/[date]', params: { date: addDays(date, 1) } })}
          />
        ) : null}
      </Row>

      <View>
        <ThemedText type="small" themeColor="textSecondary">
          {isToday ? 'Today' : ' '}
        </ThemedText>
        <ThemedText type="subtitle">{formatLong(date)}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {status || ' '}
        </ThemedText>
      </View>

      {onThisDay.length > 0 ? (
        <View style={{ gap: Spacing.two }}>
          <SectionTitle>On this day</SectionTitle>
          {onThisDay.map((r) => (
            <EntryCard
              key={r.date}
              row={r}
              label={yearsAgoLabel(date, r.date)}
            />
          ))}
        </View>
      ) : null}

      {!entry ? (
        <ThemedText themeColor="textSecondary">Loading…</ThemedText>
      ) : (
        <>
          <Field
            placeholder="Give the day a title (optional)"
            value={entry.title}
            onChangeText={(title) => update({ title })}
          />
          {entry.places.some((p) => p.name.trim()) ? (
            <ThemedText type="small" themeColor="textSecondary">
              📍 {entry.places.filter((p) => p.name.trim()).map((p) => p.name).join(' · ')}
            </ThemedText>
          ) : null}
          <Field
            placeholder="What happened today?"
            multiline
            value={entry.body}
            onChangeText={(body) => update({ body })}
            style={{ minHeight: 160 }}
          />

          <SectionTitle>Photos and videos</SectionTitle>
          <MediaGrid items={entry.media} onRemove={removeMedia} />
          <Row>
            <Button label="Add from gallery" onPress={pickFromLibrary} disabled={!!upload} />
            <Button label="Take a photo or video" onPress={takePhoto} disabled={!!upload} />
          </Row>

          <SectionTitle>Voice notes</SectionTitle>
          {voiceNotes.map((m) => (
            <VoiceNote key={m.id} item={m} onRemove={() => removeMedia(m)} />
          ))}
          <VoiceRecorder onRecorded={addRecording} disabled={!!upload} />

          <SectionTitle>Rating</SectionTitle>
          <Row>
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => {
              const selected = entry.rating === n;
              return (
                <Pressable
                  key={n}
                  accessibilityRole="button"
                  accessibilityLabel={`Rate ${n} out of 10`}
                  onPress={() => update({ rating: selected ? null : n })}
                  style={[
                    styles.rating,
                    { backgroundColor: selected ? theme.accent : theme.backgroundElement },
                  ]}>
                  <ThemedText type="smallBold" style={selected ? { color: '#fff' } : undefined}>
                    {n}
                  </ThemedText>
                </Pressable>
              );
            })}
          </Row>

          <Field
            label="Tags (comma separated)"
            placeholder="travel, friends, career"
            value={tagsText}
            onChangeText={(t) => {
              setTagsText(t);
              update({ tags: parseList(t) });
            }}
            autoCapitalize="none"
          />
          <Field
            label="People (comma separated)"
            placeholder="Who was part of today?"
            value={peopleText}
            onChangeText={(t) => {
              setPeopleText(t);
              update({ people: parseList(t) });
            }}
          />

          <Card>
            <Row style={{ justifyContent: 'space-between' }}>
              <ThemedText type="smallBold">Reflection prompts</ThemedText>
              <Button label={showPrompts ? 'Hide' : 'Show'} onPress={() => setShowPrompts((s) => !s)} />
            </Row>
            {showPrompts
              ? PROMPT_LABELS.map(({ key, label }) => (
                  <Field
                    key={key}
                    label={label}
                    multiline
                    value={entry.prompts[key] ?? ''}
                    onChangeText={(v) => update({ prompts: { ...entry.prompts, [key]: v } })}
                    style={{ minHeight: 64 }}
                  />
                ))
              : null}
          </Card>

          <Button
            label={dirty ? 'Save now' : 'Saved'}
            variant="primary"
            onPress={save}
            busy={saving}
            disabled={!dirty || !!upload}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  rating: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
