// Who can reach what. Runs the real app (astro dev) against local stand-ins for Supabase, Redis and Resend,
// so nothing leaves this machine. Database row rules are tested separately in supabase/tests/access.sql.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const APP = 4611, STUB = 4612;
const base = `http://localhost:${APP}`;
const WEBHOOK_SECRET = 'whsec_' + Buffer.from('test-secret').toString('base64');
const jwt = (email, aal) => `x.${Buffer.from(JSON.stringify({ email, aal })).toString('base64url')}.${crypto.createHash('sha1').update(email + aal).digest('hex')}`;
const users = new Map(); // token -> user
const ADMIN = 'boss@example.test'; // the only stand-in user holding the admin role
const userFor = (email, factors = []) => ({ id: 'u-' + email, email, factors, app_metadata: email === ADMIN ? { role: 'admin' } : {} });
const userToken = (email, aal = 'aal1', factors = []) => { const t = jwt(email, aal); users.set(t, userFor(email, factors)); return t; };
const db = { customers: [], orders: [] };
const mail = [], log = [], contacts = [], kv = new Map();
let redisHits = 0, app;

const match = (row, params) => [...params].every(([k, v]) => {
  if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(k)) return true;
  if (v === 'is.null') return row[k] == null;
  if (v === 'not.is.null') return row[k] != null;
  return String(row[k]) === v.replace(/^eq\./, '');
});

function redis([op, key, ...rest]) {
  redisHits++;
  if (op === 'INCR') { kv.set(key, Number(kv.get(key) || 0) + 1); return kv.get(key); }
  if (op === 'SET') { if (rest.includes('NX') && kv.has(key)) return null; kv.set(key, rest[0]); return 'OK'; }
  if (op === 'GET') return kv.get(key) ?? null;
  if (op === 'ZREM') return 1;
  if (op === 'HGETALL' || op === 'LRANGE' || op === 'ZRANGEBYSCORE') return [];
  return 0;
}

const stub = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const url = new URL(req.url, 'http://x'), body = raw ? JSON.parse(raw) : null;
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    const bearer = (req.headers.authorization || '').replace('Bearer ', '');
    log.push({ method: req.method, path: url.pathname, query: url.search, key: req.headers.apikey, bearer });
    if (url.pathname === '/redis') return send(200, { result: redis(body) });
    if (url.pathname.startsWith('/contacts')) { contacts.push([req.method, decodeURIComponent(url.pathname), body]); return send(200, {}); }
    if (url.pathname.startsWith('/emails')) { mail.push(...[body].flat()); return send(200, {}); }
    if (url.pathname === '/auth/v1/admin/generate_link') return req.headers.apikey === 'sb_secret_test' ? send(200, { email_otp: '123456' }) : send(401, {});
    if (url.pathname === '/auth/v1/verify') return body.token === '123456' ? send(200, { access_token: userToken(body.email), refresh_token: 'r', user: userFor(body.email) }) : send(403, {});
    if (url.pathname === '/auth/v1/user') return users.has(bearer) ? send(200, users.get(bearer)) : send(401, {});
    if (url.pathname.startsWith('/auth/v1/token')) return send(400, {});
    if (url.pathname.startsWith('/rest/v1/')) {
      const table = db[url.pathname.split('/').pop()];
      const admin = req.headers.apikey === 'sb_secret_test';
      const me = users.get(bearer);
      if (!admin && !me) return send(401, {});
      // A customer session only ever sees its own rows, as row security does.
      const mine = db.customers.filter((c) => c.email === me?.email).map((c) => c.id);
      const visible = admin ? table : table.filter((r) => (table === db.customers ? mine.includes(r.id) : mine.includes(r.customer_id)));
      const found = visible.filter((r) => match(r, url.searchParams));
      if (req.method === 'GET') return send(200, found);
      if (req.method === 'PATCH') { found.forEach((r) => Object.assign(r, body)); return send(200, found); }
      const key = url.searchParams.get('on_conflict');
      if (!key || !table.some((r) => r[key] === body[key])) {
        const email = body.email;
        table.push({ id: crypto.randomUUID(), unsubscribe_token: crypto.randomUUID(), auth_user_id: table === db.customers && email ? 'u-' + email : undefined, subscribed_at: null, unsubscribed_at: null, ...body });
      }
      return send(201, []);
    }
    send(404, {});
  });
});

const call = async (path, { token, body, headers = {} } = {}) => {
  const r = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(token && { Cookie: `lb_at=${token}` }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, cookie: r.headers.getSetCookie(), data: await r.json().catch(() => ({})) };
};

before(async () => {
  await new Promise((r) => stub.listen(STUB, r));
  const fake = `http://localhost:${STUB}`;
  app = spawn('node_modules/.bin/astro', ['dev', '--port', String(APP)], {
    detached: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      ASTRO_DEV_BACKGROUND: '1', // keep it as our child process, so it can be stopped afterwards
      SUPABASE_URL: fake, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', SUPABASE_SECRET_KEY: 'sb_secret_test',
      RESEND_API_KEY: 're_test', RESEND_API_BASE: fake, RESEND_CONTACTS_API_KEY: 're_contacts_test', RESEND_WAITLIST_SEGMENT_ID: 'seg1', FROM_EMAIL: 'a@example.test',
      OWNER_EMAIL: '', SITE_URL: base, YOCO_WEBHOOK_SECRET: WEBHOOK_SECRET, YOCO_SECRET_KEY: '',
      KV_REST_API_URL: fake + '/redis', KV_REST_API_TOKEN: 'test', DB_KV_REST_API_URL: '', DB_KV_REST_API_TOKEN: '',
    },
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(base + '/api/status').then(() => true, () => false)) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  // Stop here if the app is not using the stand-ins: the tests must never touch real services.
  assert.ok(redisHits > 0, 'the app under test is not using the local stand-ins');
});
after(() => { try { process.kill(-app.pid); } catch (e) { console.error(e.message); } stub.close(); });

test('unauthenticated requests are rejected', async () => {
  for (const [path, opts] of [['/api/account'], ['/api/account', { body: { subscribed: false } }], ['/api/admin'], ['/api/admin', { body: { action: 'notify' } }], ['/api/admin-mfa'], ['/api/admin-mfa', { body: { action: 'enroll' } }]]) {
    assert.equal((await call(path, opts)).status, 401, path);
    assert.equal((await call(path, { ...opts, token: 'x.e30.forged' })).status, 401, path + ' forged');
  }
});

test('a customer cannot use the admin, and the admin needs the authenticator', async () => {
  const customer = userToken('cust@example.test', 'aal2');
  for (const path of ['/api/admin', '/api/admin-mfa']) assert.equal((await call(path, { token: customer })).status, 403, path);
  assert.equal((await call('/api/admin', { token: customer, body: { action: 'notify' } })).status, 403);
  const emailOnly = userToken('boss@example.test', 'aal1');
  const r = await call('/api/admin', { token: emailOnly });
  assert.deepEqual([r.status, r.data.error], [403, 'mfa_required']);
  assert.equal((await call('/api/admin', { token: userToken('boss@example.test', 'aal2') })).status, 200);
});

test('a role the user can edit themselves does not make them admin', async () => {
  const token = userToken('pretender@example.test', 'aal2');
  Object.assign(users.get(token), { user_metadata: { role: 'admin' } });
  assert.equal((await call('/api/admin', { token })).status, 403);
});

test('email alone cannot add a second authenticator', async () => {
  const t = userToken('boss@example.test', 'aal1', [{ id: 'f1', factor_type: 'totp', status: 'verified' }]);
  assert.equal((await call('/api/admin-mfa', { token: t, body: { action: 'enroll' } })).status, 403);
});

test('sign-in by code sets protected cookies; a wrong code does not', async () => {
  assert.equal((await call('/api/auth/code', { body: { email: 'New@Example.test' } })).status, 200);
  assert.match(mail.at(-1).html, /123456/);
  assert.equal((await call('/api/auth/code', { body: { email: 'new@example.test' } })).status, 429);
  const bad = await call('/api/auth/verify', { body: { email: 'new@example.test', code: '000000' } });
  assert.deepEqual([bad.status, bad.cookie.length], [401, 0]);
  const good = await call('/api/auth/verify', { body: { email: 'new@example.test', code: '123456' } });
  assert.equal(good.status, 200);
  assert.equal(good.cookie.length, 2);
  for (const c of good.cookie) assert.match(c, /HttpOnly; SameSite=Lax/i);
  assert.equal(db.customers.filter((c) => c.email === 'new@example.test').length, 1);
  assert.ok(contacts.some((c) => c[1] === '/contacts/new@example.test/segments/seg1'));
});

test("a customer sees only their own orders and cannot change another's alerts", async () => {
  db.customers.push({ id: 'a', email: 'a@example.test', auth_user_id: 'u-a@example.test', subscribed_at: 'y', unsubscribed_at: null }, { id: 'b', email: 'b@example.test', auth_user_id: 'u-b@example.test', subscribed_at: 'y', unsubscribed_at: null });
  db.orders.push({ ref: 'LB-0001', customer_id: 'a' }, { ref: 'LB-0002', customer_id: 'b' });
  const token = userToken('a@example.test');
  log.length = 0;
  const r = await call('/api/account', { token });
  assert.deepEqual(r.data.orders.map((o) => o.ref), ['LB-0001']);
  assert.ok(log.filter((l) => l.path.startsWith('/rest/')).every((l) => l.bearer === token && l.key === 'sb_publishable_test'), 'account reads must use the customer session');
  await call('/api/account', { token, body: { subscribed: false, id: 'b', email: 'b@example.test' } });
  assert.ok(db.customers.find((c) => c.id === 'a').unsubscribed_at);
  assert.equal(db.customers.find((c) => c.id === 'b').unsubscribed_at, null);
});

test('changes from another website are refused', async () => {
  const headers = { Origin: 'https://evil.example' };
  assert.equal((await call('/api/account', { token: userToken('a@example.test'), body: { subscribed: true }, headers })).status, 403);
  assert.equal((await call('/api/admin', { token: userToken('boss@example.test', 'aal2'), body: { action: 'setOpen', open: true }, headers })).status, 403);
});

test('waitlist, alert email and unsubscribe link', async () => {
  db.customers.length = 0;
  assert.equal((await call('/api/waitlist', { body: { email: 'w@example.test' } })).status, 200);
  assert.equal((await call('/api/waitlist', { body: { email: 'w@example.test' } })).status, 200);
  assert.equal(db.customers.length, 1);
  assert.deepEqual(contacts.find((c) => c[1] === '/contacts' && c[2].email === 'w@example.test')[2], { email: 'w@example.test', segments: [{ id: 'seg1' }] });
  db.customers.push({ id: 'out', email: 'out@example.test', subscribed_at: 'y', unsubscribed_at: 'y', unsubscribe_token: crypto.randomUUID() });
  mail.length = 0;
  const admin = userToken('boss@example.test', 'aal2');
  const sent = await call('/api/admin', { token: admin, body: { action: 'notify' } });
  assert.deepEqual([sent.status, sent.data.emailed, mail.map((m) => m.to).flat()], [200, 1, ['w@example.test']]);
  const token = mail[0].html.match(/unsubscribe\?token=([0-9a-f-]{36})/)[1];
  assert.equal((await call('/api/unsubscribe', { body: { token: 'nope' } })).status, 422);
  assert.equal((await call('/api/unsubscribe', { body: { token } })).status, 200);
  assert.ok(db.customers[0].unsubscribed_at);
  assert.deepEqual(contacts.at(-1), ['PATCH', '/contacts/w@example.test', { unsubscribed: true }]);
});

test('a paid order is saved once, against a guest record that keeps existing details', async () => {
  db.customers.length = 0; db.orders.length = 0;
  db.customers.push({ id: 'known', email: 'k@example.test', name: 'Real Name' });
  const order = { ref: 'LB-0007', token: 't', batchId: 1, createdAt: new Date().toISOString(), name: 'Someone Else', email: 'k@example.test', size: 4, qty: 1, donuts: 4, flavours: { Jam: 4 }, method: 'collection', address: null, total: 140 };
  kv.set('chk:c1', 'LB-0007');
  kv.set('hold:LB-0007', JSON.stringify({ order, picks: { Jam: 4 }, batchId: 1, amount: 14000 }));
  const body = JSON.stringify({ id: 'evt1', type: 'payment.succeeded', payload: { id: 'p1', amount: 14000, mode: 'test', metadata: { checkoutId: 'c1' } } });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto.createHmac('sha256', Buffer.from('test-secret')).update(`m1.${ts}.${body}`).digest('base64');
  const post = () => fetch(base + '/api/yoco-webhook', { method: 'POST', headers: { 'webhook-id': 'm1', 'webhook-timestamp': ts, 'webhook-signature': 'v1,' + sig }, body });
  assert.equal((await post()).status, 200);
  assert.equal((await post()).status, 200);
  assert.deepEqual(db.orders.map((o) => [o.ref, o.customer_id, o.total_cents]), [['LB-0007', 'known', 14000]]);
  assert.equal(db.customers[0].name, 'Real Name');
});
