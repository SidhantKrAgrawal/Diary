import { useDeferredValue, useMemo, useState } from 'react';

import { EntryCard } from '@/components/entry-card';
import { ThemedText } from '@/components/themed-text';
import { Field, Screen } from '@/components/ui';
import { useArchive } from '@/lib/archive-context';
import { buildIndex, search } from '@/lib/search';

export default function SearchScreen() {
  const { rows } = useArchive();
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query);
  const index = useMemo(() => buildIndex(Object.values(rows)), [rows]);
  const hits = useMemo(() => search(index, rows, deferred), [index, rows, deferred]);

  return (
    <Screen>
      <ThemedText type="subtitle">Search</ThemedText>
      <Field
        placeholder="Words, #tags or people"
        value={query}
        onChangeText={setQuery}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
      />
      {deferred.trim() && hits.length === 0 ? (
        <ThemedText themeColor="textSecondary">No days match “{deferred.trim()}”.</ThemedText>
      ) : null}
      {hits.map((h) => (
        <EntryCard key={h.row.date} row={h.row} />
      ))}
    </Screen>
  );
}
