// Website order form and MCP create_order: one rulebook for both, and for the browser too.
import { z } from 'zod';
import { site, SUBURBS } from './site-data.js';
import { optionalText, requiredText, tidy, wholeNumber, fieldErrors } from './common.js';

const SIZE_MSG = 'Choose a box size.';
const flavourName = z.string().min(1).max(40);

export const orderSchema = z
  .object({
    size: wholeNumber(z.number({ error: SIZE_MSG }).int(SIZE_MSG).refine((n) => site.boxes.includes(n), SIZE_MSG)),
    qty: wholeNumber(z.number({ error: 'Choose how many boxes.' }).int('Choose how many boxes.').min(1, 'Choose how many boxes.').max(site.maxBoxesPerOrder, 'Choose how many boxes.')),
    name: requiredText(2, 80, 'Please enter your name.'),
    email: z.preprocess((v) => String(tidy(v) ?? '').toLowerCase(), z.string().max(254, 'Please enter a valid email address.').pipe(z.email('Please enter a valid email address.'))),
    method: z.enum(['delivery', 'collection'], { error: 'Choose delivery or collection.' }),
    street: optionalText(120),
    complex: optionalText(80),
    suburb: optionalText(80),
    instructions: optionalText(200),
    // { flavour: donuts }. Whether the flavours exist and are in stock is checked against the live batch.
    flavours: z.record(flavourName, z.number().int().min(0).max(5000)).default({}),
  })
  .superRefine((o, ctx) => {
    if (o.method === 'delivery') {
      if (o.street.length < 3) ctx.addIssue({ code: 'custom', path: ['street'], message: 'Please enter your street address.' });
      if (!SUBURBS.has(o.suburb.toLowerCase())) ctx.addIssue({ code: 'custom', path: ['suburb'], message: 'Please choose your suburb. We only deliver in Cape Town and its suburbs.' });
    }
    if (site.boxes.includes(o.size) && Number.isInteger(o.qty)) {
      const picked = Object.values(o.flavours).reduce((a, n) => a + n, 0);
      if (picked !== o.size * o.qty) ctx.addIssue({ code: 'custom', path: ['flavours'], message: `Choose exactly ${o.size * o.qty} donuts.` });
    }
  })
  .transform((o) => ({
    ...o,
    suburb: SUBURBS.get(o.suburb.toLowerCase()) ?? '',
    flavours: Object.fromEntries(Object.entries(o.flavours).filter(([, n]) => n > 0)),
  }));

// -> { data } or { errors: { field: message } }
export function parseOrder(input) {
  const r = orderSchema.safeParse(input);
  return r.success ? { data: r.data } : { errors: fieldErrors(r.error) };
}
