import { useEffect, useState } from 'react';

import { getAccessToken } from '@/lib/auth/google';
import { mediaUrl } from '@/lib/drive';
import { cachedMediaUri } from '@/lib/media-io';

type Loaded = { fileId: string; uri: string | null; error: string | null };

/** Loads a Drive file for display and returns a local or object URI once ready. */
export function useDriveMedia(fileId: string | undefined) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!fileId) return;
    let cancelled = false;
    getAccessToken()
      .then((token) => cachedMediaUri(fileId, mediaUrl(fileId), token))
      .then((uri) => !cancelled && setLoaded({ fileId, uri, error: null }))
      .catch(
        (e: unknown) =>
          !cancelled &&
          setLoaded({ fileId, uri: null, error: e instanceof Error ? e.message : String(e) })
      );
    return () => {
      cancelled = true;
    };
  }, [fileId]);

  // Ignore a result that belongs to a previous file.
  const current = loaded && loaded.fileId === fileId ? loaded : null;
  return { uri: current?.uri ?? null, error: current?.error ?? null };
}
