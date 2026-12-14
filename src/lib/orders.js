// Shared order logic, used by the website form (api/order.js) and the MCP endpoint (api/mcp.js).
// placeOrder() validates the input with the shared contract (shared/contracts/order.js), holds the donuts and creates a Yoco payment page. The order itself only
// becomes real when Yoco's signed webhook arrives (api/yoco-webhook.js).
import crypto from 'node:crypto';
import { cmd, reserve, release, getBatch, parse } from './redis.js';
import { site } from './util.js';
import { parseOrder } from '../shared/contracts/order.js';
import { parseOrderLookup } from '../shared/contracts/orders-lookup.js';
import { createCheckout } from './yoco.js';
import { sweep, HOLD_MINUTES } from './holds.js';
import { env } from './env.js';

const R = (status, body) => ({ status, body });

// b: { size, qty, name, email, method, street, complex, suburb, instructions, flavours: { name: count } }
// origin: the site's public address, used for Yoco's return links.
// Returns { status, body } where body is exactly what the website form expects.
export async function placeOrder(input, origin) {
  const v = parseOrder(input);
  if (v.errors) return R(422, { error: 'invalid', errors: v.errors });
  const { size, qty, name, email, method, flavours: picks, street, complex, suburb, instructions } = v.data;
  const address = method === 'delivery' ? { street, complex, suburb, city: 'Cape Town', instructions } : null;

  try {
    // Payments need a price and a Yoco key; say so plainly instead of taking an order we cannot charge for.
    const price = site.prices && site.prices[size];
    if (!env('YOCO_SECRET_KEY') || typeof price !== 'number' || !(price > 0)) return R(503, { error: 'not_configured' });

    await sweep();
    const { cfg, stock } = await getBatch();
    if (!cfg || !cfg.open) return R(409, { error: 'sold_out' });

    // The schema already checked the flavours add up to the donuts ordered; here we check they are in this batch.
    const donuts = size * qty;
    if (Object.keys(picks).some((f) => !Object.hasOwn(stock, f))) return R(422, { error: 'invalid', errors: { flavours: 'Some of those flavours are not in this batch.' } });

    // Hold the donuts while the customer pays. All or nothing, atomically.
    if ((await reserve(picks)) < 0) {
      const now = await getBatch();
      return R(409, { error: now.remaining < Math.min(...site.boxes) ? 'sold_out' : 'not_enough', remaining: now.remaining });
    }

    try {
      const ref = 'LB-' + String(await cmd('INCR', 'order:counter')).padStart(4, '0');
      const token = crypto.randomBytes(12).toString('hex'); // lets the customer (or their agent) look the order up later
      const total = price * qty;
      const amount = Math.round(total * 100); // cents
      const base = (env('SITE_URL') || origin).replace(/\/+$/, '');
      const mix = Object.entries(picks).map(([f, c]) => `${c} ${f}`).join(', ');

      const checkout = await createCheckout({
        amount,
        successUrl: `${base}/order?ref=${ref}&t=${token}&paid=1`,
        cancelUrl: `${base}/order?ref=${ref}&t=${token}&cancelled=1`,
        failureUrl: `${base}/order?ref=${ref}&t=${token}&failed=1`,
        metadata: { ref, batchId: String(cfg.id) },
        externalId: ref,
        idempotencyKey: ref,
        lineItems: [{ displayName: `${size}-box (${donuts} donuts)`, description: mix, quantity: qty, pricingDetails: { price: price * 100 } }],
      });

      const expiresAt = Date.now() + HOLD_MINUTES * 60000;
      const order = { ref, token, batchId: cfg.id, batchLabel: cfg.label, createdAt: new Date().toISOString(), name, email, size, qty, donuts, flavours: picks, method, address, total };
      await Promise.all([
        cmd('SET', 'hold:' + ref, { order, picks, batchId: cfg.id, amount, checkoutId: checkout.id, expiresAt }, 'EX', 2592000),
        cmd('SET', 'chk:' + checkout.id, ref, 'EX', 2592000),
        cmd('ZADD', 'holds', expiresAt, ref),
      ]);

      return R(200, { ok: true, ref, token, redirectUrl: checkout.redirectUrl, donuts, total, holdMinutes: HOLD_MINUTES, expiresAt });
    } catch (e) {
      await release(picks).catch(() => {}); // give the donuts back
      throw e;
    }
  } catch (e) {
    console.error('order_failed', e);
    if (e.message === 'yoco_not_configured') return R(503, { error: 'not_configured' });
    if (String(e.message).startsWith('yoco_')) return R(502, { error: 'payment_unavailable' });
    return R(500, { error: 'server_error' });
  }
}

// What a customer may see about their own order. Needs the ref and the token handed out by placeOrder().
// Never returns the email or street address.
export async function orderStatus(ref, token) {
  const q = parseOrderLookup(ref, token);
  if (!q) return null;
  ref = q.ref; token = q.token;

  const paid = parse(await cmd('GET', 'order:' + ref));
  const hold = paid ? null : parse(await cmd('GET', 'hold:' + ref));
  const o = paid || (hold && hold.order);
  if (!o || !o.token) return null;
  const a = Buffer.from(String(o.token)), b = Buffer.from(token);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  const summary = {
    ref: o.ref, donuts: o.donuts, boxes: `${o.qty} x ${o.size}-box`, flavours: o.flavours, total: o.total,
    method: o.method, suburb: o.address ? o.address.suburb : null, createdAt: o.createdAt,
  };
  if (paid) {
    if (paid.fulfilment === 'delivered') return { ...summary, status: 'delivered', message: 'Delivered. Enjoy!' };
    if (paid.status === 'paid') return { ...summary, status: 'paid', paidAt: paid.paidAt, message: 'Payment received. Lyle\'s is preparing your order.' };
    return { ...summary, status: 'needs_attention', message: 'Payment received but Lyle\'s needs to check this order. They will contact you.' };
  }
  const left = Math.round((hold.expiresAt - Date.now()) / 60000);
  if (left > 0) return { ...summary, status: 'awaiting_payment', minutesLeft: left, message: `Donuts are held for ${left} more minutes while waiting for payment.` };
  return { ...summary, status: 'expired', message: 'The payment window passed and the donuts were released. Place a new order.' };
}
