import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useDriveMedia } from '@/hooks/use-drive-media';
import { useTheme } from '@/hooks/use-theme';
import type { MediaItem } from '@/lib/types';

import { ThemedText } from './themed-text';
import { Button, Row } from './ui';

function Loading({ error }: { error: string | null }) {
  return (
    <View style={styles.center}>
      {error ? (
        <ThemedText type="small" themeColor="textSecondary">
          Couldn’t load
        </ThemedText>
      ) : (
        <ActivityIndicator />
      )}
    </View>
  );
}

export function DriveImage({ fileId, style }: { fileId: string; style?: object }) {
  const { uri, error } = useDriveMedia(fileId);
  if (!uri) return <View style={[style, styles.placeholder]}><Loading error={error} /></View>;
  return <Image source={{ uri }} style={style} contentFit="cover" transition={150} />;
}

function VideoPlayer({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri);
  return <VideoView player={player} style={styles.full} nativeControls contentFit="contain" />;
}

export function MediaViewer({ item, onClose }: { item: MediaItem | null; onClose: () => void }) {
  const { uri, error } = useDriveMedia(item?.driveFileId);
  return (
    <Modal visible={!!item} animationType="fade" onRequestClose={onClose} transparent>
      <View style={styles.viewer}>
        <View style={styles.viewerBody}>
          {!item ? null : !uri ? (
            <Loading error={error} />
          ) : item.kind === 'video' ? (
            <VideoPlayer uri={uri} />
          ) : (
            <Image source={{ uri }} style={styles.full} contentFit="contain" />
          )}
        </View>
        <Button label="Close" onPress={onClose} style={styles.close} />
      </View>
    </Modal>
  );
}

const PAGE = 24;

export function MediaGrid({
  items,
  onRemove,
}: {
  items: MediaItem[];
  onRemove?: (item: MediaItem) => void;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState<MediaItem | null>(null);
  const [showAll, setShowAll] = useState(false);
  const allVisual = items.filter((m) => m.kind !== 'audio');
  const visual = showAll ? allVisual : allVisual.slice(0, PAGE);
  if (visual.length === 0) return null;
  return (
    <>
      <View style={styles.grid}>
        {visual.map((m) => (
          <Pressable
            key={m.id}
            onPress={() => setOpen(m)}
            onLongPress={onRemove ? () => onRemove(m) : undefined}
            accessibilityLabel={m.kind === 'video' ? `Video ${m.name}` : `Photo ${m.name}`}
            style={[styles.tile, { backgroundColor: theme.backgroundElement }]}>
            {m.kind === 'photo' ? (
              <DriveImage fileId={m.driveFileId} style={styles.tileImage} />
            ) : (
              <View style={styles.center}>
                <ThemedText type="smallBold">Video</ThemedText>
                {m.durationSec ? (
                  <ThemedText type="small" themeColor="textSecondary">
                    {formatDuration(m.durationSec)}
                  </ThemedText>
                ) : null}
              </View>
            )}
          </Pressable>
        ))}
      </View>
      {allVisual.length > visual.length ? (
        <Button
          label={`Show all ${allVisual.length}`}
          onPress={() => setShowAll(true)}
          style={{ alignSelf: 'flex-start' }}
        />
      ) : null}
      {onRemove ? (
        <ThemedText type="small" themeColor="textSecondary">
          Tap to view. Long-press to remove.
        </ThemedText>
      ) : null}
      <MediaViewer item={open} onClose={() => setOpen(null)} />
    </>
  );
}

export function formatDuration(sec: number): string {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function AudioRow({ uri, item, onRemove }: { uri: string; item: MediaItem; onRemove?: () => void }) {
  const player = useAudioPlayer(uri);
  const status = useAudioPlayerStatus(player);
  const toggle = () => {
    if (status.playing) player.pause();
    else {
      if (status.duration && status.currentTime >= status.duration - 0.2) player.seekTo(0);
      player.play();
    }
  };
  return (
    <Row>
      <Button label={status.playing ? 'Pause' : 'Play'} onPress={toggle} />
      <ThemedText type="small" style={{ flex: 1 }}>
        {new Date(item.addedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
        {' · '}
        {formatDuration(status.currentTime)} / {formatDuration(status.duration || item.durationSec || 0)}
      </ThemedText>
      {onRemove ? <Button label="Remove" variant="danger" onPress={onRemove} /> : null}
    </Row>
  );
}

export function VoiceNote({ item, onRemove }: { item: MediaItem; onRemove?: () => void }) {
  const { uri, error } = useDriveMedia(item.driveFileId);
  if (!uri) return <Loading error={error} />;
  return <AudioRow uri={uri} item={item} onRemove={onRemove} />;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: Spacing.two },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  tile: { width: 104, height: 104, borderRadius: 12, overflow: 'hidden' },
  tileImage: { width: '100%', height: '100%' },
  viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', padding: Spacing.three },
  viewerBody: { flex: 1 },
  full: { width: '100%', height: '100%' },
  close: { alignSelf: 'center', marginBottom: Spacing.four },
});
