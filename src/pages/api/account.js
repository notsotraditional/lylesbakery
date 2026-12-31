// "My orders": the signed-in customer's own orders and alert preference.
import { readBody, send, sameOrigin } from '../../lib/util.js';
import { preferences } from '../../shared/contracts/auth.js';
import { currentSession } from '../../lib/auth.js';
import { myAccount, setSubscription } from '../../lib/customers.js';

export const prerender = false;

export async function ALL(context) {
  const { request } = context;
  if (!['GET', 'POST'].includes(request.method)) return send(405, { error: 'method_not_allowed' });
  if (request.method === 'POST' && !sameOrigin(request)) return send(403, { error: 'forbidden' });
  try {
    const session = await currentSession(context);
    if (!session) return send(401, { error: 'signed_out' });
    if (request.method === 'POST') {
      const v = preferences.safeParse(await readBody(request));
      if (!v.success) return send(422, { error: 'invalid' });
      await setSubscription(session, v.data.subscribed);
    }
    return send(200, await myAccount(session));
  } catch (e) {
    console.error('account_failed', e.message);
    return send(503, { error: 'unavailable' });
  }
}
