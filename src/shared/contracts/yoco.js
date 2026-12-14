// What we read from a signed Yoco webhook. Deliberately lenient: Yoco may add fields, and a payment that
// matches nothing here must never be dropped silently, so only the fields we actually use are checked.
import { z } from 'zod';

export const webhookEvent = z.object({
  id: z.string().optional(),
  type: z.string(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

export const paymentPayload = z.object({
  id: z.string().min(1).optional(),
  amount: z.number().int().nonnegative(),
  mode: z.string().optional(),
  // Lenient on purpose: anything odd in metadata just means "not there", and we fall back to the other lookup.
  metadata: z.looseObject({ checkoutId: z.string().optional().catch(undefined), ref: z.string().optional().catch(undefined) }).optional().catch(undefined),
});
