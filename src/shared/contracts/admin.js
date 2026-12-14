// Everything /admin can be asked to do. The page is password-protected, but it still gets validated.
import { z } from 'zod';
import { tidy, fieldErrors, wholeNumber } from './common.js';

const flavourName = z.preprocess((v) => tidy(v), z.string().min(1).max(40));
const donuts = wholeNumber(z.number().int().min(0).max(5000));

// { flavour: whole number 0-5000 }, 1 to 20 flavours. Names are tidied before they are compared.
const stockGrid = (message) =>
  z.record(z.string(), z.unknown(), { error: message }).transform((raw, ctx) => {
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      const name = flavourName.safeParse(k), n = donuts.safeParse(v);
      if (!name.success || !n.success || Object.hasOwn(out, name.data)) { ctx.addIssue({ code: 'custom', message }); return z.NEVER; }
      out[name.data] = n.data;
    }
    const count = Object.keys(out).length;
    if (count < 1 || count > 20) ctx.addIssue({ code: 'custom', message });
    return out;
  });

const OPEN_MSG = 'Enter a whole number of donuts for each flavour (0-5000), with at least one donut in total.';
const STOCK_MSG = 'Donuts left must be a whole number (0-5000) for each flavour in this batch.';
const text = (max) => z.preprocess((v) => tidy(v) ?? '', z.string().max(max, `That's too long (max ${max} characters).`)).default('');

export const adminAction = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('open'),
    label: text(60),
    flavours: stockGrid(OPEN_MSG).refine((f) => Object.values(f).reduce((a, n) => a + n, 0) >= 1, OPEN_MSG),
  }),
  z.object({ action: z.literal('setOpen'), open: z.boolean({ error: 'Say whether orders should be open or closed.' }) }),
  z.object({ action: z.literal('setStock'), stock: stockGrid(STOCK_MSG) }),
  z.object({ action: z.literal('notify'), subject: text(120), message: text(600) }),
  z.object({ action: z.literal('clearWaitlist') }),
], { error: 'Unknown action.' });

// ?batch=3 on the dashboard. Anything else means "the current batch".
export const batchParam = z.coerce.number().int().min(0).max(1_000_000).catch(0);

// -> { data } or { error: 'one readable sentence' }
export function parseAdminAction(input) {
  const r = adminAction.safeParse(input);
  return r.success ? { data: r.data } : { error: Object.values(fieldErrors(r.error))[0] ?? 'Invalid request.' };
}
