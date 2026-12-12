import { StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';
import { useArchive } from '@/lib/archive-context';

import { ThemedText } from './themed-text';
import { Button, Card, Screen } from './ui';

export function SignInScreen() {
  const { signIn, error } = useArchive();
  return (
    <Screen>
      <View style={styles.hero}>
        <ThemedText type="title">Life Archive</ThemedText>
        <ThemedText themeColor="textSecondary">
          One page for every day of your life: photos, videos, notes and voice notes, kept in your own
          Google Drive.
        </ThemedText>
      </View>
      <Card>
        <ThemedText type="small">
          Life Archive creates a folder called “Life Archive” in your Google Drive and can only see the
          files it puts there. Nothing is stored on any other server.
        </ThemedText>
        <Button label="Sign in with Google" variant="primary" onPress={signIn} />
        {error ? (
          <ThemedText type="small" themeColor="textSecondary">
            {error}
          </ThemedText>
        ) : null}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { gap: Spacing.three, marginTop: Spacing.six },
});
