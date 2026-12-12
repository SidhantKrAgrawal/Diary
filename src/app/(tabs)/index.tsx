import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { DayEditor } from '@/components/day-editor';
import { ErrorBanner } from '@/components/error-banner';
import { Screen } from '@/components/ui';
import { todayKey } from '@/lib/dates';

export default function TodayScreen() {
  const [today, setToday] = useState(todayKey());

  // Roll over to the new day if the app stays open past midnight.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s === 'active' && setToday(todayKey()));
    const timer = setInterval(() => setToday(todayKey()), 60_000);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, []);

  return (
    <Screen>
      <ErrorBanner />
      <DayEditor key={today} date={today} />
    </Screen>
  );
}
