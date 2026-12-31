// Passwordless sign-in through Supabase Auth, kept in HttpOnly cookies. The admin also needs an authenticator code.
import { supabase } from './supabase.js';
import { sendMail, wrap } from './mail.js';
import { env } from './env.js';

const ACCESS = 'lb_at';
const REFRESH = 'lb_rt';
const cookieOptions = (url) => ({ path: '/', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', maxAge: 60 * 60 * 24 * 30 });

// Supabase makes the code and we email it through Resend, so no SMTP setup is needed.
export async function sendCode(email) {
  const link = await supabase('/auth/v1/admin/generate_link', { method: 'POST', admin: true, body: { type: 'magiclink', email } });
  const sent = await sendMail({
    to: email,
    subject: "Your Lyle's sign-in code",
    html: wrap(`<p style="font-size:16px;line-height:1.6">Your code is</p><p style="font-size:34px;letter-spacing:6px;font-weight:bold">${String(link.email_otp).replace(/\D/g, '')}</p><p style="font-size:14px">It expires soon. If you did not ask for it, ignore this email.</p>`),
  });
  if (sent.skipped) throw new Error('email_not_configured');
}

export function saveSession({ cookies, url }, session) {
  cookies.set(ACCESS, session.access_token, cookieOptions(url));
  cookies.set(REFRESH, session.refresh_token, cookieOptions(url));
}

export function clearSession({ cookies }) {
  cookies.delete(ACCESS, { path: '/' });
  cookies.delete(REFRESH, { path: '/' });
}

export const verifyCode = (email, code) => supabase('/auth/v1/verify', { method: 'POST', body: { type: 'email', email, token: code } });

// Assurance level (aal1 = email only, aal2 = email + authenticator). Read only after Supabase accepted the token.
const level = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).aal;

async function userFor(token) {
  try {
    const user = await supabase('/auth/v1/user', { token });
    return { user, token, aal: level(token) };
  } catch (e) {
    if (e.status === 401 || e.status === 403) return null;
    throw e;
  }
}

// -> { user, token, aal } or null. Renews an expired session with the refresh token.
export async function currentSession(context) {
  const access = context.cookies.get(ACCESS)?.value;
  const found = access && (await userFor(access));
  if (found) return found;
  const refresh = context.cookies.get(REFRESH)?.value;
  if (!refresh) return null;
  try {
    const session = await supabase('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: refresh } });
    saveSession(context, session);
    return userFor(session.access_token);
  } catch (e) {
    if (e.status >= 400 && e.status < 500) return clearSession(context) ?? null;
    throw e;
  }
}

// The role lives on the Supabase user. app_metadata can only be written with database or secret-key access, never by the user.
export const isAdmin = (user) => user?.app_metadata?.role === 'admin';

export async function signOut(context) {
  const session = await currentSession(context);
  if (session) await supabase('/auth/v1/logout', { method: 'POST', token: session.token }).catch((e) => console.error('signout_failed', e.message));
  clearSession(context);
}

export const verifiedFactor = (user) => (user.factors || []).find((f) => f.factor_type === 'totp' && f.status === 'verified');

export async function enrolFactor({ user, token }) {
  // An abandoned setup leaves an unverified factor behind, which would block a new one.
  for (const f of (user.factors || []).filter((x) => x.status !== 'verified')) await supabase(`/auth/v1/factors/${encodeURIComponent(f.id)}`, { method: 'DELETE', token });
  const f = await supabase('/auth/v1/factors', { method: 'POST', token, body: { factor_type: 'totp', friendly_name: "Lyle's admin" } });
  return { factorId: f.id, secret: f.totp.secret, qr: f.totp.qr_code };
}

export async function verifyFactor({ token }, factorId, code) {
  const id = encodeURIComponent(factorId);
  const challenge = await supabase(`/auth/v1/factors/${id}/challenge`, { method: 'POST', token });
  return supabase(`/auth/v1/factors/${id}/verify`, { method: 'POST', token, body: { challenge_id: challenge.id, code } });
}
