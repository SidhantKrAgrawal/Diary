import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import { Archive } from './archive';
import * as auth from './auth/google';
import { AuthRequiredError, type AuthUser } from './auth/types';
import type { Entry, Manifest, ManifestRow } from './types';

type AuthStatus = 'checking' | 'signedOut' | 'signedIn';
type SyncStatus = 'idle' | 'syncing' | 'error';

type ArchiveContextValue = {
  authStatus: AuthStatus;
  user: AuthUser | null;
  archive: Archive | null;
  rows: Record<string, ManifestRow>;
  syncStatus: SyncStatus;
  error: string | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
  saveEntry: (entry: Entry) => Promise<void>;
  reportError: (e: unknown) => void;
};

const ArchiveContext = createContext<ArchiveContextValue | null>(null);

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function ArchiveProvider({ children }: { children: ReactNode }) {
  const [authStatus, setAuthStatus] = useState<AuthStatus>('checking');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loaded, setLoaded] = useState<{ email: string; manifest: Manifest } | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
  const [error, setError] = useState<string | null>(null);

  const archive = useMemo(() => (user ? new Archive(user.email) : null), [user]);
  // Only show a manifest that belongs to the signed-in account.
  const manifest = archive && loaded?.email === archive.email ? loaded.manifest : null;
  const setManifest = useCallback(
    (m: Manifest) => archive && setLoaded({ email: archive.email, manifest: m }),
    [archive]
  );

  const reportError = useCallback((e: unknown) => {
    if (e instanceof AuthRequiredError) {
      setUser(null);
      setAuthStatus('signedOut');
      setError(e.message);
      return;
    }
    setError(messageOf(e));
  }, []);

  useEffect(() => {
    auth
      .restoreSession()
      .then((u) => {
        setUser(u);
        setAuthStatus(u ? 'signedIn' : 'signedOut');
      })
      .catch(() => setAuthStatus('signedOut'));
  }, []);

  const refresh = useCallback(async () => {
    if (!archive) return;
    setSyncStatus('syncing');
    try {
      setManifest(await archive.loadManifest());
      setSyncStatus('idle');
      setError(null);
    } catch (e) {
      setSyncStatus('error');
      reportError(e);
    }
  }, [archive, reportError, setManifest]);

  useEffect(() => {
    if (!archive) return;
    let cancelled = false;
    archive.cachedManifest().then((cached) => {
      if (cancelled || !cached) return;
      setLoaded((prev) => (prev?.email === archive.email ? prev : { email: archive.email, manifest: cached }));
    });
    // Sync from Drive after the cached copy is shown.
    void Promise.resolve().then(() => {
      if (!cancelled) return refresh();
    });
    return () => {
      cancelled = true;
    };
  }, [archive, refresh]);

  const signIn = useCallback(async () => {
    setError(null);
    try {
      const u = await auth.signIn();
      if (u) {
        setUser(u);
        setAuthStatus('signedIn');
      }
    } catch (e) {
      setError(messageOf(e));
    }
  }, []);

  const signOut = useCallback(async () => {
    try {
      await auth.signOut();
    } finally {
      setUser(null);
      setAuthStatus('signedOut');
    }
  }, []);

  const saveEntry = useCallback(
    async (entry: Entry) => {
      if (!archive) throw new AuthRequiredError();
      setSyncStatus('syncing');
      try {
        const next = await archive.saveEntry(entry, manifest?.rows[entry.date]);
        setManifest(next);
        setSyncStatus('idle');
      } catch (e) {
        setSyncStatus('error');
        reportError(e);
        throw e;
      }
    },
    [archive, manifest, reportError, setManifest]
  );

  const value: ArchiveContextValue = {
    authStatus,
    user,
    archive,
    rows: manifest?.rows ?? {},
    syncStatus,
    error,
    signIn,
    signOut,
    refresh,
    saveEntry,
    reportError,
  };

  return <ArchiveContext value={value}>{children}</ArchiveContext>;
}

export function useArchive(): ArchiveContextValue {
  const ctx = use(ArchiveContext);
  if (!ctx) throw new Error('useArchive must be used inside ArchiveProvider');
  return ctx;
}
