import { ClaudeError, classify, isLinkedInAlert, parseLinkedIn, rules } from './classify.js';
import { acquireLock, bumpRev, getKV, getKVs, releaseLock, setKV } from './db.js';
import { GmailAuthError, accessToken, getMessage, listMessages } from './google.js';
import { notifyAll } from './push.js';
import { clean, str } from './util.js';

const DAY = 864e5;
const PER_RUN = 30; // messages read per run; keeps a run under the free plan's 50 outbound requests
const BATCH = 15; // emails per Claude request

const ATS = [
  'myworkday.com', 'successfactors.com', 'successfactors.eu', 'smartrecruiters.com', 'greenhouse.io', 'lever.co', 'ashbyhq.com',
  'bamboohr.com', 'recruitmail.com', 'talent-community.com', 'occupop-mail.com', 'goodtime.io', 'workablemail.com', 'teamtailor.com',
  'icims.com', 'jobvite.com', 'taleo.net', 'oraclecloud.com', 'spottedzebra.co.uk', 'hackerrank.com', 'codility.com', 'hirevue.com',
  'calendly.com', 'dover.com', 'pinpointhq.com', 'personio.de', 'recruitee.com', 'breezy.hr', 'jazzhr.com',
].join(' OR ');

export const jobQuery = window =>
  `newer_than:${window} -from:me -from:linkedin.com -category:promotions -category:social ` +
  `(interview OR interviews OR "phone screen" OR "your application" OR "your candidacy" OR "regret to inform" OR "other candidates" ` +
  `OR subject:(application OR applying OR applied OR candidacy OR candidate OR assessment OR "next steps" OR position OR opportunity OR role OR offer OR availability OR shortlist OR recruiter OR hiring) ` +
  `OR from:(${ATS}))`;

export const linkedInQuery = window =>
  `newer_than:${window} from:(jobalerts-noreply@linkedin.com OR jobs-noreply@linkedin.com OR jobs-listings@linkedin.com)`;

const decodeEntities = s => String(s || '').replace(/&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (m, e) => {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()];
  if (named) return named;
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return Number.isFinite(n) ? String.fromCodePoint(n) : m;
});

async function pool(list, n, fn) {
  const out = new Array(list.length);
  let i = 0;
  const run = async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k]); } };
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, run));
  return out;
}

function whenText(eventAt) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(eventAt || '');
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3]));
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return m[4] ? `${day}, ${m[4]}:${m[5]}` : day;
}

async function enqueue(db, found, kind, notify) {
  if (!found.length) return 0;
  const now = Date.now();
  const stmt = db.prepare(
    `INSERT INTO queue (id, thread, kind, notify, tries, at) SELECT ?1, ?2, ?3, ?4, 0, ?5
     WHERE NOT EXISTS (SELECT 1 FROM seen WHERE id = ?1) ON CONFLICT(id) DO NOTHING`);
  const res = await db.batch(found.map(f => stmt.bind(f.id, f.thread, kind, notify ? 1 : 0, now)));
  return res.reduce((n, r) => n + (r.meta.changes || 0), 0);
}

async function finish(db, ids) {
  if (!ids.length) return;
  const now = Date.now();
  await db.batch(ids.flatMap(id => [
    db.prepare('INSERT INTO seen (id, at) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET at = excluded.at').bind(id, now),
    db.prepare('DELETE FROM queue WHERE id = ?').bind(id),
  ]));
}

async function existing(db, thread) {
  const row = await db.prepare('SELECT lane, manual, data FROM items WHERE id = ?').bind(thread).first();
  return row ? { lane: row.lane, manual: !!row.manual, ...JSON.parse(row.data) } : null;
}

const putItem = (db, item, manual) =>
  db.prepare(`INSERT INTO items (id, lane, date, manual, data, updated) VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET lane = excluded.lane, date = excluded.date, manual = excluded.manual, data = excluded.data, updated = excluded.updated`)
    .bind(item.id, item.lane, item.date, manual ? 1 : 0, JSON.stringify(item), Date.now()).run();

/**
 * One sync pass: find new job mail, sort it, store it, and push a notification for new interview mail.
 * Safe to call every minute; a lease stops runs overlapping.
 */
export async function runSync(env, { origin } = {}) {
  const db = env.DB;
  if (!(await getKV(db, 'refresh_token'))) return { ok: false, reason: 'not_connected' };
  if (!(await acquireLock(db, 120_000))) return { ok: false, reason: 'busy' };
  const report = { ok: true, queued: 0, read: 0, interviews: 0, changed: 0 };
  try {
    const token = await accessToken(env);
    const kv = await getKVs(db, ['backfill', 'origin']);
    const site = origin || kv.origin || 'https://mailz.invalid';
    const first = kv.backfill !== 'done';

    if (first) {
      report.queued += await enqueue(db, await listMessages(env, token, jobQuery('60d'), { max: 100, pages: 5 }), 'job', false);
      report.queued += await enqueue(db, await listMessages(env, token, linkedInQuery('14d'), { max: 60 }), 'li', false);
      await setKV(db, 'backfill', 'done');
    }
    report.queued += await enqueue(db, await listMessages(env, token, jobQuery('2d')), 'job', !first);
    report.queued += await enqueue(db, await listMessages(env, token, linkedInQuery('2d')), 'li', !first);

    const { results: rows } = await db.prepare(
      `SELECT id, thread, kind, notify, tries FROM queue ORDER BY notify DESC, kind = 'li', at, id LIMIT ?`).bind(PER_RUN).all();
    const mails = (await pool(rows, 6, async row => {
      const m = await getMessage(env, token, row.id);
      return m ? { ...m, row, text: clean(decodeEntities(m.snippet)).slice(0, 400), subject: clean(decodeEntities(m.subject)) } : { gone: row.id };
    }));
    report.read = mails.length;

    const done = [];
    const toSort = [];
    for (const m of mails) {
      if (m.gone) { done.push(m.gone); continue; }
      if (m.labels.includes('SENT') && !m.labels.includes('INBOX')) { done.push(m.id); continue; }
      if (m.row.kind === 'li' && isLinkedInAlert(m)) {
        const old = await existing(db, m.thread);
        const p = parseLinkedIn(m.subject);
        await putItem(db, {
          id: m.thread, lane: 'linkedin', title: str(p.title || m.subject, 160), company: str(p.company, 80),
          subject: str(m.subject, 200), date: m.date, saved: !!(old && old.saved),
        }, false);
        report.changed++;
        done.push(m.id);
        continue;
      }
      const old = await existing(db, m.thread);
      if (old && old.date > m.date) { done.push(m.id); continue; } // an older message of a thread we already have
      const d = new Date(m.date);
      m.received = `${d.toLocaleDateString('en-GB', { weekday: 'long', timeZone: env.TZ || 'Europe/Dublin' })} ${d.toISOString().slice(0, 10)}`;
      toSort.push(m);
    }

    const pushes = [];
    for (let i = 0; i < toSort.length; i += BATCH) {
      const batch = toSort.slice(i, i + BATCH);
      let sorted;
      try {
        sorted = await classify(env, batch);
        await setKV(db, 'claude_error', '');
      } catch (e) {
        const code = e instanceof ClaudeError ? e.code : 'claude_error';
        await setKV(db, 'claude_error', code);
        if (e instanceof ClaudeError && e.retry && batch.every(m => m.row.tries < 3)) {
          await db.batch(batch.map(m => db.prepare('UPDATE queue SET tries = tries + 1 WHERE id = ?').bind(m.id)));
          continue; // try Claude again next minute
        }
        sorted = new Map();
      }
      for (const m of batch) {
        const r = sorted.get(m.id) || rules(m);
        const old = await existing(db, m.thread);
        if (old && old.date > m.date) { done.push(m.id); continue; } // an older message of a thread we already have
        const keepManual = old && old.manual && r.lane !== 'interview';
        const lane = keepManual ? old.lane : r.lane;
        const item = {
          id: m.thread, lane,
          company: r.company || (old && old.company) || '', role: r.role || (old && old.role) || '',
          summary: r.summary, status: lane === 'interview' ? (r.lane === 'interview' ? r.status : 'update') : 'none',
          eventAt: lane === 'interview' ? (r.eventAt || (old && old.eventAt) || '') : '',
          subject: str(m.subject, 200), from: str(m.fromName, 80), email: str(m.fromEmail, 120), text: m.text,
          date: m.date, count: ((old && old.count) || 0) + 1, ai: r.ai !== false, saved: !!(old && old.saved),
        };
        await putItem(db, item, keepManual);
        report.changed++;
        done.push(m.id);
        if (m.row.notify && r.lane === 'interview') pushes.push(item);
      }
    }
    await finish(db, done);

    report.interviews = pushes.length;
    for (const it of pushes.slice(0, 3)) {
      const when = whenText(it.eventAt);
      await notifyAll(env, site, {
        title: `Interview: ${it.company || it.from || 'new email'}`,
        body: [it.summary || it.subject, when].filter(Boolean).join(' · '),
        tag: it.id,
        url: '/#interviews',
      });
    }
    if (pushes.length > 3) {
      await notifyAll(env, site, { title: `${pushes.length - 3} more interview emails`, body: 'Open Mailz to see them all.', tag: 'more', url: '/#interviews' });
    }

    await prune(db);
    if (report.changed) await bumpRev(db);
    await setKV(db, 'last_sync', Date.now());
    await setKV(db, 'gmail_error', '');
    return report;
  } catch (e) {
    if (e instanceof GmailAuthError) {
      await setKV(db, 'gmail_error', 'reconnect');
      if ((await getKV(db, 'reconnect_notified')) !== '1') {
        await setKV(db, 'reconnect_notified', '1');
        const site = origin || (await getKV(db, 'origin')) || 'https://mailz.invalid';
        await notifyAll(env, site, { title: 'Mailz lost access to Gmail', body: 'Tap to reconnect, or you will miss interview emails.', tag: 'reconnect', url: '/' });
      }
    } else {
      console.log('sync failed', e && e.stack || e);
      await setKV(db, 'gmail_error', 'gmail');
    }
    await bumpRev(db);
    return { ok: false, reason: e.code || 'error', message: String(e.message || e) };
  } finally {
    await releaseLock(db);
  }
}

async function prune(db) {
  const now = Date.now();
  await db.batch([
    db.prepare('DELETE FROM seen WHERE at < ?').bind(now - 30 * DAY),
    db.prepare(`DELETE FROM items WHERE manual = 0 AND lane = 'other' AND date < ?`).bind(now - 14 * DAY),
    db.prepare(`DELETE FROM items WHERE lane = 'applied' AND date < ?`).bind(now - 75 * DAY),
    db.prepare(`DELETE FROM items WHERE lane = 'linkedin' AND json_extract(data, '$.saved') = 0 AND date < ?`).bind(now - 30 * DAY),
    db.prepare(`DELETE FROM items WHERE lane IN ('interview', 'rejection') AND date < ?`).bind(now - 180 * DAY),
  ]);
}
