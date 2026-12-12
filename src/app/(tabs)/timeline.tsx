import { useMemo } from 'react';
import { FlatList, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EntryCard } from '@/components/entry-card';
import { ErrorBanner } from '@/components/error-banner';
import { ThemedText } from '@/components/themed-text';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useArchive } from '@/lib/archive-context';

export default function TimelineScreen() {
  const theme = useTheme();
  const { rows, syncStatus, refresh } = useArchive();
  const data = useMemo(
    () => Object.values(rows).sort((a, b) => b.date.localeCompare(a.date)),
    [rows]
  );
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }} edges={['top']}>
      <FlatList
        data={data}
        keyExtractor={(r) => r.date}
        refreshing={syncStatus === 'syncing'}
        onRefresh={refresh}
        contentContainerStyle={{ padding: Spacing.three, gap: Spacing.two, alignItems: 'center' }}
        ListHeaderComponent={
          <View style={{ width: '100%', maxWidth: MaxContentWidth, gap: Spacing.three }}>
            <ErrorBanner />
            <ThemedText type="subtitle">Timeline</ThemedText>
          </View>
        }
        ListEmptyComponent={
          <ThemedText themeColor="textSecondary">
            No days recorded yet. Start with today’s page.
          </ThemedText>
        }
        renderItem={({ item }) => (
          <View style={{ width: '100%', maxWidth: MaxContentWidth }}>
            <EntryCard row={item} />
          </View>
        )}
      />
    </SafeAreaView>
  );
}
