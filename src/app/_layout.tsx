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
      <Stack.Screen name="import" options={{ headerShown: true, title: 'Import' }} />
      <Stack.Screen name="import-photos" options={{ headerShown: true, title: 'Import' }} />
      <Stack.Screen name="places" options={{ headerShown: true, title: 'Places' }} />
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
