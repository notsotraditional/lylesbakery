// Starts an order from the website form. The work happens in lib/orders.js (shared with the MCP endpoint),
// which validates the input with shared/contracts/order.js.
// The order itself is only saved once Yoco confirms payment (see yoco-webhook.js).
import { z } from 'zod';
import { readBody, send } from '../../lib/util.js';
import { placeOrder } from '../../lib/orders.js';

export const prerender = false;

// Honeypot: real people never fill this hidden field.
const honeypot = z.object({ company: z.string().trim().min(1) });

export async function POST({ request }) {
  const b = await readBody(request);
  if (honeypot.safeParse(b).success) return send(200, { ok: true, ref: 'LB-0000' });

  const origin = `${request.headers.get('x-forwarded-proto') || 'https'}://${request.headers.get('host')}`;
  const { status, body } = await placeOrder(b, origin);
  return send(status, body);
}

export const ALL = () => send(405, { error: 'method_not_allowed' });
