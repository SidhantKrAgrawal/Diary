import { Redirect, Stack, useLocalSearchParams } from 'expo-router';

import { DayEditor } from '@/components/day-editor';
import { ErrorBanner } from '@/components/error-banner';
import { Screen } from '@/components/ui';
import { formatShort, isDayKey, todayKey } from '@/lib/dates';

export default function DayScreen() {
  const { date } = useLocalSearchParams<{ date: string }>();
  if (!isDayKey(date) || date > todayKey()) return <Redirect href="/" />;
  return (
    <Screen>
      <Stack.Screen options={{ title: formatShort(date) }} />
      <ErrorBanner />
      <DayEditor key={date} date={date} />
    </Screen>
  );
}
