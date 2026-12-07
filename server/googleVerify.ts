import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeEmail } from './security.ts';

interface FirebaseAppletConfig {
  projectId?: string;
  oAuthClientId?: string;
}

interface VerifiedGoogleIdentity {
  googleSub: string;
  email: string;
  displayName: string;
}

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';

let cachedConfig: FirebaseAppletConfig | null | undefined;

function loadFirebaseConfig(): FirebaseAppletConfig | null {
  if (cachedConfig !== undefined) return cachedConfig;
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!configPath.startsWith(process.cwd() + path.sep) || !fs.existsSync(configPath)) {
    cachedConfig = null;
    return null;
  }
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as FirebaseAppletConfig;
    if (typeof parsed.projectId === 'string' && parsed.projectId.trim().length > 0) {
      cachedConfig = {
        projectId: parsed.projectId.trim(),
        oAuthClientId:
          typeof parsed.oAuthClientId === 'string' ? parsed.oAuthClientId.trim() : undefined,
      };
      return cachedConfig;
    }
  } catch {
    // Malformed config disables Google auth safely
  }
  cachedConfig = null;
  return null;
}

export function isGoogleAuthConfigured(): boolean {
  const cfg = loadFirebaseConfig();
  return Boolean(cfg?.projectId && cfg?.oAuthClientId);
}

let certCache: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && certCache.expiresAt > now) {
    return certCache.certs;
  }
  const res = await fetch(GOOGLE_CERTS_URL, {
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw Object.assign(new Error('Unable to verify Google sign-in right now.'), {
      statusCode: 503,
    });
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') ?? '';
  const match = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeSec = match ? Math.min(Math.max(60, Number(match[1])), 86400) : 3600;
  certCache = {
    certs,
    expiresAt: now + maxAgeSec * 1000,
  };
  return certs;
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
  try {
    const json = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function verifyFirebaseGoogleIdToken(
  idToken: string,
  projectId: string,
): Promise<{
  email: string;
  name: string;
  googleProviderUid: string | null;
}> {
  if (idToken.length < 40 || idToken.length > 8192) {
    throw Object.assign(new Error('Invalid Google sign-in token.'), { statusCode: 401 });
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw Object.assign(new Error('Invalid Google sign-in token.'), { statusCode: 401 });
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);
  if (!header || !payload) {
    throw Object.assign(new Error('Invalid Google sign-in token.'), { statusCode: 401 });
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.length === 0) {
    throw Object.assign(new Error('Invalid Google sign-in token signature.'), { statusCode: 401 });
  }

  let certs = await getFirebasePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await getFirebasePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (typeof certPem !== 'string' || !certPem.includes('BEGIN CERTIFICATE')) {
    throw Object.assign(new Error('Unrecognized Google signing key.'), { statusCode: 401 });
  }

  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const signature = Buffer.from(signatureB64, 'base64url');
  const validSig = crypto.verify('RSA-SHA256', signingInput, certPem, signature);
  if (!validSig) {
    throw Object.assign(new Error('Invalid Google sign-in signature.'), { statusCode: 401 });
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const exp = typeof payload.exp === 'number' ? payload.exp : 0;
  const iat = typeof payload.iat === 'number' ? payload.iat : Number.MAX_SAFE_INTEGER;
  const authTime = typeof payload.auth_time === 'number' ? payload.auth_time : 0;
  if (exp <= nowSec - 30 || iat > nowSec + 60 || authTime > nowSec + 60) {
    throw Object.assign(new Error('Google sign-in session expired. Please try again.'), {
      statusCode: 401,
    });
  }

  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  if (payload.aud !== projectId || payload.iss !== expectedIssuer) {
    throw Object.assign(new Error('Google token does not belong to this application.'), {
      statusCode: 401,
    });
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    throw Object.assign(new Error('Invalid Google account subject.'), { statusCode: 401 });
  }

  const firebaseClaim =
    typeof payload.firebase === 'object' && payload.firebase !== null
      ? (payload.firebase as Record<string, unknown>)
      : null;
  if (!firebaseClaim || firebaseClaim.sign_in_provider !== 'google.com') {
    throw Object.assign(new Error('Only Google Sign-In tokens are accepted.'), {
      statusCode: 401,
    });
  }

  const email = normalizeEmail(payload.email);
  if (!email || payload.email_verified !== true) {
    throw Object.assign(new Error('A verified Google email address is required.'), {
      statusCode: 401,
    });
  }

  let googleProviderUid: string | null = null;
  const identities =
    typeof firebaseClaim.identities === 'object' && firebaseClaim.identities !== null
      ? (firebaseClaim.identities as Record<string, unknown>)
      : null;
  const googleIds = identities?.['google.com'];
  if (Array.isArray(googleIds) && typeof googleIds[0] === 'string' && googleIds[0].length > 0) {
    googleProviderUid = googleIds[0];
  }

  return {
    email,
    name: typeof payload.name === 'string' ? payload.name.trim() : '',
    googleProviderUid,
  };
}

async function fetchGoogleUserInfo(accessToken: string): Promise<{
  sub: string;
  email: string;
  name: string;
}> {
  if (accessToken.length < 20 || accessToken.length > 4096) {
    throw Object.assign(new Error('Invalid Google access token.'), { statusCode: 401 });
  }
  const res = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw Object.assign(new Error('Could not verify Google account profile. Please try again.'), {
      statusCode: 401,
    });
  }
  const data = (await res.json()) as Record<string, unknown>;
  const sub = typeof data.sub === 'string' ? data.sub.trim() : '';
  const email = normalizeEmail(data.email);
  if (!sub || !email || data.email_verified !== true) {
    throw Object.assign(new Error('A verified Google email address is required.'), {
      statusCode: 401,
    });
  }
  return {
    sub,
    email,
    name: typeof data.name === 'string' ? data.name.trim() : '',
  };
}

export async function verifyGoogleSignIn(params: {
  accessToken: string;
  firebaseIdToken: string;
}): Promise<VerifiedGoogleIdentity> {
  const cfg = loadFirebaseConfig();
  if (!cfg?.projectId) {
    throw Object.assign(new Error('Google Sign-In is not enabled on this server.'), {
      statusCode: 503,
    });
  }

  const [idInfo, userInfo] = await Promise.all([
    verifyFirebaseGoogleIdToken(params.firebaseIdToken, cfg.projectId),
    fetchGoogleUserInfo(params.accessToken),
  ]);

  // Cross-bind the Google People access token to the project-scoped Firebase ID token
  if (userInfo.email !== idInfo.email) {
    throw Object.assign(new Error('Google account token mismatch. Please try again.'), {
      statusCode: 401,
    });
  }
  if (idInfo.googleProviderUid && userInfo.sub !== idInfo.googleProviderUid) {
    throw Object.assign(new Error('Google account identity mismatch. Please try again.'), {
      statusCode: 401,
    });
  }

  return {
    googleSub: userInfo.sub,
    email: userInfo.email,
    displayName: userInfo.name || idInfo.name || '',
  };
}
