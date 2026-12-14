import { delKV, getKVs, setKV } from './db.js';
import { dec, unb64u } from './util.js';

export const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/gmail.readonly'];

// Overridable only so the end-to-end test can point at a local mock.
const authBase = env => env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const tokenUrl = env => env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const gmailBase = env => (env.GMAIL_API_BASE || 'https://gmail.googleapis.com') + '/gmail/v1/users/me';

export class GmailAuthError extends Error {
  constructor(msg) { super(msg); this.code = 'reconnect'; }
}

export function authUrl(env, redirectUri, state) {
  const p = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `${authBase(env)}?${p}`;
}

async function tokenRequest(env, params) {
  const res = await fetch(tokenUrl(env), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...params }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Google token error ${res.status}: ${body.error || 'unknown'}`);
    err.oauth = body.error;
    throw err;
  }
  return body;
}

export async function exchangeCode(env, code, redirectUri) {
  const t = await tokenRequest(env, { grant_type: 'authorization_code', code, redirect_uri: redirectUri });
  // The ID token comes straight from Google's token endpoint over TLS, so its claims can be read without checking the signature.
  const claims = JSON.parse(dec.decode(unb64u(String(t.id_token || '').split('.')[1] || '')) || '{}');
  return { ...t, email: claims.email_verified ? String(claims.email).toLowerCase() : null };
}

export async function storeTokens(db, t) {
  if (t.refresh_token) await setKV(db, 'refresh_token', t.refresh_token);
  await setKV(db, 'access_token', t.access_token);
  await setKV(db, 'access_exp', Date.now() + (t.expires_in || 3600) * 1000);
}

export async function accessToken(env) {
  const kv = await getKVs(env.DB, ['refresh_token', 'access_token', 'access_exp']);
  if (!kv.refresh_token) throw new GmailAuthError('Gmail is not connected');
  if (kv.access_token && Number(kv.access_exp) > Date.now() + 60_000) return kv.access_token;
  try {
    const t = await tokenRequest(env, { grant_type: 'refresh_token', refresh_token: kv.refresh_token });
    await storeTokens(env.DB, t);
    return t.access_token;
  } catch (e) {
    if (e.oauth === 'invalid_grant') {
      await delKV(env.DB, 'refresh_token');
      throw new GmailAuthError('Google access was revoked or expired');
    }
    throw e;
  }
}

async function gmail(env, token, path) {
  const res = await fetch(gmailBase(env) + path, { headers: { authorization: `Bearer ${token}` } });
  if (res.status === 401) {
    await delKV(env.DB, 'access_token');
    throw new Error('Gmail rejected the access token');
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Gmail API ${res.status}`);
  return res.json();
}

/** Message ids (newest first) matching a Gmail search. */
export async function listMessages(env, token, q, { max = 50, pages = 1 } = {}) {
  const out = [];
  let pageToken = '';
  for (let p = 0; p < pages; p++) {
    const params = new URLSearchParams({ q, maxResults: String(max) });
    if (pageToken) params.set('pageToken', pageToken);
    const r = await gmail(env, token, `/messages?${params}`);
    for (const m of (r && r.messages) || []) out.push({ id: m.id, thread: m.threadId });
    pageToken = r && r.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}

/** Subject, sender, preview text and time of one message, or null if it no longer exists. */
export async function getMessage(env, token, id) {
  const r = await gmail(env, token, `/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From`);
  if (!r) return null;
  const h = Object.fromEntries((r.payload?.headers || []).map(x => [x.name.toLowerCase(), x.value]));
  const from = h.from || '';
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from);
  return {
    id: r.id,
    thread: r.threadId,
    labels: r.labelIds || [],
    subject: h.subject || '',
    fromName: (m ? m[1] : from.split('@')[0]).trim(),
    fromEmail: (m ? m[2] : from).trim().toLowerCase(),
    snippet: r.snippet || '',
    date: Number(r.internalDate) || Date.now(),
  };
}
