import { router, Stack } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button, Card, Row, Screen } from '@/components/ui';
import { useArchive } from '@/lib/archive-context';
import { hasScope, requestScope } from '@/lib/auth/google';
import { PHOTOS_PICKER_SCOPE } from '@/lib/config';
import {
  createSession,
  deleteSession,
  importPicks,
  listPicked,
  loadEntriesFor,
  planPicks,
  waitForPicks,
  type PickPlan,
  type PickProgress,
} from '@/lib/import/photos-picker';
import type { DayKey, Entry } from '@/lib/types';

type Step = 'access' | 'ready' | 'picking' | 'review' | 'importing' | 'done';

export default function ImportPhotosScreen() {
  const { archive, rows, refresh, reportError } = useArchive();
  const [step, setStep] = useState<Step>(() => (hasScope(PHOTOS_PICKER_SCOPE) ? 'ready' : 'access'));
  const [error, setError] = useState<string | null>(null);
  const [pickerUri, setPickerUri] = useState<string | null>(null);
  const [plan, setPlan] = useState<PickPlan | null>(null);
  const [entries, setEntries] = useState<Record<DayKey, Entry | null>>({});
  const [progress, setProgress] = useState<PickProgress | null>(null);
  const [result, setResult] = useState<{ days: number; added: number } | null>(null);
  const signal = useRef({ cancelled: false });
  const sessionId = useRef<string | null>(null);

  const grant = async () => {
    setError(null);
    if (await requestScope(PHOTOS_PICKER_SCOPE)) setStep('ready');
    else setError('Permission was not granted. Tick the Google Photos permission on Google’s screen.');
  };

  const pick = async () => {
    if (!archive) return;
    setError(null);
    // Open the window during the tap so the browser does not block it as a pop-up.
    const win = Platform.OS === 'web' ? window.open('', '_blank') : null;
    try {
      const session = await createSession();
      sessionId.current = session.id;
      setPickerUri(session.pickerUri);
      setStep('picking');
      signal.current = { cancelled: false };
      if (Platform.OS === 'web') {
        if (win) win.location.href = `${session.pickerUri}/autoclose`;
      } else {
        void WebBrowser.openBrowserAsync(session.pickerUri);
      }
      const picked = await waitForPicks(session, signal.current);
      if (!picked) {
        setStep('ready');
        return;
      }
      const items = await listPicked(session.id);
      const existing = await loadEntriesFor(archive, items, rows);
      setEntries(existing);
      setPlan(planPicks(items, existing));
      setStep('review');
    } catch (e) {
      win?.close();
      reportError(e);
      setStep('ready');
    }
  };

  const run = async () => {
    if (!archive || !plan) return;
    setStep('importing');
    try {
      setResult(await importPicks(archive, plan, entries, rows, setProgress));
      if (sessionId.current) void deleteSession(sessionId.current);
      await refresh();
      setStep('done');
    } catch (e) {
      reportError(e);
      await refresh();
      setError('The import stopped part-way. Pick the same photos again: ones already added are skipped.');
      setStep('ready');
    }
  };

  const newCount = plan?.days.reduce((n, d) => n + d.items.length, 0) ?? 0;

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Import from Google Photos' }} />
      <ThemedText type="subtitle">Import from Google Photos</ThemedText>
      <ThemedText themeColor="textSecondary">
        Pick photos in Google Photos and each one is added to the day it was taken. Google only lets the
        app read your picks for an hour, so a preview (up to 2048 pixels) is saved in that day’s Drive
        folder. Your full-quality original stays in Google Photos.
      </ThemedText>

      {step === 'access' ? (
        <Card>
          <ThemedText type="small">
            Google will ask you to let Life Archive see the photos you pick. It never sees anything you
            don’t pick.
          </ThemedText>
          <Button label="Allow photo picking" variant="primary" onPress={grant} />
        </Card>
      ) : null}

      {step === 'ready' ? (
        <Card>
          <ThemedText type="small">
            Tip: in Google Photos, select a whole day or a trip at once. Photos already in your diary
            (for example from your Drive folders) are skipped.
          </ThemedText>
          <Button label="Choose photos in Google Photos" variant="primary" onPress={pick} />
        </Card>
      ) : null}

      {step === 'picking' ? (
        <Card>
          <Row>
            <ActivityIndicator />
            <ThemedText type="smallBold">Waiting for you to finish picking in Google Photos…</ThemedText>
          </Row>
          {pickerUri ? (
            <Button
              label="Open Google Photos again"
              onPress={() =>
                Platform.OS === 'web'
                  ? window.open(`${pickerUri}/autoclose`, '_blank')
                  : Linking.openURL(pickerUri)
              }
            />
          ) : null}
          <Button
            label="Cancel"
            onPress={() => {
              signal.current.cancelled = true;
            }}
          />
        </Card>
      ) : null}

      {step === 'review' && plan ? (
        <Card>
          <ThemedText type="smallBold">
            {newCount} new {newCount === 1 ? 'photo' : 'photos'} across {plan.days.length}{' '}
            {plan.days.length === 1 ? 'day' : 'days'}
          </ThemedText>
          {plan.duplicates ? (
            <ThemedText type="small" themeColor="textSecondary">
              {plan.duplicates} already in your diary will be skipped.
            </ThemedText>
          ) : null}
          <Row>
            <Button label="Add them" variant="primary" onPress={run} disabled={newCount === 0} />
            <Button label="Pick again" onPress={() => setStep('ready')} />
          </Row>
        </Card>
      ) : null}

      {step === 'importing' ? (
        <Card>
          <Row>
            <ActivityIndicator />
            <ThemedText type="smallBold">
              Saving {progress?.done ?? 0} of {progress?.total ?? newCount}…
            </ThemedText>
          </Row>
          <ThemedText type="small" themeColor="textSecondary">
            Keep this page open until it finishes.
          </ThemedText>
        </Card>
      ) : null}

      {step === 'done' && result ? (
        <Card>
          <ThemedText type="smallBold">
            Done: {result.added} {result.added === 1 ? 'photo' : 'photos'} added to {result.days}{' '}
            {result.days === 1 ? 'day' : 'days'}.
          </ThemedText>
          <Row>
            <Button label="Open calendar" variant="primary" onPress={() => router.replace('/calendar')} />
            <Button label="Pick more" onPress={() => setStep('ready')} />
          </Row>
        </Card>
      ) : null}

      {error ? (
        <ThemedText type="small" themeColor="textSecondary">
          {error}
        </ThemedText>
      ) : null}
    </Screen>
  );
}
