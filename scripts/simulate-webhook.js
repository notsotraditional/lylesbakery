// Local testing only: sends a correctly signed `payment.succeeded` event for an order that is waiting
// in Redis (a "hold"), exactly as Yoco's webhook would, so you can see the order saved on localhost.
//   YOCO_WEBHOOK_SECRET=whsec_... node --env-file=.env.local scripts/simulate-webhook.js LB-0001 [http://localhost:4321]
// The dev server must be started with the SAME YOCO_WEBHOOK_SECRET. Use a throwaway value, never a real one.
import crypto from 'node:crypto';

const ref = process.argv[2];
const base = (process.argv[3] || 'http://localhost:4321').replace(/\/+$/, '');
const secret = process.env.YOCO_WEBHOOK_SECRET;
const url = process.env.KV_REST_API_URL || process.env.DB_KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.KV_REST_API_TOKEN || process.env.DB_KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
if (!ref || !secret || !url || !token) {
  console.error('Usage: set YOCO_WEBHOOK_SECRET, then: node --env-file=.env.local scripts/simulate-webhook.js LB-0001');
  process.exit(1);
}
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(base)) {
  console.error('Refusing to send a fake payment to a non-local address:', base);
  process.exit(1);
}

const redis = async (...a) => (await (await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(a) })).json()).result;

const hold = JSON.parse((await redis('GET', 'hold:' + ref)) || 'null');
if (!hold) { console.error(`No hold found for ${ref}. Place a test order first.`); process.exit(1); }

const now = new Date().toISOString();
const body = JSON.stringify({
  id: 'evt_sim_' + crypto.randomBytes(6).toString('hex'),
  createdDate: now,
  type: 'payment.succeeded',
  payload: {
    id: 'p_sim_' + crypto.randomBytes(6).toString('hex'),
    createdDate: now,
    amount: hold.amount,
    currency: 'ZAR',
    mode: 'test',
    status: 'succeeded',
    type: 'payment',
    metadata: { checkoutId: hold.checkoutId },
  },
});

const id = 'msg_sim_' + crypto.randomBytes(6).toString('hex');
const ts = String(Math.floor(Date.now() / 1000));
const sig = crypto.createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64'))
  .update(`${id}.${ts}.${body}`).digest('base64');

const r = await fetch(base + '/api/yoco-webhook', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': 'v1,' + sig },
  body,
});
console.log(r.status, await r.text());
