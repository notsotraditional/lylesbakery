// Email through Resend (https://resend.com). If RESEND_API_KEY is not set, emails are skipped.
import { env } from './env.js';

const FROM = () => env('FROM_EMAIL') || "Lyle's Bakery <onboarding@resend.dev>";

async function resend(path, payload) {
  const key = env('RESEND_API_KEY');
  if (!key) return { skipped: true };
  const r = await fetch((env('RESEND_API_BASE') || 'https://api.resend.com') + path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!r.ok) throw new Error(`resend_${r.status}`);
  return r.json().catch(() => ({}));
}

// Resend contacts. These need a "Full access" key: a sending-only key is refused.
async function contacts(method, path, payload) {
  const key = env('RESEND_CONTACTS_API_KEY');
  if (!key || !env('RESEND_WAITLIST_SEGMENT_ID')) return { skipped: true };
  const r = await fetch((env('RESEND_API_BASE') || 'https://api.resend.com') + path, {
    method,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: payload && JSON.stringify(payload),
    signal: AbortSignal.timeout(5000), // the customer is waiting on this
  });
  if (!r.ok) throw new Error(`resend_${r.status}`);
  return { ok: true };
}

// `unsubscribed` is left out on purpose, so adding someone again never overrides an opt-out.
export async function addContact(email) {
  const segment = env('RESEND_WAITLIST_SEGMENT_ID');
  try {
    await contacts('POST', '/contacts', { email, segments: [{ id: segment }] });
  } catch (e) {
    console.warn('contact_create_failed', e.message); // may already exist: the next call settles it
  }
  return contacts('POST', `/contacts/${encodeURIComponent(email)}/segments/${encodeURIComponent(segment)}`);
}

export const setContactSubscribed = (email, subscribed) => contacts('PATCH', `/contacts/${encodeURIComponent(email)}`, { unsubscribed: !subscribed });

// Starts the "Subscriber thank-you" automation in Resend, which sends the email.
export const sendSubscribedEvent = (email) => contacts('POST', '/events/send', { event: 'subscriber.created', email });

export const sendMail = ({ to, subject, html }) => resend('/emails', { from: FROM(), to: [].concat(to), subject, html });

export const wrap = (inner) => `<div style="background:#F2EEE3;padding:28px 16px;font-family:Arial,Helvetica,sans-serif;color:#A82A1E">
<div style="max-width:520px;margin:0 auto;background:#FBF8F1;border:3px solid #D93A2B;border-radius:18px;padding:28px">
<div style="font-size:34px;font-style:italic;font-weight:bold;color:#D93A2B;letter-spacing:.5px">Lyle's Bakery</div>
<div style="font-size:12px;letter-spacing:4px;margin:2px 0 20px">EST. 2026 &middot; CAPE TOWN</div>${inner}</div></div>`;
