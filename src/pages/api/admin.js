import crypto from 'node:crypto';
import { cmd, getBatch, setStock, parse } from '../../lib/redis.js';
import { readBody, send, esc } from '../../lib/util.js';
import { parseAdminAction, batchParam } from '../../shared/contracts/admin.js';
import { sendMany, wrap } from '../../lib/mail.js';
import { sweep } from '../../lib/holds.js';
import { env } from '../../lib/env.js';

export const prerender = false;

function authed(request) {
  const t = env('ADMIN_TOKEN');
  if (!t) return null;
  const a = Buffer.from((request.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''));
  const b = Buffer.from(t);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function snapshot(batchValue) {
  await sweep();
  const { cfg, stock, remaining } = await getBatch();
  const id = batchParam.parse(batchValue) || (cfg ? cfg.id : 0);
  const [orders, waitlist, held] = await Promise.all([
    id ? cmd('LRANGE', `orders:${id}`, 0, -1) : [],
    cmd('LRANGE', 'waitlist', 0, -1),
    cmd('ZCARD', 'holds'),
  ]);
  return { batch: cfg, stock, remaining, pending: Number(held) || 0, viewing: id, orders: (orders || []).map(parse).filter(Boolean), waitlist: (waitlist || []).map(parse).filter(Boolean) };
}

export async function ALL({ request }) {
  const ok = authed(request);
  if (ok === null) return send(503, { error: 'ADMIN_TOKEN is not set on the server.' });
  if (!ok) return send(401, { error: 'Wrong password.' });

  try {
    if (request.method === 'GET') return send(200, await snapshot(new URL(request.url).searchParams.get('batch')));
    if (request.method !== 'POST') return send(405, { error: 'method_not_allowed' });

    const v = parseAdminAction(await readBody(request));
    if (v.error) return send(422, { error: v.error });
    const act = v.data;
    const { cfg } = await getBatch();

    if (act.action === 'open') {
      const capacity = Object.values(act.flavours).reduce((a, n) => a + n, 0);
      const id = Number(await cmd('INCR', 'batch:id'));
      await cmd('SET', 'batch:config', { id, label: act.label || 'Next batch', capacity, flavours: act.flavours, open: true, openedAt: new Date().toISOString() });
      await setStock(act.flavours);
    } else if (act.action === 'setOpen') {
      if (!cfg) return send(422, { error: 'Open a batch first.' });
      await cmd('SET', 'batch:config', { ...cfg, open: act.open });
    } else if (act.action === 'setStock') {
      if (!cfg || !cfg.flavours) return send(422, { error: 'Open a batch first.' });
      if (Object.keys(act.stock).some((f) => !Object.hasOwn(cfg.flavours, f))) return send(422, { error: 'Donuts left must be a whole number (0-5000) for each flavour in this batch.' });
      await cmd('HSET', 'batch:stock', ...Object.entries(act.stock).flat());
    } else if (act.action === 'notify') {
      const { waitlist } = await snapshot();
      const emails = [...new Set(waitlist.map((w) => w.email).filter(Boolean))];
      if (!env('RESEND_API_KEY')) return send(422, { error: 'RESEND_API_KEY is not set, so no emails can be sent.' });
      const subject = act.subject || "Lyle's next batch is open!";
      const msg = act.message || 'The next batch is now open for orders. Boxes go fast, so grab yours before they sell out.';
      const html = wrap(`<p style="font-size:16px;line-height:1.6">${esc(msg)}</p>`);
      for (let i = 0; i < emails.length; i += 100) await sendMany(emails.slice(i, i + 100).map((to) => ({ to, subject, html })));
      return send(200, { ok: true, emailed: emails.length, ...(await snapshot()) });
    } else if (act.action === 'clearWaitlist') {
      await cmd('DEL', 'waitlist');
      await cmd('DEL', 'waitlist:keys');
    }
    return send(200, { ok: true, ...(await snapshot()) });
  } catch (e) {
    console.error('admin_failed', e);
    return send(500, { error: e.message === 'storage_not_configured' ? 'Storage is not connected yet (see README).' : 'Server error.' });
  }
}
