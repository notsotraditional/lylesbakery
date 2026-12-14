// "Alert me" sign-up on the sold-out view. At least one of email or WhatsApp number.
import { z } from 'zod';
import { tidy, normPhone, fieldErrors } from './common.js';

const email = z.preprocess(
  (v) => String(tidy(v) ?? '').toLowerCase(),
  z.union([z.literal(''), z.string().max(254, 'That email address does not look right.').pipe(z.email('That email address does not look right.'))]),
);

const phone = z.preprocess((v) => String(tidy(v) ?? ''), z.string().max(30, 'Please enter a valid WhatsApp number, e.g. 082 123 4567.')).transform((v, ctx) => {
  if (!v) return '';
  const p = normPhone(v);
  if (!p) ctx.addIssue({ code: 'custom', message: 'Please enter a valid WhatsApp number, e.g. 082 123 4567.' });
  return p ?? '';
});

export const waitlistSchema = z
  .object({ email, phone })
  .superRefine((o, ctx) => {
    if (!o.email && !o.phone) ctx.addIssue({ code: 'custom', path: ['email'], message: 'Please add your email, your WhatsApp number, or both.' });
  });

// -> { data: { email, phone } } or { errors: { field: message } }
export function parseWaitlist(input) {
  const r = waitlistSchema.safeParse(input);
  return r.success ? { data: r.data } : { errors: fieldErrors(r.error) };
}
