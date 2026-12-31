import { send, sameOrigin } from '../../../lib/util.js';
import { signOut } from '../../../lib/auth.js';

export const prerender = false;

export async function POST(context) {
  if (!sameOrigin(context.request)) return send(403, { error: 'forbidden' });
  try {
    await signOut(context);
    return send(200, { ok: true });
  } catch (e) {
    console.error('signout_failed', e.message);
    return send(503, { error: 'unavailable' });
  }
}

export const ALL = () => send(405, { error: 'method_not_allowed' });
