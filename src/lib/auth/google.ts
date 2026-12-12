// Native (iOS and Android) Google sign-in, using @react-native-google-signin/google-signin.
// Needs a development build; it does not run in Expo Go.
import {
  GoogleSignin,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes,
  type User,
} from '@react-native-google-signin/google-signin';

import { DRIVE_FILE_SCOPE, GOOGLE_IOS_CLIENT_ID, GOOGLE_WEB_CLIENT_ID } from '../config';
import { AuthRequiredError, type AuthUser } from './types';

let configured = false;
let cached: { token: string; at: number } | null = null;
const TOKEN_REUSE_MS = 5 * 60 * 1000;

function ensureConfigured() {
  if (configured) return;
  GoogleSignin.configure({
    scopes: [DRIVE_FILE_SCOPE],
    webClientId: GOOGLE_WEB_CLIENT_ID || undefined,
    iosClientId: GOOGLE_IOS_CLIENT_ID || undefined,
  });
  configured = true;
}

function toAuthUser(user: User): AuthUser {
  return { email: user.user.email, name: user.user.name, photo: user.user.photo };
}

export async function restoreSession(): Promise<AuthUser | null> {
  ensureConfigured();
  try {
    const res = await GoogleSignin.signInSilently();
    return res.type === 'success' ? toAuthUser(res.data) : null;
  } catch {
    return null;
  }
}

export async function signIn(): Promise<AuthUser | null> {
  ensureConfigured();
  try {
    await GoogleSignin.hasPlayServices();
    const res = await GoogleSignin.signIn();
    if (!isSuccessResponse(res)) return null;
    if (!res.data.scopes.includes(DRIVE_FILE_SCOPE)) {
      const more = await GoogleSignin.addScopes({ scopes: [DRIVE_FILE_SCOPE] });
      if (!more || !isSuccessResponse(more)) return null;
    }
    cached = null;
    return toAuthUser(res.data);
  } catch (e) {
    if (isErrorWithCode(e) && e.code === statusCodes.IN_PROGRESS) return null;
    throw e;
  }
}

export async function signOut(): Promise<void> {
  ensureConfigured();
  cached = null;
  await GoogleSignin.signOut();
}

export async function getAccessToken(): Promise<string> {
  ensureConfigured();
  if (cached && Date.now() - cached.at < TOKEN_REUSE_MS) return cached.token;
  try {
    const { accessToken } = await GoogleSignin.getTokens();
    cached = { token: accessToken, at: Date.now() };
    return accessToken;
  } catch {
    throw new AuthRequiredError();
  }
}

/** Called after a 401 so the next call fetches a fresh token. */
export async function invalidateAccessToken(token: string): Promise<void> {
  cached = null;
  try {
    await GoogleSignin.clearCachedAccessToken(token);
  } catch {
    // Not fatal: the next getTokens call will try again.
  }
}

/** Asks for an extra permission (such as read access to all of Drive). Returns true if granted. */
export async function requestScope(scope: string): Promise<boolean> {
  ensureConfigured();
  const current = GoogleSignin.getCurrentUser();
  if (current?.scopes.includes(scope)) return true;
  const res = await GoogleSignin.addScopes({ scopes: [scope] });
  cached = null;
  return !!res && isSuccessResponse(res) && res.data.scopes.includes(scope);
}

export function hasScope(scope: string): boolean {
  ensureConfigured();
  return GoogleSignin.getCurrentUser()?.scopes.includes(scope) ?? false;
}
