// Sign-in by emailed code, the admin's authenticator step, and account changes.
import { z } from 'zod';
import { tidy } from './common.js';

const EMAIL_MSG = 'Please enter a valid email address.';
const email = z.preprocess((v) => String(tidy(v) ?? '').toLowerCase(), z.string().max(254, EMAIL_MSG).pipe(z.email(EMAIL_MSG)));
const digits = (min, max) => z.preprocess((v) => String(v ?? '').replace(/\s/g, ''), z.string().regex(new RegExp(`^\\d{${min},${max}}$`)));

export const codeRequest = z.object({ email });
export const codeVerify = z.object({ email, code: digits(6, 10) });
export const mfaAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('enroll') }),
  z.object({ action: z.literal('verify'), factorId: z.uuid(), code: digits(6, 6) }),
]);
export const preferences = z.object({ subscribed: z.boolean() });
export const unsubscribeRequest = z.object({ token: z.uuid() });
