import { ErrorBanner } from '@/components/error-banner';
import { MonthCalendar } from '@/components/month-calendar';
import { ThemedText } from '@/components/themed-text';
import { Button, Row, Screen } from '@/components/ui';
import { useArchive } from '@/lib/archive-context';

export default function CalendarScreen() {
  const { rows, user, signOut, syncStatus, refresh } = useArchive();
  return (
    <Screen>
      <ErrorBanner />
      <ThemedText type="subtitle">Calendar</ThemedText>
      <MonthCalendar rows={rows} />
      <Row style={{ justifyContent: 'space-between', marginTop: 24 }}>
        <ThemedText type="small" themeColor="textSecondary" style={{ flex: 1 }}>
          {user?.email}
        </ThemedText>
        <Button label={syncStatus === 'syncing' ? 'Syncing…' : 'Sync'} onPress={refresh} />
        <Button label="Sign out" onPress={signOut} />
      </Row>
    </Screen>
  );
}
