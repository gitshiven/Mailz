// End-to-end check: the real Worker under `wrangler dev`, with fake Google, Gmail, Claude and push servers.
// Run: npm run e2e   (writes screenshots to test/.out/)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createECDH, randomBytes } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ece = require('http_ece');
const { chromium, devices } = require('playwright');

const OUT = new URL('./.out/', import.meta.url).pathname;
const MOCK = 8790, APP = 8787;
const BASE = `http://127.0.0.1:${MOCK}`;
const H = 36e5, now = Date.now();
const b64u = b => Buffer.from(b).toString('base64url');

// ---- fake mailbox ----
const mail = [
  { id: '18c0000000000001', thread: '18c0000000000001', from: 'Northwind Talent <talent@northwind.example>', subject: 'Interview invitation: Data Analyst', snippet: 'We&#39;d like to invite you to a 30 minute video interview on Tuesday at 14:00. Please confirm.', at: now - 5 * H, kind: 'job' },
  { id: '18c0000000000002', thread: '18c0000000000002', from: 'Juniper Systems <no-reply@juniper.example>', subject: 'Your application to Juniper Systems', snippet: 'Unfortunately we will not be progressing your application for Frontend Engineer.', at: now - 30 * H, kind: 'job' },
  { id: '18c0000000000003', thread: '18c0000000000003', from: 'Lumen Freight <jobs@lumen.example>', subject: 'Thank you for applying', snippet: 'We have received your application for Product Engineer.', at: now - 50 * H, kind: 'job' },
  { id: '18c0000000000004', thread: '18c0000000000004', from: 'LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>', subject: 'Software Engineer job at Cobalt Bay - 1 school alum', snippet: 'Cobalt Bay Software Engineer ͏ ͏', at: now - 2 * H, kind: 'li' },
  { id: '18c0000000000005', thread: '18c0000000000005', from: 'LinkedIn <jobs-noreply@linkedin.com>', subject: 'Your application to Frontend Developer at Halcyon Health', snippet: 'Unfortunately, Halcyon Health has decided not to move forward.', at: now - 20 * H, kind: 'li' },
];
const later = { id: '18c0000000000006', thread: '18c0000000000006', from: 'Priya at Orbital Pay <priya@orbital.example>', subject: 'Quick screening call?', snippet: 'Are you free for a 20 minute phone screen this Thursday? Please send your availability.', at: now, kind: 'job' };

const seen = { claude: [], pushes: [], gmailLists: [] };
const respond = (res, code, body, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
const readBody = req => new Promise(r => { const c = []; req.on('data', d => c.push(d)); req.on('end', () => r(Buffer.concat(c))); });

const mock = createServer(async (req, res) => {
  const url = new URL(req.url, BASE);
  const body = await readBody(req);
  if (url.pathname === '/o/oauth2/v2/auth') {
    const back = new URL(url.searchParams.get('redirect_uri'));
    back.searchParams.set('code', 'test-code');
    back.searchParams.set('state', url.searchParams.get('state'));
    res.writeHead(302, { location: back.href }); return res.end();
  }
  if (url.pathname === '/token') {
    const p = new URLSearchParams(body.toString());
    const idt = `${b64u('{"alg":"none"}')}.${b64u(JSON.stringify({ email: 'Owner@Example.com', email_verified: true }))}.x`;
    if (p.get('grant_type') === 'authorization_code') {
      return respond(res, 200, { access_token: 'at-1', refresh_token: 'rt-1', expires_in: 3600, id_token: idt, scope: 'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.readonly' });
    }
    return respond(res, 200, { access_token: 'at-2', expires_in: 3600 });
  }
  if (url.pathname === '/gmail/v1/users/me/messages') {
    const q = url.searchParams.get('q');
    seen.gmailLists.push(q);
    const li = q.includes('linkedin.com OR');
    const list = mail.filter(m => (li ? m.kind === 'li' : m.kind === 'job'));
    return respond(res, 200, { messages: list.map(m => ({ id: m.id, threadId: m.thread })) });
  }
  const mm = /^\/gmail\/v1\/users\/me\/messages\/(\w+)$/.exec(url.pathname);
  if (mm) {
    const m = mail.find(x => x.id === mm[1]);
    if (!m) return respond(res, 404, {});
    return respond(res, 200, { id: m.id, threadId: m.thread, labelIds: ['INBOX'], snippet: m.snippet, internalDate: String(m.at), payload: { headers: [{ name: 'Subject', value: m.subject }, { name: 'From', value: m.from }] } });
  }
  if (url.pathname === '/v1/messages') {
    const r = JSON.parse(body.toString());
    seen.claude.push({ body: r, beta: req.headers['anthropic-beta'], key: req.headers['x-api-key'], headers: req.headers });
    const emails = JSON.parse(r.messages[0].content.replace(/^Emails:\n/, ''));
    const results = emails.map(e => {
      const t = `${e.subject} ${e.text}`.toLowerCase();
      const lane = /unfortunately|not (be )?progressing/.test(t) ? 'rejection' : /interview|screen/.test(t) ? 'interview' : /received your application/.test(t) ? 'applied' : 'other';
      const company = (/(northwind|juniper|lumen|halcyon|orbital)/i.exec(`${e.from} ${e.subject} ${e.text}`) || [''])[0];
      return { id: e.id, lane, company: company ? company[0].toUpperCase() + company.slice(1) : '', role: 'Data Analyst', summary: lane === 'interview' ? 'Asks you to confirm a video interview' : lane === 'rejection' ? 'Not progressing' : 'Application received', status: lane === 'interview' ? 'todo' : 'none', eventAt: lane === 'interview' ? new Date(now + 2 * 864e5).toISOString().slice(0, 10) + 'T14:00' : '' };
    });
    return respond(res, 200, { id: 'msg_test', type: 'message', role: 'assistant', model: r.model, content: [{ type: 'text', text: JSON.stringify({ results }) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 100, output_tokens: 50 } });
  }
  if (url.pathname.startsWith('/push/')) {
    seen.pushes.push({ headers: req.headers, body });
    res.writeHead(201); return res.end();
  }
  respond(res, 404, { error: 'no mock for ' + url.pathname });
});

async function waitFor(fn, ms = 30000, what = 'condition') {
  const end = Date.now() + ms;
  for (;;) {
    try { const v = await fn(); if (v) return v; } catch { /* retry */ }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise(r => setTimeout(r, 300));
  }
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
await new Promise(r => mock.listen(MOCK, '127.0.0.1', r));

const vars = {
  GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret', ANTHROPIC_API_KEY: 'sk-ant-test', OWNER_EMAIL: 'owner@example.com',
  GOOGLE_AUTH_URL: `${BASE}/o/oauth2/v2/auth`, GOOGLE_TOKEN_URL: `${BASE}/token`, GMAIL_API_BASE: BASE, ANTHROPIC_BASE_URL: BASE, ALLOW_INSECURE_PUSH: '1',
};
const step = m => console.log(`- ${m}`);
const wr = spawn('npx', ['wrangler', 'dev', '--port', String(APP), '--ip', '127.0.0.1', '--test-scheduled', '--persist-to', `${OUT}state`, ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
let wlog = '';
wr.stdout.on('data', d => { wlog += d; });
wr.stderr.on('data', d => { wlog += d; });

const APPURL = `http://127.0.0.1:${APP}`;
let browser;
try {
  await waitFor(() => fetch(APPURL + '/').then(r => r.ok), 60000, 'wrangler dev');
  browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort()); // no internet in CI; the app falls back to system fonts
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));

  step('welcome screen'); // 1. Signed out: welcome screen.
  await page.goto(APPURL + '/');
  await page.getByRole('link', { name: 'Connect Gmail' }).waitFor();
  await page.screenshot({ path: `${OUT}1-welcome.png` });

  step('connect Gmail'); // 2. Connect Gmail: mock Google sends us back signed in, and the first sort runs.
  await page.getByRole('link', { name: 'Connect Gmail' }).click();
  await page.waitForURL(APPURL + '/');
  await page.getByRole('heading', { name: 'Today' }).waitFor();
  await waitFor(async () => (await page.locator('#sync span').textContent()) === 'Live', 30000, 'first sync to finish');
  await page.screenshot({ path: `${OUT}2-today.png`, fullPage: true });

  const cookie = (await ctx.cookies()).find(c => c.name === 'mz');
  assert.ok(cookie && cookie.httpOnly, 'session cookie set and HttpOnly');
  const apiGet = p => fetch(APPURL + p, { headers: { cookie: `mz=${cookie.value}` } }).then(r => r.json());
  const apiPost = (p, b) => fetch(APPURL + p, { method: 'POST', headers: { cookie: `mz=${cookie.value}`, 'x-mailz': '1', 'content-type': 'application/json' }, body: JSON.stringify(b || {}) }).then(r => r.json());

  const { items } = await apiGet('/api/items');
  const byId = Object.fromEntries(items.map(i => [i.id, i]));
  assert.equal(byId['18c0000000000001'].lane, 'interview');
  assert.equal(byId['18c0000000000001'].company, 'Northwind');
  assert.equal(byId['18c0000000000001'].text.includes("We'd like"), true, 'HTML entities decoded');
  assert.equal(byId['18c0000000000002'].lane, 'rejection');
  assert.equal(byId['18c0000000000003'].lane, 'applied');
  assert.equal(byId['18c0000000000004'].lane, 'linkedin');
  assert.equal(byId['18c0000000000004'].title, 'Software Engineer');
  assert.equal(byId['18c0000000000004'].company, 'Cobalt Bay');
  assert.equal(byId['18c0000000000005'].lane, 'rejection', 'LinkedIn application update goes to Claude, not the alerts lane');
  assert.ok(seen.gmailLists.some(q => q.startsWith('newer_than:60d')), 'first run reads 60 days back');

  const c0 = seen.claude[0];
  assert.ok(c0.key === 'sk-ant-test' || c0.headers.authorization === 'Bearer sk-ant-test', 'API key sent: ' + JSON.stringify(Object.keys(c0.headers)));
  assert.equal(c0.body.model, 'claude-opus-5-5');
  assert.equal(c0.body.fallbacks, 'default');
  assert.match(c0.beta || '', /server-side-fallback-2026-07-01/);
  assert.equal(c0.body.output_config.effort, 'low');
  assert.equal(c0.body.output_config.format.type, 'json_schema');
  assert.equal(seen.pushes.length, 0, 'no notifications for the first, historical sort');

  step('screens'); // 3. Screens.
  for (const [hash, name] of [['interviews', '3-interviews'], ['rejections', '4-rejections'], ['jobs', '5-jobs']]) {
    await page.evaluate(h => { location.hash = h; }, hash);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}${name}.png`, fullPage: true });
  }
  await page.evaluate(() => { location.hash = 'today'; });
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('dialog', { name: 'Settings' }).waitFor();
  await page.screenshot({ path: `${OUT}6-settings.png` });
  await page.getByRole('button', { name: 'Close' }).click();

  step('subscribe to alerts'); // 4. A phone subscribes to alerts (a fake push service stands in for Chrome's).
  const ua = createECDH('prime256v1'); ua.generateKeys();
  const auth = randomBytes(16);
  const sub = { endpoint: `${BASE}/push/phone-1`, keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) } };
  assert.deepEqual(await apiPost('/api/push', { subscription: sub }), { ok: true });
  const test = await apiPost('/api/push/test');
  assert.equal(test.sent, 1, 'test notification sent');

  step('new interview email'); // 5. A new interview email arrives; the next cron run notifies within the minute.
  mail.push(later);
  const before = seen.pushes.length;
  await fetch(`${APPURL}/cdn-cgi/local/scheduled?cron=*+*+*+*+*`);
  await waitFor(() => seen.pushes.length > before, 30000, 'interview push');
  const push = seen.pushes[seen.pushes.length - 1];
  assert.equal(push.headers['content-encoding'], 'aes128gcm');
  assert.match(push.headers.authorization, /^vapid t=.+, k=.+/);
  const payload = JSON.parse(ece.decrypt(push.body, { version: 'aes128gcm', privateKey: ua, authSecret: auth }).toString());
  assert.equal(payload.title, 'Interview: Orbital');
  assert.match(payload.body, /confirm a video interview/);
  assert.equal(payload.url, '/#interviews');

  step('live refresh'); // 6. The open app picks the new email up without a reload.
  await waitFor(async () => (await page.locator('.list .nm').allTextContents()).includes('Orbital'), 30000, 'app to show the new email');

  step('move lane'); // 7. Moving an email between lanes sticks.
  const moved = await fetch(`${APPURL}/api/items/18c0000000000003`, { method: 'PATCH', headers: { cookie: `mz=${cookie.value}`, 'x-mailz': '1', 'content-type': 'application/json' }, body: JSON.stringify({ lane: 'rejection' }) }).then(r => r.json());
  assert.equal(moved.item.lane, 'rejection');
  assert.equal(moved.item.manual, true);

  step('auth checks'); // 8. Requests without the session or the custom header are refused.
  assert.equal((await fetch(APPURL + '/api/items')).status, 401);
  assert.equal((await fetch(APPURL + '/api/sync', { method: 'POST', headers: { cookie: `mz=${cookie.value}` } })).status, 400);

  assert.deepEqual(errors.filter(e => !/fonts\.g|ERR_|Failed to load resource/.test(e)), [], 'no console errors');
  console.log(`e2e passed: ${items.length} items, ${seen.claude.length} Claude calls, ${seen.pushes.length} pushes; screenshots in ${OUT}`);
} catch (e) {
  console.error(e);
  console.error('--- wrangler log ---\n' + wlog.slice(-4000));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  wr.kill('SIGTERM');
  mock.closeAllConnections();
  mock.close();
  setTimeout(() => process.exit(process.exitCode || 0), 500);
}
