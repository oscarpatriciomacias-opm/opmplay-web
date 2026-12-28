import { refreshInstagramToken } from './instagram.js';

const day = 86_400_000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const fromBase64 = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));
const toBase64 = bytes => btoa(String.fromCharCode(...bytes));

async function encryptionKey(secret) {
  const bytes = fromBase64(secret);
  if (bytes.length !== 32) throw new Error('instagram_token_key_invalid');
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function getInstagramToken(env, fetcher = fetch) {
  const bootstrap = env.INSTAGRAM_ACCESS_TOKEN?.trim();
  if (!bootstrap) return null;
  if (!env.INSTAGRAM_TOKEN_ENCRYPTION_KEY) throw new Error('instagram_token_key_missing');

  const db = env.DB;
  const key = await encryptionKey(env.INSTAGRAM_TOKEN_ENCRYPTION_KEY);
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(bootstrap));
  const fingerprint = toBase64(new Uint8Array(digest));
  const binding = encoder.encode(fingerprint);
  await db.prepare(`
    INSERT INTO instagram_credentials (singleton, bootstrap_fingerprint)
    VALUES (1, ?)
    ON CONFLICT(singleton) DO UPDATE SET
      bootstrap_fingerprint = excluded.bootstrap_fingerprint, sealed_token = NULL,
      expires_at = 0, refresh_attempt_at = 0
    WHERE bootstrap_fingerprint != excluded.bootstrap_fingerprint
  `).bind(fingerprint).run();

  const saved = await db.prepare(`
    SELECT sealed_token, expires_at FROM instagram_credentials
    WHERE singleton = 1 AND bootstrap_fingerprint = ?
  `).bind(fingerprint).first();
  let token = bootstrap;
  let expiresAt = Date.parse(env.INSTAGRAM_TOKEN_EXPIRES_AT ?? '') || 0;
  if (saved?.sealed_token) {
    try {
      const encrypted = fromBase64(saved.sealed_token);
      const options = { name: 'AES-GCM', iv: encrypted.slice(0, 12), additionalData: binding };
      token = decoder.decode(await crypto.subtle.decrypt(options, key, encrypted.slice(12)));
      expiresAt = saved.expires_at;
    } catch {
      console.warn('instagram_saved_token_unreadable');
      expiresAt = 0;
    }
  }

  const now = Date.now();
  if (expiresAt > now + 30 * day) return token;

  const claim = await db.prepare(`
    UPDATE instagram_credentials SET refresh_attempt_at = ?
    WHERE singleton = 1 AND bootstrap_fingerprint = ? AND refresh_attempt_at <= ?
  `).bind(now, fingerprint, now - day).run();
  if (!claim.meta.changes) return token;

  let refreshed;
  try {
    refreshed = await refreshInstagramToken(token, fetcher);
  } catch (error) {
    console.warn('instagram_token_refresh_failed', { status: error.status, code: error.code });
    return token;
  }

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const options = { name: 'AES-GCM', iv, additionalData: binding };
  const ciphertext = await crypto.subtle.encrypt(options, key, encoder.encode(refreshed.token));
  const sealed = new Uint8Array(iv.length + ciphertext.byteLength);
  sealed.set(iv);
  sealed.set(new Uint8Array(ciphertext), iv.length);
  await db.prepare(`
    UPDATE instagram_credentials SET sealed_token = ?, expires_at = ?
    WHERE singleton = 1 AND bootstrap_fingerprint = ? AND refresh_attempt_at = ?
  `).bind(toBase64(sealed), refreshed.expiresAt, fingerprint, now).run();
  return refreshed.token;
}
