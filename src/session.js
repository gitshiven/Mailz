import { appSecret } from './db.js';
import { b64u, enc, randomId, unb64u } from './util.js';

const DAYS_400 = 400 * 86400;

async function hmacKey(db) {
  const secret = await appSecret(db, 'session_secret', () => randomId(32));
  return crypto.subtle.importKey('raw', unb64u(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function signSession(db, email, now = Date.now()) {
  const body = b64u(enc.encode(JSON.stringify({ e: email, x: now + DAYS_400 * 1000 })));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(db), enc.encode(body));
  return { value: `${body}.${b64u(sig)}`, maxAge: DAYS_400 };
}

/** Returns the signed-in email, or null. */
export async function readSession(db, value, now = Date.now()) {
  if (!value || typeof value !== 'string') return null;
  const [body, sig] = value.split('.');
  if (!body || !sig) return null;
  let ok = false;
  try { ok = await crypto.subtle.verify('HMAC', await hmacKey(db), unb64u(sig), enc.encode(body)); } catch { return null; }
  if (!ok) return null;
  try {
    const { e, x } = JSON.parse(new TextDecoder().decode(unb64u(body)));
    return typeof e === 'string' && x > now ? e : null;
  } catch { return null; }
}
