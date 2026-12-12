import MiniSearch from 'minisearch';

import type { ManifestRow } from './types';

export type SearchHit = { row: ManifestRow; score: number };

export function buildIndex(rows: ManifestRow[]): MiniSearch<ManifestRow> {
  const index = new MiniSearch<ManifestRow>({
    idField: 'date',
    fields: ['title', 'text', 'tagsText', 'peopleText'],
    storeFields: ['date'],
    extractField: (doc, field) => {
      if (field === 'tagsText') return doc.tags.join(' ');
      if (field === 'peopleText') return doc.people.join(' ');
      return (doc as unknown as Record<string, string>)[field];
    },
    searchOptions: { prefix: true, fuzzy: 0.2, boost: { title: 2, tagsText: 2, peopleText: 2 } },
  });
  index.addAll(rows);
  return index;
}

export function search(
  index: MiniSearch<ManifestRow>,
  rows: Record<string, ManifestRow>,
  query: string
): SearchHit[] {
  const q = query.trim();
  if (!q) return [];
  return index
    .search(q)
    .map((r) => ({ row: rows[r.id as string], score: r.score }))
    .filter((h) => h.row);
}
