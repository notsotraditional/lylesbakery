// Small pieces shared by every contract. No data lives here, only rules.
import { z } from 'zod';

// Strip control characters, squash whitespace, trim. Non-strings pass through so the schema can reject them.
export const tidy = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : v);

// South African numbers (082 123 4567, +27 82 123 4567) or any international +number -> +E.164, else null.
export function normPhone(raw) {
  const d = String(tidy(raw) ?? '').replace(/[\s\-().]/g, '');
  if (/^0\d{9}$/.test(d)) return '+27' + d.slice(1);
  if (/^27\d{9}$/.test(d)) return '+' + d;
  if (/^\+\d{8,15}$/.test(d)) return d;
  return null;
}

// Free text: tidied, at most `max` characters, empty allowed.
export const optionalText = (max) =>
  z.preprocess((v) => tidy(v) ?? '', z.string().max(max, `That's too long (max ${max} characters).`)).default('');

// Free text that must be there.
export const requiredText = (min, max, missing) =>
  z.preprocess((v) => tidy(v) ?? '', z.string().min(min, missing).max(max, `That's too long (max ${max} characters).`));

// A whole number, also accepted when it arrives as digits in a string.
export const wholeNumber = (inner) => z.preprocess((v) => (typeof v === 'string' && /^\d{1,9}$/.test(v.trim()) ? Number(v) : v), inner);

// Zod error -> { field: first message }. Used for the `errors` object the forms show next to each field.
export function fieldErrors(error) {
  const out = {};
  for (const i of error.issues) out[String(i.path[0] ?? 'form')] ??= i.message;
  return out;
}
