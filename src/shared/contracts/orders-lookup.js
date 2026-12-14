// Looking up an order: the ref and token handed out when the order was placed.
import { z } from 'zod';
import { tidy } from './common.js';

export const orderLookup = z.object({
  ref: z.preprocess((v) => String(tidy(v) ?? '').toUpperCase(), z.string().regex(/^LB-\d{4,}$/)),
  token: z.preprocess((v) => String(tidy(v) ?? ''), z.string().min(1).max(40)),
});

export const parseOrderLookup = (ref, token) => {
  const r = orderLookup.safeParse({ ref, token });
  return r.success ? r.data : null;
};
