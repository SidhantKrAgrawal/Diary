import { ErrorBanner } from '@/components/error-banner';
import { MonthCalendar } from '@/components/month-calendar';
import { ThemedText } from '@/components/themed-text';
import { Button, Card, Row, Screen } from '@/components/ui';
import { router } from 'expo-router';
import { useArchive } from '@/lib/archive-context';

export default function CalendarScreen() {
  const { rows, user, signOut, syncStatus, refresh } = useArchive();
  return (
    <Screen>
      <ErrorBanner />
      <ThemedText type="subtitle">Calendar</ThemedText>
      <MonthCalendar rows={rows} />
      <Card>
        <ThemedText type="smallBold">Bring in your old photos</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Link the photo folders already in your Google Drive to the right days without copying them,
          or pick photos from Google Photos.
        </ThemedText>
        <Row>
          <Button label="Import photo folders" onPress={() => router.push('/import')} />
          <Button label="Import from Google Photos" onPress={() => router.push('/import-photos')} />
        </Row>
      </Card>
      <Card>
        <ThemedText type="smallBold">Where were they taken?</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Fill in places from the camera’s GPS and from what’s in the photos, and check the uncertain ones.
        </ThemedText>
        <Row>
          <Button label="Find places" onPress={() => router.push('/places')} />
        </Row>
      </Card>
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
