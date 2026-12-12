import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { monthMatrix, todayKey } from '@/lib/dates';
import type { ManifestRow } from '@/lib/types';

import { ThemedText } from './themed-text';
import { Button, Row } from './ui';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function MonthCalendar({ rows }: { rows: Record<string, ManifestRow> }) {
  const theme = useTheme();
  const now = new Date();
  const [cursor, setCursor] = useState({ year: now.getFullYear(), month: now.getMonth() });
  const today = todayKey();
  const weeks = monthMatrix(cursor.year, cursor.month);
  const title = new Date(cursor.year, cursor.month, 1).toLocaleDateString(undefined, {
    month: 'long',
    year: 'numeric',
  });
  const shift = (delta: number) =>
    setCursor(({ year, month }) => {
      const d = new Date(year, month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  const daysWithEntries = weeks.flat().filter((d) => d && rows[d]).length;

  return (
    <View style={{ gap: Spacing.three, width: '100%', maxWidth: 560, alignSelf: 'center' }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Button label="‹" onPress={() => shift(-1)} />
        <View style={{ alignItems: 'center' }}>
          <ThemedText type="smallBold">{title}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {daysWithEntries} {daysWithEntries === 1 ? 'day' : 'days'} recorded
          </ThemedText>
        </View>
        <Button label="›" onPress={() => shift(1)} />
      </Row>
      <View style={styles.week}>
        {WEEKDAYS.map((w) => (
          <ThemedText key={w} type="small" themeColor="textSecondary" style={styles.weekday}>
            {w}
          </ThemedText>
        ))}
      </View>
      {weeks.map((week, i) => (
        <View key={i} style={styles.week}>
          {week.map((day, j) => {
            if (!day) return <View key={j} style={styles.cell} />;
            const row = rows[day];
            const future = day > today;
            return (
              <Pressable
                key={day}
                disabled={future}
                accessibilityLabel={`${day}${row ? ', has an entry' : ''}`}
                onPress={() => router.push({ pathname: '/day/[date]', params: { date: day } })}
                style={[
                  styles.cell,
                  styles.day,
                  {
                    backgroundColor: row ? theme.accent : theme.backgroundElement,
                    opacity: future ? 0.35 : 1,
                    borderColor: day === today ? theme.text : 'transparent',
                  },
                ]}>
                <ThemedText type="smallBold" style={row ? { color: '#fff' } : undefined}>
                  {Number(day.slice(8))}
                </ThemedText>
                {row?.mediaCount ? (
                  <ThemedText type="small" style={{ color: '#fff', fontSize: 10, lineHeight: 12 }}>
                    {row.mediaCount}
                  </ThemedText>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  week: { flexDirection: 'row', gap: Spacing.one },
  weekday: { flex: 1, textAlign: 'center' },
  cell: { flex: 1, aspectRatio: 1 },
  day: { borderRadius: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
});
