import { z } from 'zod';
import { readBody, send } from '../../lib/util.js';
import { signUpForAlerts } from '../../lib/customers.js';
import { allow, clientIp } from '../../lib/ratelimit.js';
import { parseWaitlist } from '../../shared/contracts/waitlist.js';

export const prerender = false;

// Honeypot: real people never fill this hidden field.
const honeypot = z.object({ company: z.string().trim().min(1) });

export async function POST({ request }) {
  const b = await readBody(request);
  if (honeypot.safeParse(b).success) return send(200, { ok: true });

  const v = parseWaitlist(b);
  if (v.errors) return send(422, { error: 'invalid', errors: v.errors });
  const { email, phone } = v.data;

  try {
    if (!(await allow('waitlist:' + clientIp(request), 10, 3600))) return send(429, { error: 'too_many' });
    await signUpForAlerts({ email, phone });
    return send(200, { ok: true });
  } catch (e) {
    console.error('waitlist_failed', e.message);
    return send(500, { error: 'server_error' });
  }
}

export const ALL = () => send(405, { error: 'method_not_allowed' });
