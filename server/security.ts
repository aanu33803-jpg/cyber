import crypto from 'node:crypto';

const SCRYPT_KEYLEN = 64;
const SCRYPT_COST = 16384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELIZATION = 1;

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const USER_ID_REGEX = /^[a-z0-9_]{3,20}$/;
export const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{4,64}$/;

export function hashPassword(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(
      password,
      salt,
      SCRYPT_KEYLEN,
      { N: SCRYPT_COST, r: SCRYPT_BLOCK_SIZE, p: SCRYPT_PARALLELIZATION },
      (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(`scrypt$${salt}$${derivedKey.toString('hex')}`);
      },
    );
  });
}

export function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const parts = storedHash.split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') {
      resolve(false);
      return;
    }
    const [, salt, keyHex] = parts;
    const expectedKey = Buffer.from(keyHex, 'hex');
    if (expectedKey.length !== SCRYPT_KEYLEN) {
      resolve(false);
      return;
    }
    crypto.scrypt(
      password,
      salt,
      SCRYPT_KEYLEN,
      { N: SCRYPT_COST, r: SCRYPT_BLOCK_SIZE, p: SCRYPT_PARALLELIZATION },
      (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(
          derivedKey.length === expectedKey.length &&
            crypto.timingSafeEqual(derivedKey, expectedKey),
        );
      },
    );
  });
}

export function generateOpaqueToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// Unambiguous uppercase alphanumeric alphabet (excludes 0, O, 1, I, L)
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function randomCodeChars(length: number): string {
  const chars: string[] = [];
  const limit = 256 - (256 % CODE_ALPHABET.length);
  while (chars.length < length) {
    const bytes = crypto.randomBytes(length * 2);
    for (let i = 0; i < bytes.length && chars.length < length; i += 1) {
      if (bytes[i] < limit) {
        chars.push(CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length]);
      }
    }
  }
  return chars.join('');
}

export function generateResetCode(): string {
  const raw = randomCodeChars(8);
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

export function generateRecoveryKey(): string {
  const raw = randomCodeChars(16);
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
}

export function normalizeSecretCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function safeHashEqual(hexA: string, hexB: string): boolean {
  if (hexA.length !== hexB.length || hexA.length === 0) return false;
  const bufA = Buffer.from(hexA, 'hex');
  const bufB = Buffer.from(hexB, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
}

interface RateBucket {
  timestamps: number[];
}

export class SlidingWindowLimiter {
  private readonly buckets = new Map<string, RateBucket>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(key: string): boolean {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    const existing = this.buckets.get(key);
    if (!existing) {
      this.buckets.set(key, { timestamps: [now] });
      return true;
    }
    const recent = existing.timestamps.filter((t) => t > cutoff);
    if (recent.length >= this.maxRequests) {
      existing.timestamps = recent;
      return false;
    }
    recent.push(now);
    existing.timestamps = recent;
    return true;
  }

  prune(): void {
    const cutoff = Date.now() - this.windowMs;
    for (const [key, bucket] of this.buckets.entries()) {
      const recent = bucket.timestamps.filter((t) => t > cutoff);
      if (recent.length === 0) {
        this.buckets.delete(key);
      } else {
        bucket.timestamps = recent;
      }
    }
  }
}

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized.length < 3 || normalized.length > 254) return null;
  if (!EMAIL_REGEX.test(normalized)) return null;
  return normalized;
}

export function normalizeUserId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  if (!USER_ID_REGEX.test(normalized)) return null;
  return normalized;
}

export function validatePassword(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (raw.length < 6 || raw.length > 128) return null;
  return raw;
}

export function normalizeDisplayName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (cleaned.length === 0) return fallback;
  return cleaned.slice(0, 40);
}

export function validateSafeId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (!SAFE_ID_REGEX.test(raw)) return null;
  return raw;
}
