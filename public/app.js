// Mailz app: renders the four screens from /api data and manages interview alerts on this device.
const DAY = 864e5;
const S = {
  state: null, items: new Map(), rev: -1, view: 'today', seg: 'all', jf: 'all', jq: '',
  sheet: null, busy: false, signedOut: false, offline: false, push: 'unknown', installEvt: null,
};

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const P = {
  mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3.5 7l8.5 6 8.5-6"/>',
  home: '<path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/>',
  calok: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18M9 15l2 2 4-4"/>',
  box: '<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4"/>',
  case: '<rect x="3" y="7" width="18" height="13" rx="2.5"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>',
  bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  off: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/><path d="M3 3l18 18"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  dots: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  mark: '<path d="M18 21l-6-4-6 4V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/>',
  out: '<path d="M7 17L17 7M8 7h9v9"/>',
  find: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  sync: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
};
const ic = (n, s = 18, w = 1.9, fill = 'none') => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="${fill}" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n]}</svg>`;
const TINTS = ['tb', 'tp', 'tr2', 'tg', 'ta', 'tn'];
const tint = s => TINTS[[...String(s)].reduce((a, c) => a + c.charCodeAt(0), 0) % TINTS.length];
const initial = s => (String(s || '?').match(/[A-Za-z0-9]/) || ['?'])[0].toUpperCase();
const nameOf = r => r.company || r.from || r.subject || 'Unknown';

const sod = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return +x; };
const monday = () => { const x = new Date(sod()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return +x; };
function parseLocal(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(s || '');
  if (!m) return null;
  const d = new Date(+m[1], m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0);
  return isNaN(d) ? null : { ms: +d, time: !!m[4] };
}
function ago(ms) {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  if (s < 7 * 86400) return Math.floor(s / 86400) + 'd';
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
const timeText = ms => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
function whenText(ev) {
  const day = new Date(ev.ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  return ev.time ? `${day}, ${timeText(ev.ms)}` : day;
}
function relText(ev) {
  const n = Math.round((sod(new Date(ev.ms)) - sod()) / DAY);
  if (n === 0) return 'Today'; if (n === 1) return 'Tomorrow'; if (n > 1) return `In ${n} days`;
  if (n === -1) return 'Yesterday'; return `${-n} days ago`;
}
function gmailUrl(r) {
  let f = '';
  try { f = BigInt('0x' + r.id).toString(); } catch { /* not a Gmail id */ }
  const who = S.state && S.state.email ? `authuser=${encodeURIComponent(S.state.email)}` : '';
  return f ? `https://mail.google.com/mail/?${who}#all/thread-f:${f}` : 'https://mail.google.com/';
}
function gcal(r, ev) {
  const p = n => String(n).padStart(2, '0');
  const f = d => `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}` + (ev.time ? `T${p(d.getHours())}${p(d.getMinutes())}00` : '');
  const end = new Date(ev.ms + (ev.time ? 36e5 : DAY));
  const title = [r.company, r.role || 'Interview'].filter(Boolean).join(': ');
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${f(new Date(ev.ms))}/${f(end)}&details=${encodeURIComponent(`${r.summary || ''}\n${gmailUrl(r)}`)}`;
}

/* ---------- data ---------- */
async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: opts.method && opts.method !== 'GET' ? { 'x-mailz': '1', 'content-type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 401) { S.signedOut = true; throw new Error('signed_out'); }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function refresh(force) {
  try {
    const st = await api('/api/state');
    S.offline = false; S.signedOut = false;
    const changed = force || st.rev !== S.rev;
    S.state = st;
    if (changed) {
      const { items } = await api('/api/items');
      S.items = new Map(items.map(r => [r.id, r]));
      S.rev = st.rev;
    }
  } catch (e) {
    if (e.message !== 'signed_out') S.offline = true;
  }
  render();
}

async function checkNow() {
  if (S.busy) return;
  S.busy = true; renderTop();
  try {
    const r = await api('/api/sync', { method: 'POST' });
    S.state = r.state;
    await refresh(true);
    if (r.report && r.report.reason === 'busy') toast('Already checking Gmail');
  } catch (e) {
    if (e.message !== 'signed_out') toast('Could not reach Mailz');
  }
  S.busy = false; render();
}

const lane = l => [...S.items.values()].filter(r => r.lane === l);
function ivInfo(r) {
  const ev = parseLocal(r.eventAt), past = ev ? ev.ms < sod() : Date.now() - r.date > 21 * DAY;
  const todo = r.status === 'todo' && !past;
  const up = !!ev && !past;
  return { ev, past, todo, up, label: up ? (todo ? 'To do' : 'Booked') : todo ? 'To do' : past ? 'Done' : 'Update', cls: todo ? 'ta' : up ? 'tg' : past ? 'tn' : 'tb' };
}
function interviews() {
  return lane('interview').map(r => ({ r, i: ivInfo(r) }))
    .sort((a, b) => (b.i.up - a.i.up) || (a.i.up ? a.i.ev.ms - b.i.ev.ms : 0) || (b.i.todo - a.i.todo) || b.r.date - a.r.date);
}
function jobGroups() {
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const g = new Map();
  lane('linkedin').sort((a, b) => b.date - a.date).forEach(r => {
    const k = `${norm(r.title || r.subject)}|${norm(r.company)}`;
    if (!g.has(k)) g.set(k, { top: r, all: [] });
    g.get(k).all.push(r);
  });
  return [...g.values()].map(x => ({ ...x, saved: x.all.some(r => r.saved) }));
}
async function patch(id, body) {
  const r = S.items.get(id);
  if (!r) return;
  S.items.set(id, { ...r, ...body, manual: body.lane ? true : r.manual });
  render();
  try {
    const { item } = await api(`/api/items/${id}`, { method: 'PATCH', body });
    S.items.set(id, item);
    S.rev++; // our own change; the next poll fetches the server's count
  } catch {
    S.items.set(id, r);
    toast('Could not save that change');
  }
  render();
}

/* ---------- alerts on this device ---------- */
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const keyBytes = k => { const s = atob(k.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (k.length % 4)) % 4)); return Uint8Array.from(s, c => c.charCodeAt(0)); };
const sameKey = (a, b) => a && b && a.byteLength === b.byteLength && new Uint8Array(a).every((v, i) => v === b[i]);

async function checkPush() {
  if (!pushSupported()) { S.push = 'unsupported'; return; }
  if (Notification.permission === 'denied') { S.push = 'blocked'; return; }
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && S.state && !sameKey(sub.options.applicationServerKey, keyBytes(S.state.vapidKey))) { await sub.unsubscribe(); sub = null; }
  if (sub && Notification.permission === 'granted') {
    S.push = 'on';
    api('/api/push', { method: 'POST', body: { subscription: sub.toJSON() } }).catch(() => {}); // keep the server's copy current
  } else S.push = 'off';
}

async function enableAlerts() {
  if (!pushSupported()) { toast('This browser cannot show notifications'); return; }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { S.push = perm === 'denied' ? 'blocked' : 'off'; render(); return; }
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(S.state.vapidKey) });
    await api('/api/push', { method: 'POST', body: { subscription: sub.toJSON() } });
    S.push = 'on';
    await api('/api/push/test', { method: 'POST' });
    toast('Alerts are on. A test notification is on its way.');
  } catch (e) {
    toast('Could not turn on alerts. Try again.');
  }
  await refresh(true);
}

async function disableAlerts() {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    await api('/api/push', { method: 'DELETE', body: { endpoint: sub.endpoint } }).catch(() => {});
    await sub.unsubscribe();
  }
  S.push = 'off';
  await refresh(true);
}

/* ---------- views ---------- */
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}

function welcome() {
  return `<main class="welcome">
    <span class="mark" aria-hidden="true">${ic('mail', 32, 2)}</span>
    <div><h1>Mailz</h1><p class="sub">Your job hunt in three lanes. Mute Gmail; Mailz pings you only for interviews.</p></div>
    <ul>
      <li><span class="ti tg" aria-hidden="true">${ic('calok')}</span><div><b>Interviews</b><span>Invites, screens, assessments and offers. You get a notification within about a minute.</span></div></li>
      <li><span class="ti tn" aria-hidden="true">${ic('box')}</span><div><b>Rejections</b><span>Sorted quietly, with a weekly count.</span></div></li>
      <li><span class="ti tb" aria-hidden="true">${ic('case')}</span><div><b>Job alerts</b><span>LinkedIn alerts, with duplicates merged.</span></div></li>
    </ul>
    <a class="btn big" href="/auth/login">${ic('mail', 18, 2)}Connect Gmail</a>
    <p class="note">Mailz only reads your mail. It never sends, deletes or changes anything.</p>
  </main>`;
}

function syncLabel() {
  const st = S.state;
  if (S.busy) return ['busy', 'Checking Gmail…'];
  if (S.offline) return ['err', 'Offline'];
  if (!st) return ['busy', 'Loading…'];
  if (st.gmailError) return ['err', st.gmailError === 'reconnect' ? 'Gmail disconnected' : 'Gmail error'];
  if (st.sorting && st.queued) return ['busy', `Sorting ${st.queued} emails…`];
  if (st.sorting) return ['busy', 'Reading your Gmail…'];
  if (!st.lastSync) return ['busy', 'Starting…'];
  const age = Date.now() - st.lastSync;
  return age < 3 * 60e3 ? ['', 'Live'] : ['err', `Checked ${ago(st.lastSync)} ago`];
}

function renderTop() {
  const el = $('#sync');
  if (!el) return;
  const [cls, text] = syncLabel();
  el.className = `sync ${cls}`;
  el.querySelector('span').textContent = text;
  $('#refresh').className = `ib${S.busy ? ' busy' : ''}`;
}

function banners() {
  const st = S.state;
  if (!st) return '';
  if (st.gmailError === 'reconnect' || !st.connected) {
    return `<div class="banner err" role="alert"><b>Mailz can't read your Gmail</b><p>Google access ended, so new interview emails won't reach you. Reconnect to fix it.</p><a class="btn2" href="/auth/login">Reconnect Gmail</a></div>`;
  }
  if (st.claudeError === 'claude_key' || st.claudeError === 'claude_request') {
    return `<div class="banner" role="alert"><b>Claude isn't sorting your mail</b><p>The Anthropic API key was refused, so Mailz is using simple keyword rules. Check ANTHROPIC_API_KEY and your credit balance.</p></div>`;
  }
  return '';
}

function alertCard() {
  if (S.push === 'on' || S.push === 'unknown') return '';
  if (S.push === 'unsupported') return `<div class="banner"><b>Notifications need Chrome</b><p>Open Mailz in Chrome and install it to get interview alerts.</p></div>`;
  if (S.push === 'blocked') return `<div class="banner"><b>Notifications are blocked</b><p>Allow notifications for this site in Chrome's site settings, then reopen Mailz.</p></div>`;
  return `<section class="alert" aria-label="Interview alerts"><div class="row">${ic('bell', 22, 2)}<b>Turn on interview alerts</b></div>
    <p>Get a notification on this phone within about a minute of an interview email. Nothing else pings you.</p>
    <button class="btn" data-act="alerts-on">Turn on alerts</button></section>`;
}

function heroHtml(list) {
  const next = list.find(x => x.i.up), todo = list.find(x => x.i.todo);
  const x = next || todo;
  if (!x) return `<section class="hero"><div class="lbl"><span>Next interview</span></div><div><h3>Nothing booked yet</h3><p>Interview and screening invites land here first.</p></div></section>`;
  const { r, i } = x, d = i.ev ? new Date(i.ev.ms) : null;
  return `<section class="hero" aria-label="${next ? 'Next interview' : 'Needs your reply'}">
    <div class="lbl"><span>${next ? 'Next interview' : 'Needs your reply'}</span>${i.ev ? `<em>${esc(relText(i.ev))}</em>` : ''}</div>
    <div class="row">${d ? `<div class="date"><small>${esc(d.toLocaleDateString(undefined, { weekday: 'short' }).toUpperCase())}</small><b>${d.getDate()}</b></div>` : `<div class="date">${ic('mail', 24)}</div>`}
      <div class="grow"><h3 class="one">${esc(nameOf(r))}</h3><p>${esc([r.role, i.ev && i.ev.time ? timeText(i.ev.ms) : ''].filter(Boolean).join(', ') || r.summary)}</p></div></div>
    <div class="duo">${i.up ? `<a class="hb" href="${esc(gcal(r, i.ev))}" target="_blank" rel="noopener">${ic('cal', 16, 2)}Add to calendar</a>` : `<button class="hb" data-act="open" data-id="${esc(r.id)}">Details</button>`}<a class="hb alt" href="${esc(gmailUrl(r))}" target="_blank" rel="noopener">${ic('mail', 16, 2)}Open in Gmail</a></div>
  </section>`;
}

function rowHtml(r, right, line2, line3) {
  return `<li><button class="it" data-act="open" data-id="${esc(r.id)}"><span class="av ${tint(nameOf(r))}" aria-hidden="true">${esc(initial(nameOf(r)))}</span><span class="bd"><span class="l1"><span class="nm">${esc(nameOf(r))}</span><span class="tm">${esc(right)}</span></span>${line2 ? `<span class="small mute one">${esc(line2)}</span>` : ''}${line3 || ''}</span></button></li>`;
}

const emptyText = fallback => (S.state && S.state.sorting ? 'Sorting your mail…' : fallback);

function viewToday() {
  const iv = interviews(), rj = lane('rejection'), jobs = jobGroups(), wk = monday();
  const todo = iv.filter(x => x.i.todo).length, up = iv.filter(x => x.i.up).length;
  const recent = [...S.items.values()].filter(r => r.lane === 'interview' || r.lane === 'rejection').sort((a, b) => b.date - a.date).slice(0, 6);
  const others = lane('other').length, applied = lane('applied').length;
  const pill = { interview: ['Interview', 'tg'], rejection: ['Rejection', 'tn'] };
  return `<section class="sec"><div><h1>Today</h1><p class="sub">${esc(new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }))}${todo ? `, ${todo} interview${todo > 1 ? 's' : ''} need${todo > 1 ? '' : 's'} you` : ''}</p></div></section>
  ${alertCard()}
  ${heroHtml(iv)}
  <section class="sec"><div class="sh"><h2>Lanes</h2><span>Only interviews ping you</span></div>
    <div class="bento">
      <a class="tile tall tg" href="#interviews"><div class="tr"><span class="ti" aria-hidden="true">${ic('calok', 22)}</span><span class="flag on">${ic('bell', 12, 2.4)}Priority</span></div><div><div class="num">${iv.length}</div><div class="tt" style="margin-top:8px">Interviews</div><div class="tc">${todo} to do, ${up} upcoming</div></div></a>
      <a class="tile tn" href="#rejections"><div class="tr"><span class="ti" aria-hidden="true">${ic('box')}</span><span class="flag">${ic('off', 13, 2.2)}Quiet</span></div><div><div class="row" style="gap:7px;align-items:baseline"><span class="num">${rj.length}</span><span class="tt">Rejections</span></div><div class="tc">${rj.filter(r => r.date >= wk).length} this week</div></div></a>
      <a class="tile tb" href="#jobs"><div class="tr"><span class="ti" aria-hidden="true">${ic('case')}</span><span class="flag">${ic('off', 13, 2.2)}Quiet</span></div><div><div class="row" style="gap:7px;align-items:baseline"><span class="num">${jobs.length}</span><span class="tt">Job alerts</span></div><div class="tc">${jobs.filter(g => g.top.date >= sod()).length} new today</div></div></a>
    </div></section>
  <section class="sec"><div class="sh"><h2>Recently sorted</h2><span>Interviews and rejections</span></div>
    ${recent.length ? `<ul class="list">${recent.map(r => rowHtml(r, ago(r.date), r.summary || r.subject, `<span class="pill ${pill[r.lane][1]}" style="margin-top:4px">${pill[r.lane][0]}</span>`)).join('')}</ul>` : `<div class="card empty">${emptyText('Nothing sorted yet.')}</div>`}
    <p class="note">${ic('off', 14, 2)}${others + applied} other ${others + applied === 1 ? 'email' : 'emails'} checked and left in Gmail${applied ? ` (${applied} application ${applied === 1 ? 'receipt' : 'receipts'})` : ''}</p></section>`;
}

function ivCard({ r, i }) {
  return `<article class="card iv">
    <div class="row"><span class="sq ${tint(nameOf(r))}" aria-hidden="true">${esc(initial(nameOf(r)))}</span>
      <div class="grow"><h3 class="one">${esc(nameOf(r))}</h3><p class="small mute one" style="margin:2px 0 0">${esc(r.role || r.subject)}</p></div>
      <span class="pill ${i.cls}">${i.label}</span></div>
    ${i.ev ? `<div class="when"><span class="ic" aria-hidden="true">${ic('clock')}</span><div class="grow"><b class="small" style="display:block">${esc(whenText(i.ev))}</b><span class="small mute">${esc(r.summary)}</span></div><span class="chip">${esc(relText(i.ev))}</span></div>` : `<p class="sum">${esc(r.summary || r.subject)}</p>`}
    <div class="acts">${i.up ? `<a class="btn" href="${esc(gcal(r, i.ev))}" target="_blank" rel="noopener">Add to calendar</a><a class="btn2" href="${esc(gmailUrl(r))}" target="_blank" rel="noopener">Open in Gmail</a>` : `<a class="btn" href="${esc(gmailUrl(r))}" target="_blank" rel="noopener">Open in Gmail</a>`}<button class="more" data-act="open" data-id="${esc(r.id)}" aria-label="More about ${esc(nameOf(r))}">${ic('dots', 20, 2.4)}</button></div>
  </article>`;
}

function viewInterviews() {
  const all = interviews(), f = { all: () => true, todo: x => x.i.todo, up: x => x.i.up, past: x => !x.i.todo && !x.i.up };
  const segs = [['all', 'All'], ['todo', 'To do'], ['up', 'Upcoming'], ['past', 'Past']];
  const shown = all.filter(f[S.seg]);
  return `<section class="sec"><div><h1>Interviews</h1><p class="sub">${all.length} ${all.length === 1 ? 'conversation' : 'conversations'}, ${all.filter(f.todo).length} ${all.filter(f.todo).length === 1 ? 'needs' : 'need'} you</p></div>
    <div class="seg" role="group" aria-label="Filter interviews">${segs.map(([k, l]) => `<button data-act="seg" data-k="${k}" aria-pressed="${S.seg === k}">${l}<small>${all.filter(f[k]).length}</small></button>`).join('')}</div></section>
    <div class="stack">${shown.length ? shown.map(ivCard).join('') : `<div class="card empty">${emptyText('Nothing here.')}</div>`}</div>`;
}

function viewRejections() {
  const rj = lane('rejection').sort((a, b) => b.date - a.date), wk = monday();
  const weeks = Array.from({ length: 8 }, (_, k) => { const s = wk - (7 - k) * 7 * DAY; return rj.filter(r => r.date >= s && r.date < s + 7 * DAY).length; });
  const max = Math.max(1, ...weeks);
  const groups = [['This week', r => r.date >= wk], ['Last week', r => r.date >= wk - 7 * DAY && r.date < wk], ['Earlier', r => r.date < wk - 7 * DAY]];
  return `<section class="sec"><div class="sh" style="align-items:flex-end"><div><h1>Rejections</h1><p class="sub">${rj.length} so far</p></div><span class="flag" style="margin-bottom:6px">${ic('off', 14, 2)}Never pings</span></div></section>
    <section class="card chart" aria-label="Rejections per week">
      <div class="stats"><div><b>${weeks[7]}</b><span>This week</span></div><div><b>${weeks[6]}</b><span>Last week</span></div><div><b>${rj.length}</b><span>Total</span></div></div>
      <div><div class="bars" aria-hidden="true">${weeks.map(v => `<i style="height:${Math.round(v / max * 100)}%"></i>`).join('')}</div><div class="axis" style="margin-top:8px"><span>8 weeks ago</span><span>This week</span></div></div>
    </section>
    ${rj.length ? groups.map(([g, fn]) => { const l = rj.filter(fn); return l.length ? `<section class="sec"><h2 class="grp">${g}</h2><ul class="list">${l.map(r => rowHtml(r, ago(r.date), r.role, `<span class="small" style="color:var(--nI)">${esc(r.summary)}</span>`)).join('')}</ul></section>` : ''; }).join('') : `<div class="card empty">${emptyText('No rejections found. Good.')}</div>`}`;
}

function jobsList() {
  const q = S.jq.trim().toLowerCase();
  const g = jobGroups()
    .filter(x => (S.jf === 'saved' ? x.saved : S.jf === 'today' ? x.top.date >= sod() : true))
    .filter(x => !q || `${x.top.title} ${x.top.company}`.toLowerCase().includes(q));
  if (!g.length) return `<div class="card empty">${q || S.jf !== 'all' ? 'No jobs match.' : emptyText('No LinkedIn job alerts in the last 2 weeks.')}</div>`;
  return g.map(x => {
    const r = x.top, name = r.company || 'LinkedIn';
    return `<article class="card job"><div class="row" style="align-items:flex-start"><span class="sq ${tint(name)}" aria-hidden="true">${esc(initial(name))}</span>
      <div class="grow" style="padding-top:2px"><h3>${esc(r.title || r.subject)}</h3><p class="small mute" style="margin:3px 0 0">${esc(r.company || 'Company not named')}</p></div>
      <button class="save" data-act="save" data-id="${esc(r.id)}" aria-pressed="${x.saved}" aria-label="Save ${esc(r.title)}">${ic('mark', 18, 2, x.saved ? 'currentColor' : 'none')}</button></div>
      <div class="jf"><span class="small mute">${esc(ago(r.date))}</span>${x.all.length > 1 ? `<span class="pill tp">In ${x.all.length} alerts</span>` : ''}
      <a class="lk first" href="${esc(gmailUrl(r))}" target="_blank" rel="noopener">Alert</a><a class="lk" href="https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(`${r.title || ''} ${r.company || ''}`)}" target="_blank" rel="noopener">LinkedIn${ic('out', 14, 2.2)}</a></div></article>`;
  }).join('');
}

function viewJobs() {
  const all = jobGroups(), dup = lane('linkedin').length - all.length;
  const chips = [['all', 'All', all.length], ['today', 'Today', all.filter(x => x.top.date >= sod()).length], ['saved', 'Saved', all.filter(x => x.saved).length]];
  return `<section class="sec"><div class="sh" style="align-items:flex-end"><div><h1>Job alerts</h1><p class="sub">${all.length} from LinkedIn${dup > 0 ? `, ${dup} duplicate${dup > 1 ? 's' : ''} merged` : ''}</p></div><span class="flag" style="margin-bottom:6px">${ic('off', 14, 2)}Quiet</span></div>
    <label class="search">${ic('find', 18, 2)}<input id="jobq" type="search" aria-label="Search jobs" placeholder="Search roles or companies" value="${esc(S.jq)}"></label>
    <div class="chips" role="group" aria-label="Filter jobs">${chips.map(([k, l, n]) => `<button data-act="jf" data-k="${k}" aria-pressed="${S.jf === k}"><span>${l}<small class="mute">${n}</small></span></button>`).join('')}</div></section>
    <div class="stack" id="jobList">${jobsList()}</div>`;
}

function renderTabs() {
  const todo = interviews().filter(x => x.i.todo).length;
  const t = [['today', 'Today', 'home'], ['interviews', 'Interviews', 'calok'], ['rejections', 'Rejections', 'box'], ['jobs', 'Jobs', 'case']];
  return `<div class="tabs"><nav aria-label="Sections">${t.map(([k, l, i]) => `<a href="#${k}"${S.view === k ? ' aria-current="page"' : ''}>${ic(i, 24, S.view === k ? 2.1 : 1.8)}<span>${l}</span>${k === 'interviews' && todo ? `<span class="badge" aria-label="${todo} to do">${todo}</span>` : ''}</a>`).join('')}</nav></div>`;
}

function render() {
  const root = $('#root');
  if (S.signedOut) { root.innerHTML = welcome(); closeSheet(); return; }
  if (document.activeElement && document.activeElement.id === 'jobq' && S.view === 'jobs' && $('#jobList')) {
    $('#jobList').innerHTML = jobsList(); renderTop(); return;
  }
  const v = { today: viewToday, interviews: viewInterviews, rejections: viewRejections, jobs: viewJobs }[S.view] || viewToday;
  root.innerHTML = `<div class="wrap">
    <header class="top">
      <span class="logo"><i>${ic('mail', 17, 2)}</i>Mailz</span>
      <span class="sync busy" id="sync" role="status"><b></b><span></span></span>
      <button class="ib" id="refresh" data-act="refresh" aria-label="Check Gmail now">${ic('sync', 18, 2)}</button>
      <button class="ib" data-act="settings" aria-label="Settings">${ic('gear', 18, 2)}</button>
    </header>
    ${banners()}
    <main>${S.state ? v() : '<section class="sec"><h1>Today</h1><p class="sub">Loading…</p></section>'}</main>
  </div>${renderTabs()}`;
  renderTop();
  if (S.sheet) openSheet(S.sheet);
}

function sheetFrame(label, inner) {
  const sh = $('#sheet');
  sh.innerHTML = `<div role="dialog" aria-modal="true" aria-label="${esc(label)}"><span class="grab"></span>${inner}<button class="btn2" data-act="close">Close</button></div>`;
  if (sh.hidden) { sh.hidden = false; const b = sh.querySelector('[data-act=close]'); if (b) b.focus(); }
}

function openSheet(id) {
  if (id === 'settings') return openSettings();
  const r = S.items.get(id);
  if (!r) { closeSheet(); return; }
  S.sheet = id;
  if (r.lane === 'linkedin') {
    sheetFrame('Job alert', `<div><h3>${esc(r.title || r.subject)}</h3><p class="small mute">${esc(r.company || '')}</p></div><a class="btn" href="${esc(gmailUrl(r))}" target="_blank" rel="noopener">Open alert in Gmail</a>`);
    return;
  }
  const ev = r.lane === 'interview' ? ivInfo(r) : null;
  const moves = [['interview', 'Interview'], ['rejection', 'Rejection'], ['other', 'Not job mail']];
  sheetFrame('Email details', `
    <div class="row"><span class="av ${tint(nameOf(r))}" aria-hidden="true">${esc(initial(nameOf(r)))}</span><div class="grow"><h3>${esc(nameOf(r))}</h3><p class="small mute" style="margin:2px 0 0">${esc([r.role, ago(r.date)].filter(Boolean).join(', '))}</p></div></div>
    <div><b class="small" style="display:block">${esc(r.subject)}</b><span class="small mute">From ${esc(r.from)}${r.email ? ` (${esc(r.email)})` : ''}</span></div>
    ${r.summary ? `<p style="margin:0;font-size:15px">${esc(r.summary)}</p>` : ''}
    ${r.text ? `<p class="quote">${esc(r.text)}</p>` : ''}
    <div class="duo">${ev && ev.up ? `<a class="btn" href="${esc(gcal(r, ev.ev))}" target="_blank" rel="noopener">Add to calendar</a>` : ''}<a class="${ev && ev.up ? 'btn2' : 'btn'}" href="${esc(gmailUrl(r))}" target="_blank" rel="noopener"${ev && ev.up ? '' : ' style="grid-column:span 2"'}>Open in Gmail</a></div>
    <div><p class="small mute" style="margin:0 0 8px">Wrong lane? Move it</p><div class="moves">${moves.map(([k, l]) => `<button data-act="move" data-id="${esc(r.id)}" data-k="${k}" aria-pressed="${r.lane === k}">${l}</button>`).join('')}</div></div>`);
}

function openSettings() {
  S.sheet = 'settings';
  const st = S.state || {};
  const pushRow = {
    on: ['On for this phone', `<button class="pillbtn" data-act="alerts-test">Test</button><button class="pillbtn" data-act="alerts-off">Turn off</button>`],
    off: ['Off for this phone', `<button class="pillbtn" data-act="alerts-on">Turn on</button>`],
    blocked: ['Blocked in Chrome settings', ''],
    unsupported: ['Not supported in this browser', ''],
    unknown: ['Checking…', ''],
  }[S.push];
  sheetFrame('Settings', `<h2>Settings</h2>
    <div class="set">
      <div><span class="grow"><b>Interview alerts</b><span>${esc(pushRow[0])}${st.devices ? `, ${st.devices} device${st.devices > 1 ? 's' : ''} in total` : ''}</span></span>${pushRow[1]}</div>
      <div><span class="grow"><b>Gmail</b><span>${esc(st.email || '')}${st.lastSync ? `, checked ${ago(st.lastSync) === 'now' ? 'just now' : `${ago(st.lastSync)} ago`}` : ''}</span></span><button class="pillbtn" data-act="refresh">Check now</button></div>
      <div><span class="grow"><b>Sorting</b><span>${esc(st.model || '')}${st.claudeError ? ' (using keyword rules right now)' : ''}</span></span></div>
      ${S.installEvt ? `<div><span class="grow"><b>Install Mailz</b><span>Add it to your home screen as an app</span></span><button class="pillbtn" data-act="install">Install</button></div>` : ''}
      <div><span class="grow"><b>Google access</b><span>Reconnect if alerts stop</span></span><a class="pillbtn" href="/auth/login">Reconnect</a></div>
      <div><span class="grow"><b>Sign out</b><span>Alerts keep working on your other devices</span></span><button class="pillbtn" data-act="logout">Sign out</button></div>
    </div>`);
}

function closeSheet() { S.sheet = null; const sh = $('#sheet'); sh.hidden = true; sh.innerHTML = ''; }

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  if (e.target.id === 'sheet') { closeSheet(); return; }
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act, id = b.dataset.id;
  if (a === 'refresh') checkNow();
  else if (a === 'settings') openSettings();
  else if (a === 'seg') { S.seg = b.dataset.k; render(); }
  else if (a === 'jf') { S.jf = b.dataset.k; render(); }
  else if (a === 'open') openSheet(id);
  else if (a === 'close') closeSheet();
  else if (a === 'move') patch(id, { lane: b.dataset.k });
  else if (a === 'save') {
    const g = jobGroups().find(x => x.top.id === id);
    if (g) { const v = !g.saved; for (const r of g.all) if (r.saved !== v && (v ? r === g.top : true)) patch(r.id, { saved: v }); }
  }
  else if (a === 'alerts-on') enableAlerts();
  else if (a === 'alerts-off') disableAlerts();
  else if (a === 'alerts-test') { const r = await api('/api/push/test', { method: 'POST' }).catch(() => null); toast(r && r.sent ? 'Test notification sent' : 'No device took the test. Turn alerts off and on again.'); }
  else if (a === 'install' && S.installEvt) { S.installEvt.prompt(); S.installEvt = null; closeSheet(); }
  else if (a === 'logout') { await api('/api/logout', { method: 'POST' }).catch(() => {}); S.signedOut = true; render(); }
});
document.addEventListener('input', e => { if (e.target.id === 'jobq') { S.jq = e.target.value; $('#jobList').innerHTML = jobsList(); } });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.sheet) closeSheet(); });

const route = () => {
  const h = location.hash.slice(1);
  S.view = ['today', 'interviews', 'rejections', 'jobs'].includes(h) ? h : 'today';
  closeSheet(); render(); window.scrollTo(0, 0);
};
window.addEventListener('hashchange', route);
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.installEvt = e; });
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
setInterval(() => { if (!document.hidden) refresh(); }, 15_000);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data && e.data.type === 'refresh') refresh(true);
    if (e.data && e.data.type === 'open' && e.data.url) { const u = new URL(e.data.url); if (u.hash !== location.hash) location.hash = u.hash; refresh(true); }
  });
}

route();
refresh(true).then(() => { if (!S.signedOut) checkPush().then(render); });
