import { DEFAULT_MODEL } from './classify.js';
import { ensureSchema, getKV, getKVs, setKV } from './db.js';
import { authUrl, exchangeCode, storeTokens } from './google.js';
import { notifyAll, vapidKeys } from './push.js';
import { readSession, signSession } from './session.js';
import { runSync } from './sync.js';
import { cookies, json, randomId, setCookie } from './util.js';

const LANES = new Set(['interview', 'rejection', 'applied', 'other']);

function page(title, body, status = 200) {
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mailz</title>` +
    `<body style="font:16px/1.5 system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 20px;color:#0B0B0F;background:#F6F6F7">` +
    `<h1 style="font-size:24px">${esc(title)}</h1><p>${esc(body)}</p><p><a href="/" style="color:#1D4ED8">Back to Mailz</a></p></body>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

function missingConfig(env) {
  return ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'ANTHROPIC_API_KEY'].filter(k => !env[k]);
}

async function owner(env) {
  return (env.OWNER_EMAIL || (await getKV(env.DB, 'owner_email')) || '').trim().toLowerCase() || null;
}

async function signedIn(req, env) {
  const email = await readSession(env.DB, cookies(req).mz);
  return email && email === (await owner(env)) ? email : null;
}

async function login(req, env) {
  const missing = missingConfig(env);
  if (missing.length) return page('Mailz is not set up yet', `Add these secrets to the Worker in Cloudflare, then try again: ${missing.join(', ')}.`, 500);
  const url = new URL(req.url);
  const state = randomId(18);
  return new Response(null, {
    status: 302,
    headers: { location: authUrl(env, `${url.origin}/auth/callback`, state), 'set-cookie': setCookie('mz_state', state, 600) },
  });
}

async function callback(req, env, ctx) {
  const url = new URL(req.url);
  const c = cookies(req);
  if (url.searchParams.get('error')) return page('Gmail was not connected', 'Google sign-in was cancelled. You can try again any time.', 400);
  if (!c.mz_state || c.mz_state !== url.searchParams.get('state')) return page('Sign-in expired', 'Please start again from Mailz.', 400);
  let t;
  try {
    t = await exchangeCode(env, url.searchParams.get('code') || '', `${url.origin}/auth/callback`);
  } catch (e) {
    return page('Google sign-in failed', String(e.message), 400);
  }
  if (!t.email) return page('Google sign-in failed', 'Google did not return a verified email address.', 400);
  let own = await owner(env);
  if (!own) { // No OWNER_EMAIL set: the first account to connect becomes the owner.
    await env.DB.prepare(`INSERT OR IGNORE INTO kv (k, v) VALUES ('owner_email', ?)`).bind(t.email).run();
    own = await owner(env);
  }
  if (t.email !== own) return page('Not your Mailz', 'This Mailz belongs to a different Google account.', 403);
  if (!String(t.scope || '').includes('gmail.readonly')) {
    return page('Gmail access was not allowed', 'Mailz needs to read your Gmail. Try again and tick the Gmail box on Google\'s screen.', 400);
  }
  await storeTokens(env.DB, t);
  await setKV(env.DB, 'origin', url.origin);
  await setKV(env.DB, 'gmail_error', '');
  await setKV(env.DB, 'reconnect_notified', '0');
  const s = await signSession(env.DB, t.email);
  ctx.waitUntil(runSync(env, { origin: url.origin }));
  const h = new Headers({ location: '/' });
  h.append('set-cookie', setCookie('mz', s.value, s.maxAge));
  h.append('set-cookie', setCookie('mz_state', '', 0));
  return new Response(null, { status: 302, headers: h });
}

async function state(env, email) {
  const kv = await getKVs(env.DB, ['refresh_token', 'last_sync', 'gmail_error', 'claude_error', 'rev', 'backfill']);
  const [{ n: queued }, { n: devices }, keys] = await Promise.all([
    env.DB.prepare('SELECT COUNT(*) AS n FROM queue').first(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM subs').first(),
    vapidKeys(env.DB),
  ]);
  return {
    email,
    connected: !!kv.refresh_token,
    lastSync: Number(kv.last_sync) || 0,
    gmailError: kv.gmail_error || '',
    claudeError: kv.claude_error || '',
    rev: Number(kv.rev) || 0,
    sorting: kv.backfill !== 'done' || queued > 0,
    queued,
    devices,
    vapidKey: keys.publicKey,
    model: env.CLAUDE_MODEL || DEFAULT_MODEL,
  };
}

async function api(req, env, ctx, path) {
  const email = await signedIn(req, env);
  if (!email) return json({ error: 'signed_out' }, 401);
  // Mutations need a custom header, which a page on another site can't send without a CORS preflight.
  if (req.method !== 'GET' && req.headers.get('x-mailz') !== '1') return json({ error: 'bad_request' }, 400);
  const db = env.DB;
  const origin = new URL(req.url).origin;

  if (path === '/api/state' && req.method === 'GET') return json(await state(env, email));

  if (path === '/api/items' && req.method === 'GET') {
    const { results } = await db.prepare('SELECT lane, manual, data FROM items ORDER BY date DESC LIMIT 2000').all();
    return json({ items: results.map(r => ({ ...JSON.parse(r.data), lane: r.lane, manual: !!r.manual })) });
  }

  const m = /^\/api\/items\/([A-Za-z0-9]+)$/.exec(path);
  if (m && req.method === 'PATCH') {
    const row = await db.prepare('SELECT lane, manual, data FROM items WHERE id = ?').bind(m[1]).first();
    if (!row) return json({ error: 'not_found' }, 404);
    const body = await req.json().catch(() => ({}));
    const item = JSON.parse(row.data);
    let lane = row.lane, manual = row.manual;
    if (typeof body.saved === 'boolean') item.saved = body.saved;
    if (typeof body.lane === 'string' && LANES.has(body.lane) && row.lane !== 'linkedin') {
      lane = item.lane = body.lane;
      manual = 1;
      if (lane === 'interview' && item.status === 'none') item.status = 'update';
      if (lane !== 'interview') { item.status = 'none'; item.eventAt = ''; }
    }
    await db.batch([
      db.prepare('UPDATE items SET lane = ?, manual = ?, data = ?, updated = ? WHERE id = ?').bind(lane, manual, JSON.stringify(item), Date.now(), m[1]),
      db.prepare(`INSERT INTO kv (k, v) VALUES ('rev', '1') ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + 1`),
    ]);
    return json({ item: { ...item, lane, manual: !!manual } });
  }

  if (path === '/api/sync' && req.method === 'POST') {
    const report = await runSync(env, { origin });
    return json({ report, state: await state(env, email) });
  }

  if (path === '/api/push' && req.method === 'POST') {
    const { subscription: s } = await req.json().catch(() => ({}));
    const endpoint = s && s.endpoint, keys = s && s.keys;
    const scheme = env.ALLOW_INSECURE_PUSH === '1' ? /^https?:\/\// : /^https:\/\//; // http only in the local end-to-end test
    if (typeof endpoint !== 'string' || !scheme.test(endpoint) || !keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') {
      return json({ error: 'bad_subscription' }, 400);
    }
    await db.prepare(`INSERT INTO subs (endpoint, p256dh, auth, ua, created) VALUES (?, ?, ?, ?, ?)
                      ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`)
      .bind(endpoint, keys.p256dh, keys.auth, (req.headers.get('user-agent') || '').slice(0, 200), Date.now()).run();
    return json({ ok: true });
  }

  if (path === '/api/push' && req.method === 'DELETE') {
    const { endpoint } = await req.json().catch(() => ({}));
    if (typeof endpoint === 'string') await db.prepare('DELETE FROM subs WHERE endpoint = ?').bind(endpoint).run();
    return json({ ok: true });
  }

  if (path === '/api/push/test' && req.method === 'POST') {
    const r = await notifyAll(env, origin, { title: 'Interview alerts are on', body: 'This is how a new interview email will look.', tag: 'test', url: '/' });
    return json(r);
  }

  if (path === '/api/logout' && req.method === 'POST') {
    return json({ ok: true }, 200, { 'set-cookie': setCookie('mz', '', 0) });
  }

  return json({ error: 'not_found' }, 404);
}

export default {
  async fetch(req, env, ctx) {
    await ensureSchema(env.DB);
    const path = new URL(req.url).pathname;
    try {
      if (path === '/auth/login') return await login(req, env);
      if (path === '/auth/callback') return await callback(req, env, ctx);
      if (path.startsWith('/api/')) return await api(req, env, ctx, path);
    } catch (e) {
      console.log('request failed', e && e.stack || e);
      return json({ error: 'server_error' }, 500);
    }
    return env.ASSETS.fetch(req);
  },

  async scheduled(_event, env, ctx) {
    await ensureSchema(env.DB);
    ctx.waitUntil(runSync(env));
  },
};
