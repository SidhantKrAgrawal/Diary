import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SignInScreen } from '@/components/sign-in';
import { ArchiveProvider, useArchive } from '@/lib/archive-context';

SplashScreen.preventAutoHideAsync();

function Gate() {
  const { authStatus } = useArchive();

  useEffect(() => {
    if (authStatus !== 'checking') SplashScreen.hideAsync();
  }, [authStatus]);

  if (authStatus === 'checking') return null;
  if (authStatus === 'signedOut') return <SignInScreen />;
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="day/[date]" options={{ headerShown: true, title: '' }} />
    </Stack>
  );
}

export default function RootLayout() {
  const colorScheme = useColorScheme();
  return (
    <SafeAreaProvider>
      <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
        <ArchiveProvider>
          <Gate />
        </ArchiveProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
