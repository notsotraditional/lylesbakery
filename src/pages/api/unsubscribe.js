// The link at the bottom of every alert email. No sign-in: the token in the link is the permission.
import { readBody, send } from '../../lib/util.js';
import { unsubscribeRequest } from '../../shared/contracts/auth.js';
import { unsubscribeByToken } from '../../lib/customers.js';

export const prerender = false;

export async function POST({ request }) {
  const v = unsubscribeRequest.safeParse(await readBody(request));
  if (!v.success) return send(422, { error: 'This unsubscribe link is incomplete.' });
  try {
    await unsubscribeByToken(v.data.token);
    return send(200, { ok: true });
  } catch (e) {
    console.error('unsubscribe_failed', e.message);
    return send(503, { error: 'Please try again shortly.' });
  }
}

export const ALL = () => send(405, { error: 'method_not_allowed' });
