// Behaviour of the shared contracts, with real inputs and no mocks. Run with: pnpm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOrder } from '../src/shared/contracts/order.js';
import { parseWaitlist } from '../src/shared/contracts/waitlist.js';
import { parseAdminAction, batchParam } from '../src/shared/contracts/admin.js';
import { parseOrderLookup } from '../src/shared/contracts/orders-lookup.js';
import { rpcMessage, toolCall, checkDeliveryArgs } from '../src/shared/contracts/mcp.js';
import { webhookEvent, paymentPayload } from '../src/shared/contracts/yoco.js';
import { normPhone } from '../src/shared/contracts/common.js';
import { site, SUBURBS } from '../src/shared/contracts/site-data.js';

const good = { size: 6, qty: 1, name: 'Ann Lee', email: ' Ann@Example.COM ', method: 'collection', flavours: { Cream: 3, Jam: 3, Custard: 0 } };

test('order: a valid collection order is tidied', () => {
  const r = parseOrder(good);
  assert.deepEqual(r.data, { size: 6, qty: 1, name: 'Ann Lee', email: 'ann@example.com', method: 'collection', street: '', complex: '', suburb: '', instructions: '', flavours: { Cream: 3, Jam: 3 } });
});

test('order: numbers sent as digits are accepted, other strings are not', () => {
  assert.ok(parseOrder({ ...good, size: '6', qty: '1' }).data);
  assert.ok(parseOrder({ ...good, size: 'six' }).errors.size);
});

test('order: an empty body names every missing field', () => {
  assert.deepEqual(Object.keys(parseOrder({}).errors).sort(), ['email', 'method', 'name', 'qty', 'size']);
});

test('order: rejects a box size we do not sell, too many boxes, and non-objects', () => {
  assert.ok(parseOrder({ ...good, size: 5 }).errors.size);
  assert.ok(parseOrder({ ...good, qty: site.maxBoxesPerOrder + 1 }).errors.qty);
  assert.ok(parseOrder(null).errors);
  assert.ok(parseOrder('x').errors);
});

test('order: flavours must add up to exactly size x qty', () => {
  assert.equal(parseOrder({ ...good, flavours: { Cream: 5 } }).errors.flavours, 'Choose exactly 6 donuts.');
  assert.ok(parseOrder({ ...good, flavours: { Cream: -1, Jam: 7 } }).errors.flavours);
  assert.ok(parseOrder({ ...good, flavours: { Cream: 1.5, Jam: 4.5 } }).errors.flavours);
});

test('order: delivery needs a street and a suburb we deliver to, spelled our way', () => {
  const e = parseOrder({ ...good, method: 'delivery', suburb: 'Narnia' }).errors;
  assert.ok(e.street && e.suburb);
  const ok = parseOrder({ ...good, method: 'delivery', street: '1 Beach Rd', suburb: 'sea point' });
  assert.equal(ok.data.suburb, SUBURBS.get('sea point'));
});

test('order: control characters and over-long text are refused or cleaned', () => {
  assert.equal(parseOrder({ ...good, name: 'Ann\u0000\n  Lee' }).data.name, 'Ann Lee');
  assert.ok(parseOrder({ ...good, name: 'x'.repeat(81) }).errors.name);
  assert.ok(parseOrder({ ...good, email: 'not-an-email' }).errors.email);
});

test('waitlist: needs an email or a number, and normalises the number', () => {
  assert.ok(parseWaitlist({}).errors.email);
  assert.deepEqual(parseWaitlist({ phone: '082 123 4567' }).data, { email: '', phone: '+27821234567' });
  assert.deepEqual(parseWaitlist({ email: 'A@B.CO' }).data, { email: 'a@b.co', phone: '' });
  assert.ok(parseWaitlist({ email: 'nope' }).errors.email);
  assert.ok(parseWaitlist({ phone: '12' }).errors.phone);
  assert.ok(parseWaitlist([]).errors);
});

test('phone numbers: SA local, SA international and other + numbers', () => {
  assert.equal(normPhone('0821234567'), '+27821234567');
  assert.equal(normPhone('27821234567'), '+27821234567');
  assert.equal(normPhone('+44 20 7946 0958'), '+442079460958');
  assert.equal(normPhone('abc'), null);
});

test('admin: each action is checked, unknown ones are refused', () => {
  assert.equal(parseAdminAction({ action: 'nope' }).error, 'Unknown action.');
  assert.equal(parseAdminAction(null).error, 'Unknown action.');
  assert.deepEqual(parseAdminAction({ action: 'notify' }).data, { action: 'notify', subject: '', message: '' });
  assert.equal(parseAdminAction({ action: 'setOpen', open: 'yes' }).data, undefined);
  assert.equal(parseAdminAction({ action: 'setOpen', open: true }).data.open, true);
});

test('admin: opening a batch needs whole numbers 0-5000 and at least one donut', () => {
  assert.deepEqual(parseAdminAction({ action: 'open', label: ' Sat ', flavours: { Cream: '10', Jam: 5 } }).data, { action: 'open', label: 'Sat', flavours: { Cream: 10, Jam: 5 } });
  assert.ok(parseAdminAction({ action: 'open', flavours: { Cream: 0 } }).error);
  assert.ok(parseAdminAction({ action: 'open', flavours: { Cream: -1 } }).error);
  assert.ok(parseAdminAction({ action: 'open', flavours: { Cream: 5001 } }).error);
  assert.ok(parseAdminAction({ action: 'open', flavours: { Cream: null } }).error);
  assert.ok(parseAdminAction({ action: 'open', flavours: {} }).error);
  assert.ok(parseAdminAction({ action: 'open', flavours: { ' Cream': 1, 'Cream ': 1 } }).error, 'names that tidy to the same flavour are refused');
});

test('admin: stock and notify text limits', () => {
  assert.ok(parseAdminAction({ action: 'setStock', stock: { Cream: 1.5 } }).error);
  assert.ok(parseAdminAction({ action: 'notify', message: 'x'.repeat(601) }).error);
  assert.deepEqual(parseAdminAction({ action: 'notify' }).data, { action: 'notify', subject: '', message: '' });
});

test('admin: ?batch= falls back to 0 for anything odd', () => {
  assert.equal(batchParam.parse('3'), 3);
  for (const v of [null, undefined, 'abc', '-1', '1.5', '99999999999']) assert.equal(batchParam.parse(v), 0);
});

test('order lookup: ref is upper-cased and shaped LB-0000', () => {
  assert.deepEqual(parseOrderLookup('lb-0007', 'abc'), { ref: 'LB-0007', token: 'abc' });
  assert.equal(parseOrderLookup('7', 'abc'), null);
  assert.equal(parseOrderLookup('LB-0007', ''), null);
  assert.equal(parseOrderLookup(null, null), null);
  assert.equal(parseOrderLookup('LB-0007', 'x'.repeat(41)), null);
});

test('mcp: JSON-RPC envelope and tool calls', () => {
  assert.ok(rpcMessage.safeParse({ jsonrpc: '2.0', id: 1, method: 'ping' }).success);
  assert.ok(rpcMessage.safeParse({ jsonrpc: '2.0', method: 'notifications/initialized' }).success);
  for (const bad of [null, [], 'x', { jsonrpc: '1.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', id: {}, method: 'ping' }, { jsonrpc: '2.0', id: 1 }]) {
    assert.equal(rpcMessage.safeParse(bad).success, false);
  }
  assert.ok(toolCall.safeParse({ name: 'get_menu' }).success);
  assert.equal(toolCall.safeParse({ name: 'get_menu', arguments: 'x' }).success, false);
  assert.equal(checkDeliveryArgs.safeParse({}).success, false);
  assert.equal(checkDeliveryArgs.safeParse({ suburb: 'Sea Point' }).data.suburb, 'Sea Point');
});

test('yoco webhook: reads what we need, tolerates extras and odd metadata, rejects a missing amount', () => {
  assert.ok(webhookEvent.safeParse({ type: 'payment.succeeded', payload: { x: 1 } }).success);
  assert.equal(webhookEvent.safeParse({ payload: {} }).success, false);
  const ok = paymentPayload.safeParse({ id: 'p_1', amount: 200, mode: 'test', extra: true, metadata: { checkoutId: 'ch_1', ref: 'LB-0001', batchId: '3' } });
  assert.equal(ok.data.metadata.checkoutId, 'ch_1');
  assert.equal(paymentPayload.safeParse({ id: 'p_1', amount: 200, metadata: { checkoutId: 42 } }).data.metadata.checkoutId, undefined);
  assert.equal(paymentPayload.safeParse({ id: 'p_1' }).success, false);
  assert.equal(paymentPayload.safeParse({ id: 'p_1', amount: 1.5 }).success, false);
});

test('site data: prices are positive numbers or not set yet', () => {
  for (const n of site.boxes) assert.ok(site.prices[n] === null || site.prices[n] > 0);
});
