import { TabList, TabSlot, TabTrigger, Tabs, type TabTriggerSlotProps } from 'expo-router/ui';
import type { ComponentProps } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { ThemedText } from './themed-text';

type TabButtonProps = Omit<TabTriggerSlotProps, 'ref'> & Pick<ComponentProps<typeof Pressable>, 'ref'>;

function TabButton({ children, isFocused, ...props }: TabButtonProps) {
  const theme = useTheme();
  return (
    <Pressable {...props} style={({ pressed }) => [styles.tab, pressed && { opacity: 0.7 }]}>
      <View
        style={[
          styles.tabInner,
          { backgroundColor: isFocused ? theme.backgroundSelected : 'transparent' },
        ]}>
        <ThemedText type="smallBold" themeColor={isFocused ? 'text' : 'textSecondary'}>
          {children}
        </ThemedText>
      </View>
    </Pressable>
  );
}

/** Text tab bar: at the bottom on phones, at the top on the web. */
export default function AppTabs() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const web = Platform.OS === 'web';
  return (
    <Tabs style={{ flex: 1, flexDirection: web ? 'column-reverse' : 'column' }}>
      <TabSlot style={{ flex: 1 }} />
      <TabList
        style={[
          styles.bar,
          {
            backgroundColor: theme.backgroundElement,
            borderColor: theme.border,
            paddingBottom: web ? Spacing.two : Math.max(insets.bottom, Spacing.two),
          },
          web ? { borderBottomWidth: 1 } : { borderTopWidth: 1 },
        ]}>
        <TabTrigger name="today" href="/" asChild>
          <TabButton>Today</TabButton>
        </TabTrigger>
        <TabTrigger name="calendar" href="/calendar" asChild>
          <TabButton>Calendar</TabButton>
        </TabTrigger>
        <TabTrigger name="timeline" href="/timeline" asChild>
          <TabButton>Timeline</TabButton>
        </TabTrigger>
        <TabTrigger name="search" href="/search" asChild>
          <TabButton>Search</TabButton>
        </TabTrigger>
      </TabList>
    </Tabs>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    justifyContent: 'center',
    paddingTop: Spacing.two,
    paddingHorizontal: Spacing.two,
    gap: Spacing.one,
    alignSelf: 'stretch',
  },
  tab: { flex: 1, maxWidth: MaxContentWidth / 4 },
  tabInner: {
    alignItems: 'center',
    paddingVertical: Spacing.two,
    borderRadius: 10,
  },
});
