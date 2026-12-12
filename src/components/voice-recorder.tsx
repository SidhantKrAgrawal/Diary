import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { useState } from 'react';
import { Platform } from 'react-native';

import { ThemedText } from './themed-text';
import { formatDuration } from './media';
import { Button, Row } from './ui';

export type Recording = { uri: string; durationSec: number; mimeType: string; extension: string };

export function VoiceRecorder({
  onRecorded,
  disabled,
}: {
  onRecorded: (rec: Recording) => void;
  disabled?: boolean;
}) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const state = useAudioRecorderState(recorder, 250);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setError(null);
    const perm = await requestRecordingPermissionsAsync();
    if (!perm.granted) {
      setError('Microphone access is off. Turn it on in settings to record voice notes.');
      return;
    }
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
  };

  const stop = async () => {
    const durationSec = state.durationMillis / 1000;
    await recorder.stop();
    await setAudioModeAsync({ allowsRecording: false });
    const uri = recorder.uri;
    if (!uri) {
      setError('The recording could not be saved.');
      return;
    }
    const web = Platform.OS === 'web';
    onRecorded({
      uri,
      durationSec,
      mimeType: web ? 'audio/webm' : 'audio/mp4',
      extension: web ? 'webm' : 'm4a',
    });
  };

  return (
    <>
      <Row>
        {state.isRecording ? (
          <Button label="Stop and save" variant="primary" onPress={stop} />
        ) : (
          <Button label="Record a voice note" onPress={start} disabled={disabled} />
        )}
        {state.isRecording ? (
          <ThemedText type="small">Recording {formatDuration(state.durationMillis / 1000)}</ThemedText>
        ) : null}
      </Row>
      {error ? (
        <ThemedText type="small" themeColor="textSecondary">
          {error}
        </ThemedText>
      ) : null}
    </>
  );
}
