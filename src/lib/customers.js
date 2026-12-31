// The customers and orders tables. Server-side writes use the secret key; a customer's own reads use
// their session, so row security applies, and are filtered by their user id as well.
import { supabase } from './supabase.js';

const eq = (v) => 'eq.' + encodeURIComponent(v);
const now = () => new Date().toISOString();
const admin = (path, opts) => supabase('/rest/v1/' + path, { ...opts, admin: true });

const findByEmail = async (email) => (await admin(`customers?email=${eq(email)}&select=*`))[0];
const findByPhone = async (phone) => (await admin(`customers?email=is.null&phone=${eq(phone)}&select=*`))[0];
const update = (id, changes) => admin(`customers?id=${eq(id)}`, { method: 'PATCH', body: changes });

// The existing record for this email, or a new guest one. Never changes an existing record's details.
export async function ensureCustomer({ email, name = null, phone = null, subscribed_at = null }) {
  await admin('customers?on_conflict=email', { method: 'POST', prefer: 'resolution=ignore-duplicates', body: { email, name, phone, subscribed_at } });
  return findByEmail(email);
}

export async function signUpForAlerts({ email, phone }) {
  const existing = email ? await findByEmail(email) : await findByPhone(phone);
  if (!existing) {
    if (email) return ensureCustomer({ email, phone: phone || null, subscribed_at: now() });
    return admin('customers', { method: 'POST', body: { phone, subscribed_at: now() } });
  }
  const changes = {};
  if (!existing.subscribed_at || existing.unsubscribed_at) Object.assign(changes, { subscribed_at: now(), unsubscribed_at: null });
  if (phone && !existing.phone && !existing.auth_user_id) changes.phone = phone;
  if (Object.keys(changes).length) await update(existing.id, changes);
}

// `o` is the paid order as the webhook builds it. Saving the same ref twice does nothing.
export async function saveOrder(o) {
  const customer = await ensureCustomer({ email: o.email, name: o.name });
  await admin('orders?on_conflict=ref', {
    method: 'POST',
    prefer: 'resolution=ignore-duplicates',
    body: {
      ref: o.ref, customer_id: customer.id, contact_name: o.name, batch_id: o.batchId, batch_label: o.batchLabel,
      size: o.size, qty: o.qty, donuts: o.donuts, flavours: o.flavours, method: o.method, address: o.address,
      total_cents: Math.round(o.total * 100), paid_cents: o.paidAmount, status: o.status, note: o.note || null,
      payment_id: o.paymentId ?? null, mode: o.mode ?? null, lookup_token: o.token, created_at: o.createdAt, paid_at: o.paidAt,
    },
  });
}

async function allRows(query) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await admin(`${query}&limit=1000&offset=${offset}`);
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

export const listCustomers = () => allRows('customers?select=email,phone,name,email_verified_at,subscribed_at,unsubscribed_at,created_at&order=created_at.desc');
export const listSubscribers = () => allRows('customers?select=email,unsubscribe_token&subscribed_at=not.is.null&unsubscribed_at=is.null&email=not.is.null&order=created_at.asc');
export const unsubscribeByToken = (token) => admin(`customers?unsubscribe_token=${eq(token)}`, { method: 'PATCH', body: { unsubscribed_at: now() } });

export async function myAccount({ user, token }) {
  const own = (path) => supabase('/rest/v1/' + path, { token });
  const profile = (await own(`customers?auth_user_id=${eq(user.id)}&select=id,name,subscribed_at,unsubscribed_at`))[0];
  const orders = profile
    ? await own(`orders?customer_id=${eq(profile.id)}&select=ref,donuts,size,qty,flavours,method,total_cents,status,fulfilment,created_at&order=created_at.desc`)
    : [];
  return { email: user.email, subscribed: !!(profile && profile.subscribed_at && !profile.unsubscribed_at), orders };
}

export async function setSubscription({ user, token }, subscribed) {
  await ensureCustomer({ email: user.email.toLowerCase() }); // a verified visitor may not have a record yet
  const changes = subscribed ? { subscribed_at: now(), unsubscribed_at: null } : { unsubscribed_at: now() };
  await supabase(`/rest/v1/customers?auth_user_id=${eq(user.id)}`, { method: 'PATCH', body: changes, token });
}
