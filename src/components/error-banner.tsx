import { useArchive } from '@/lib/archive-context';

import { ThemedText } from './themed-text';
import { Button, Card, Row } from './ui';

/** Shows the last sync error with a retry button. */
export function ErrorBanner() {
  const { error, syncStatus, refresh } = useArchive();
  if (!error || syncStatus !== 'error') return null;
  return (
    <Card>
      <ThemedText type="small">{error}</ThemedText>
      <Row>
        <Button label="Try again" onPress={refresh} />
      </Row>
    </Card>
  );
}
