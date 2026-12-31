import { z } from 'zod';
import { cmd, getBatch } from '../../lib/redis.js';
import { readBody, send } from '../../lib/util.js';
import { addWaitlistContact } from '../../lib/mail.js';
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
    const keys = [email && 'e:' + email, phone && 'p:' + phone].filter(Boolean);
    let fresh = 0;
    for (const k of keys) fresh += Number(await cmd('SADD', 'waitlist:keys', k));
    if (fresh > 0) {
      const { cfg } = await getBatch();
      await cmd('RPUSH', 'waitlist', { email, phone, createdAt: new Date().toISOString(), afterBatch: cfg ? cfg.id : 0 });
    }
    // The sign-up is already saved, so a Resend problem is logged and does not fail it.
    if (email) await addWaitlistContact(email).catch((e) => console.error('waitlist_contact_failed', e));
    return send(200, { ok: true });
  } catch (e) {
    console.error('waitlist_failed', e);
    return send(500, { error: 'server_error' });
  }
}

export const ALL = () => send(405, { error: 'method_not_allowed' });
