import assert from 'node:assert/strict';
import { createECDH, randomBytes, webcrypto } from 'node:crypto';
import { test } from 'node:test';
import { createRequire } from 'node:module';
const ece = createRequire(import.meta.url)('http_ece');
import { isLinkedInAlert, parseLinkedIn, rules } from '../src/classify.js';
import { encryptPayload, vapidHeader } from '../src/push.js';
import { jobQuery } from '../src/sync.js';
import { b64u, clean, threadF, unb64u } from '../src/util.js';

test('push payload decrypts with an independent RFC 8291 implementation', async () => {
  const ua = createECDH('prime256v1');
  ua.generateKeys();
  const auth = randomBytes(16);
  const sub = { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) };
  const body = await encryptPayload(sub, JSON.stringify({ title: 'Interview: Acme', body: 'Pick a slot' }));
  const plain = ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: ua, authSecret: auth });
  assert.deepEqual(JSON.parse(plain.toString()), { title: 'Interview: Acme', body: 'Pick a slot' });
});

test('VAPID header is a valid ES256 JWT for the push service origin', async () => {
  const kp = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const keys = {
    publicKey: b64u(new Uint8Array(await webcrypto.subtle.exportKey('raw', kp.publicKey))),
    privateJwk: await webcrypto.subtle.exportKey('jwk', kp.privateKey),
  };
  const h = await vapidHeader(keys, 'https://fcm.googleapis.com/fcm/send/abc', 'https://mailz.example.workers.dev', 1_800_000_000_000);
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h);
  assert.ok(m, h);
  const claims = JSON.parse(Buffer.from(unb64u(m[2])).toString());
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.equal(claims.sub, 'https://mailz.example.workers.dev');
  assert.equal(claims.exp, 1_800_000_000 + 12 * 3600);
  assert.equal(m[4], keys.publicKey);
  const ok = await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, kp.publicKey, unb64u(m[3]), new TextEncoder().encode(`${m[1]}.${m[2]}`));
  assert.ok(ok, 'signature verifies');
});

test('LinkedIn alert subjects give a title and company', () => {
  assert.deepEqual(parseLinkedIn('Software Engineer job at Harvey Nash - 1 school alum'), { title: 'Software Engineer', company: 'Harvey Nash' });
  assert.deepEqual(parseLinkedIn("You may be a fit for JPMorganChase's Associate Security Engineer - AI Agent Development role - 6 connections"),
    { title: 'Associate Security Engineer - AI Agent Development', company: 'JPMorganChase' });
  assert.deepEqual(parseLinkedIn("Shiv, apply now to 'Front End Engineer at Vodafone'"), { title: 'Front End Engineer', company: 'Vodafone' });
  assert.deepEqual(parseLinkedIn('Stripe is hiring: Backend Engineer'), { title: 'Backend Engineer', company: 'Stripe' });
});

test('LinkedIn application updates are not treated as job alerts', () => {
  const alert = { fromEmail: 'jobs-noreply@linkedin.com', subject: "Shiv, apply now to 'Front End Engineer at Vodafone'", text: '' };
  const update = { fromEmail: 'jobs-noreply@linkedin.com', subject: 'Your application to Data Analyst at Acme', text: 'Unfortunately, Acme has decided...' };
  assert.equal(isLinkedInAlert(alert), true);
  assert.equal(isLinkedInAlert(update), false);
  assert.equal(isLinkedInAlert({ fromEmail: 'jobalerts-noreply@linkedin.com', subject: 'x', text: 'unfortunately' }), true);
});

test('keyword rules sort the obvious cases', () => {
  assert.equal(rules({ subject: 'Your application', text: 'We regret to inform you that we will not be moving forward' }).lane, 'rejection');
  assert.equal(rules({ subject: 'Interview invitation', text: 'Please share your availability for a 30 minute call' }).lane, 'interview');
  assert.equal(rules({ subject: 'Thank you for applying', text: 'We have received your application' }).lane, 'applied');
  assert.equal(rules({ subject: 'Your order', text: 'Unfortunately your delivery is delayed' }).lane, 'other');
});

test('helpers', () => {
  assert.equal(threadF('1a2472d322831ef2'), '1883756795290394354');
  assert.equal(clean('Hi ͏ ͏ there​'), 'Hi there');
  assert.match(jobQuery('2d'), /^newer_than:2d -from:me /);
});
