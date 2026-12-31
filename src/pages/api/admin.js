import { cmd, getBatch, setStock, parse } from '../../lib/redis.js';
import { readBody, send, esc, sameOrigin } from '../../lib/util.js';
import { currentSession, isAdmin } from '../../lib/auth.js';
import { listCustomers, listSubscribers } from '../../lib/customers.js';
import { parseAdminAction, batchParam } from '../../shared/contracts/admin.js';
import { sendMany, wrap } from '../../lib/mail.js';
import { sweep } from '../../lib/holds.js';
import { env } from '../../lib/env.js';

export const prerender = false;

async function snapshot(batchValue) {
  await sweep();
  const { cfg, stock, remaining } = await getBatch();
  const id = batchParam.parse(batchValue) || (cfg ? cfg.id : 0);
  const [orders, customers, held] = await Promise.all([
    id ? cmd('LRANGE', `orders:${id}`, 0, -1) : [],
    listCustomers(),
    cmd('ZCARD', 'holds'),
  ]);
  return { batch: cfg, stock, remaining, pending: Number(held) || 0, viewing: id, orders: (orders || []).map(parse).filter(Boolean), customers };
}

export async function ALL(context) {
  const { request } = context;
  if (!['GET', 'POST'].includes(request.method)) return send(405, { error: 'method_not_allowed' });
  if (request.method === 'POST' && !sameOrigin(request)) return send(403, { error: 'forbidden' });

  try {
    const session = await currentSession(context);
    if (!session) return send(401, { error: 'signed_out' });
    if (!isAdmin(session.user)) return send(403, { error: 'This account is not an admin.' });
    if (session.aal !== 'aal2') return send(403, { error: 'mfa_required' });
    if (request.method === 'GET') return send(200, await snapshot(new URL(request.url).searchParams.get('batch')));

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
      if (!env('RESEND_API_KEY')) return send(422, { error: 'RESEND_API_KEY is not set, so no emails can be sent.' });
      const subscribers = await listSubscribers();
      const subject = act.subject || "Lyle's next batch is open!";
      const msg = act.message || 'The next batch is now open for orders. Boxes go fast, so grab yours before they sell out.';
      const base = (env('SITE_URL') || new URL(request.url).origin).replace(/\/+$/, '');
      const email = (s) => ({ to: s.email, subject, html: wrap(`<p style="font-size:16px;line-height:1.6">${esc(msg)}</p><p style="font-size:13px"><a href="${esc(base)}/unsubscribe?token=${esc(s.unsubscribe_token)}">Unsubscribe from these alerts</a></p>`) });
      for (let i = 0; i < subscribers.length; i += 100) await sendMany(subscribers.slice(i, i + 100).map(email));
      return send(200, { ok: true, emailed: subscribers.length, ...(await snapshot()) });
    }
    return send(200, { ok: true, ...(await snapshot()) });
  } catch (e) {
    console.error('admin_failed', e);
    return send(500, { error: e.message === 'storage_not_configured' ? 'Storage is not connected yet (see README).' : 'Server error.' });
  }
}
