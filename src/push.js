// Web Push with VAPID (RFC 8292) and aes128gcm payload encryption (RFC 8291), on WebCrypto only.
import { appSecret } from './db.js';
import { b64u, concat, enc, randomBytes, unb64u } from './util.js';

const P256 = { name: 'ECDSA', namedCurve: 'P-256' };

/** The app's push key pair, made on first use. Returns { publicKey (base64url raw point), privateJwk }. */
export async function vapidKeys(db) {
  const raw = await appSecret(db, 'vapid', async () => {
    const kp = await crypto.subtle.generateKey(P256, true, ['sign', 'verify']);
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
    const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    return JSON.stringify({ publicKey: b64u(pub), privateJwk: jwk });
  });
  return JSON.parse(raw);
}

export async function vapidHeader(keys, endpoint, subject, now = Date.now()) {
  const header = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const key = await crypto.subtle.importKey('jwk', keys.privateJwk, P256, false, ['sign']);
  // WebCrypto returns the raw r||s signature that JWT's ES256 expects.
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${keys.publicKey}`;
}

async function hkdf(salt, ikm, info, bytes) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

/** Encrypts one payload for one subscription. Returns the request body. */
export async function encryptPayload(sub, payload, { salt = randomBytes(16), serverKeys } = {}) {
  const uaPublic = unb64u(sub.p256dh);
  const authSecret = unb64u(sub.auth);
  const as = serverKeys || (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']));
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));

  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const plain = concat(enc.encode(payload), new Uint8Array([2])); // 0x02 marks the last (only) record
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain));

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

/**
 * Sends one notification to every saved device. Drops devices the push service says are gone.
 * `message` is { title, body, tag, url }.
 */
export async function notifyAll(env, origin, message) {
  const { results: subs } = await env.DB.prepare('SELECT endpoint, p256dh, auth FROM subs').all();
  if (!subs.length) return { sent: 0, devices: 0 };
  const keys = await vapidKeys(env.DB);
  const payload = JSON.stringify(message);
  let sent = 0;
  for (const s of subs) {
    try {
      const res = await fetch(s.endpoint, {
        method: 'POST',
        headers: {
          authorization: await vapidHeader(keys, s.endpoint, origin),
          ttl: '86400',
          urgency: 'high',
          'content-encoding': 'aes128gcm',
          'content-type': 'application/octet-stream',
          ...(message.tag ? { topic: message.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) } : {}),
        },
        body: await encryptPayload(s, payload),
      });
      if (res.status === 404 || res.status === 410) await env.DB.prepare('DELETE FROM subs WHERE endpoint = ?').bind(s.endpoint).run();
      else if (res.ok) sent++;
    } catch (e) {
      console.log('push failed', e && e.message);
    }
  }
  return { sent, devices: subs.length };
}
