// Lets a customer look up their own order with the ref and token they were given when they ordered.
import { send } from '../../lib/util.js';
import { orderStatus } from '../../lib/orders.js';

export const prerender = false;

export async function GET({ url }) {
  try {
    const o = await orderStatus(url.searchParams.get('ref'), url.searchParams.get('t'));
    return o ? send(200, o) : send(404, { error: 'not_found' });
  } catch {
    return send(503, { error: 'unavailable' });
  }
}

export const ALL = () => send(405, { error: 'method_not_allowed' });
