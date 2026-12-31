// The admin's second step: set up an authenticator once, then enter its code at each sign-in.
import { readBody, send, sameOrigin } from '../../lib/util.js';
import { mfaAction } from '../../shared/contracts/auth.js';
import { currentSession, isAdmin, verifiedFactor, enrolFactor, verifyFactor, saveSession } from '../../lib/auth.js';
import { allow } from '../../lib/ratelimit.js';

export const prerender = false;

export async function ALL(context) {
  const { request } = context;
  if (!['GET', 'POST'].includes(request.method)) return send(405, { error: 'method_not_allowed' });
  if (request.method === 'POST' && !sameOrigin(request)) return send(403, { error: 'forbidden' });
  try {
    const session = await currentSession(context);
    if (!session) return send(401, { error: 'signed_out' });
    if (!isAdmin(session.user)) return send(403, { error: 'This account is not an admin.' });
    const factor = verifiedFactor(session.user);
    if (request.method === 'GET') return send(200, { factorId: factor ? factor.id : null });

    const v = mfaAction.safeParse(await readBody(request));
    if (!v.success) return send(422, { error: 'Enter the 6-digit code from your authenticator.' });
    if (v.data.action === 'enroll') {
      // Once one exists, access to the inbox alone must not be able to add another.
      if (factor) return send(403, { error: 'An authenticator is already set up.' });
      return send(200, await enrolFactor(session));
    }
    if (!(await allow('mfa:' + session.user.id, 6, 600))) return send(429, { error: 'Too many tries. Wait ten minutes.' });
    saveSession(context, await verifyFactor(session, v.data.factorId, v.data.code));
    return send(200, { ok: true });
  } catch (e) {
    if (e.status >= 400 && e.status < 500) return send(401, { error: 'That code did not work. Try the next one.' });
    console.error('mfa_failed', e.message);
    return send(503, { error: 'unavailable' });
  }
}
