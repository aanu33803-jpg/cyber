import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const SCOPES = [
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
] as const;

export interface GoogleAuthTokens {
  accessToken: string;
  firebaseIdToken: string;
  email: string;
  displayName: string;
}

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({ prompt: 'select_account' });

// Keep Google tokens strictly in JS memory — never localStorage or sessionStorage.
let isSigningIn = false;
let cachedTokens: GoogleAuthTokens | null = null;

onAuthStateChanged(auth, (user) => {
  if (!user && !isSigningIn) {
    cachedTokens = null;
  }
});

export async function startGoogleSignIn(): Promise<GoogleAuthTokens> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken;
    if (!accessToken) {
      throw new Error('Could not obtain a Google access token. Please try again.');
    }
    const firebaseIdToken = await result.user.getIdToken(true);
    const tokens: GoogleAuthTokens = {
      accessToken,
      firebaseIdToken,
      email: result.user.email ?? '',
      displayName: result.user.displayName ?? '',
    };
    cachedTokens = tokens;
    return tokens;
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code: unknown }).code)
        : '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Google sign-in was cancelled.');
    }
    if (code === 'auth/popup-blocked') {
      throw new Error('Sign-in popup was blocked by your browser. Allow popups and try again.');
    }
    if (code === 'auth/unauthorized-domain') {
      throw new Error('This preview domain is not yet authorized for Google Sign-In.');
    }
    if (err instanceof Error) {
      throw err;
    }
    throw new Error('Google sign-in failed. Please try again.');
  } finally {
    isSigningIn = false;
  }
}

export function getCachedGoogleTokens(): GoogleAuthTokens | null {
  return cachedTokens;
}

export async function clearGoogleSession(): Promise<void> {
  cachedTokens = null;
  try {
    await signOut(auth);
  } catch {
    // Ignore client sign-out errors if no active Firebase session
  }
}
