import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { formatShort } from '@/lib/dates';
import type { ManifestRow } from '@/lib/types';

import { DriveImage } from './media';
import { ThemedText } from './themed-text';

export function EntryCard({ row, label }: { row: ManifestRow; label?: string }) {
  const theme = useTheme();
  const details = [
    row.mediaCount ? `${row.mediaCount} ${row.mediaCount === 1 ? 'item' : 'items'}` : null,
    row.rating != null ? `${row.rating}/10` : null,
    row.tags.length ? row.tags.map((t) => `#${t}`).join(' ') : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/day/[date]', params: { date: row.date } })}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: theme.backgroundElement, opacity: pressed ? 0.8 : 1 },
      ]}>
      {row.coverFileId ? <DriveImage fileId={row.coverFileId} style={styles.cover} /> : null}
      <View style={styles.text}>
        <ThemedText type="small" themeColor="textSecondary">
          {label ?? formatShort(row.date)}
        </ThemedText>
        {row.title ? <ThemedText type="smallBold">{row.title}</ThemedText> : null}
        {row.snippet ? (
          <ThemedText type="small" numberOfLines={2}>
            {row.snippet}
          </ThemedText>
        ) : null}
        {details ? (
          <ThemedText type="small" themeColor="textSecondary">
            {details}
          </ThemedText>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', borderRadius: 14, overflow: 'hidden', minHeight: 72 },
  cover: { width: 88, height: '100%', minHeight: 88 },
  text: { flex: 1, padding: Spacing.three, gap: 2 },
});
