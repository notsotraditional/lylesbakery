// Checks an emailed code and starts a session.
import { readBody, send, sameOrigin } from '../../../lib/util.js';
import { codeVerify } from '../../../shared/contracts/auth.js';
import { verifyCode, saveSession, isAdmin } from '../../../lib/auth.js';
import { allow } from '../../../lib/ratelimit.js';
import { accountCreated } from '../../../lib/customers.js';

export const prerender = false;

const WRONG = 'That code is wrong or has expired.';

export async function POST(context) {
  if (!sameOrigin(context.request)) return send(403, { error: 'forbidden' });
  const v = codeVerify.safeParse(await readBody(context.request));
  if (!v.success) return send(422, { error: WRONG });
  const { email, code } = v.data;
  try {
    if (!(await allow('verify:' + email, 6, 600))) return send(429, { error: 'Too many tries. Wait ten minutes, then ask for a new code.' });
    const session = await verifyCode(email, code);
    saveSession(context, session);
    const admin = isAdmin(session.user);
    // They are signed in either way, so a problem saving the profile does not fail the sign-in.
    if (!admin) await accountCreated(email).catch((e) => console.error('account_profile_failed', e.message));
    return send(200, { ok: true, admin });
  } catch (e) {
    if (e.status >= 400 && e.status < 500) return send(401, { error: WRONG });
    console.error('code_verify_failed', e.message);
    return send(503, { error: 'Sign-in is unavailable right now. Please try again shortly.' });
  }
}

export const ALL = () => send(405, { error: 'method_not_allowed' });
