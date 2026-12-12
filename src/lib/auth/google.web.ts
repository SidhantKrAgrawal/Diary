// Web Google sign-in, using Google Identity Services' OAuth token client.
// Tokens last about an hour; they are kept in sessionStorage for the browser tab.
import { DRIVE_FILE_SCOPE, GOOGLE_WEB_CLIENT_ID } from '../config';
import { AuthRequiredError, type AuthUser } from './types';

type TokenResponse = { access_token?: string; expires_in?: number; error?: string; scope?: string };
type TokenClient = { requestAccessToken: (overrides?: { prompt?: string }) => void };
type GoogleOAuth2 = {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (res: TokenResponse) => void;
    error_callback?: (err: { type: string }) => void;
  }) => TokenClient;
  revoke: (token: string, done: () => void) => void;
};

declare global {
  interface Window {
    google?: { accounts: { oauth2: GoogleOAuth2 } };
  }
}

const BASE_SCOPES = ['openid', 'email', 'profile', DRIVE_FILE_SCOPE];
const STORAGE_KEY = 'life-archive.web-token';
// Extra permissions the person has granted (such as Drive read access for the importer), kept so
// later token refreshes ask for the same set.
const EXTRA_SCOPES_KEY = 'life-archive.extra-scopes';

function extraScopes(): string[] {
  try {
    return JSON.parse(localStorage.getItem(EXTRA_SCOPES_KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}

function scopeString(): string {
  return [...BASE_SCOPES, ...extraScopes()].join(' ');
}
const EXPIRY_MARGIN_MS = 60 * 1000;

type Stored = { token: string; expiresAt: number; user: AuthUser };

let scriptPromise: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = 'https://accounts.google.com/gsi/client';
      el.async = true;
      el.onload = () => resolve();
      el.onerror = () => {
        scriptPromise = null;
        reject(new Error('Could not load Google sign-in. Check your connection.'));
      };
      document.head.appendChild(el);
    });
  }
  return scriptPromise;
}

function readStored(): Stored | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    return null;
  }
}

function requestToken(
  prompt: string
): Promise<{ token: string; expiresAt: number; scope: string }> {
  if (!GOOGLE_WEB_CLIENT_ID) {
    return Promise.reject(
      new Error('Missing EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID. See docs/google-cloud-setup.md.')
    );
  }
  return loadScript().then(
    () =>
      new Promise((resolve, reject) => {
        const client = window.google!.accounts.oauth2.initTokenClient({
          client_id: GOOGLE_WEB_CLIENT_ID,
          scope: scopeString(),
          callback: (res) => {
            if (res.error || !res.access_token) {
              reject(new AuthRequiredError(res.error ?? 'Sign-in was cancelled.'));
              return;
            }
            resolve({
              token: res.access_token,
              expiresAt: Date.now() + (res.expires_in ?? 3600) * 1000,
              scope: res.scope ?? '',
            });
          },
          error_callback: (err) => reject(new AuthRequiredError(`Sign-in ${err.type}.`)),
        });
        client.requestAccessToken({ prompt });
      })
  );
}

async function fetchUser(token: string): Promise<AuthUser> {
  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new AuthRequiredError();
  const info = (await res.json()) as { email: string; name?: string; picture?: string };
  return { email: info.email, name: info.name ?? null, photo: info.picture ?? null };
}

export async function restoreSession(): Promise<AuthUser | null> {
  const stored = readStored();
  if (stored && stored.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return stored.user;
  return null;
}

export async function signIn(): Promise<AuthUser | null> {
  const { token, expiresAt } = await requestToken('');
  const user = await fetchUser(token);
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ token, expiresAt, user } satisfies Stored));
  return user;
}

export async function signOut(): Promise<void> {
  const stored = readStored();
  sessionStorage.removeItem(STORAGE_KEY);
  if (stored && window.google?.accounts?.oauth2) {
    await new Promise<void>((resolve) => window.google!.accounts.oauth2.revoke(stored.token, resolve));
  }
}

export async function getAccessToken(): Promise<string> {
  const stored = readStored();
  if (stored && stored.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return stored.token;
  if (!stored) throw new AuthRequiredError();
  // Expired: try a silent refresh. Browsers may block the popup outside a click, so fall back to sign-in.
  try {
    const { token, expiresAt } = await requestToken('');
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...stored, token, expiresAt }));
    return token;
  } catch {
    throw new AuthRequiredError();
  }
}

export async function invalidateAccessToken(): Promise<void> {
  const stored = readStored();
  if (stored) sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...stored, expiresAt: 0 }));
}

/** Asks for an extra permission (such as read access to all of Drive). Returns true if granted. */
export async function requestScope(scope: string): Promise<boolean> {
  const before = extraScopes();
  if (!before.includes(scope)) localStorage.setItem(EXTRA_SCOPES_KEY, JSON.stringify([...before, scope]));
  try {
    const { token, expiresAt, scope: granted } = await requestToken('consent');
    if (!granted.split(' ').includes(scope)) {
      localStorage.setItem(EXTRA_SCOPES_KEY, JSON.stringify(before));
      return false;
    }
    const stored = readStored();
    if (stored) sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...stored, token, expiresAt }));
    return true;
  } catch {
    localStorage.setItem(EXTRA_SCOPES_KEY, JSON.stringify(before));
    return false;
  }
}

export function hasScope(scope: string): boolean {
  return extraScopes().includes(scope);
}
