// Minimal Supabase REST client (Auth and database), with no dependencies.
import { z } from 'zod';
import { env } from './env.js';

const config = z.object({ url: z.url(), publishable: z.string().min(1), secret: z.string().min(1) });

function settings() {
  const c = config.safeParse({ url: env('SUPABASE_URL'), publishable: env('SUPABASE_PUBLISHABLE_KEY'), secret: env('SUPABASE_SECRET_KEY') });
  if (!c.success) throw new Error('supabase_not_configured');
  return c.data;
}

// admin: use the secret key, which bypasses row security. token: act as that signed-in user.
export async function supabase(path, { method = 'GET', body, token, admin = false, prefer } = {}) {
  const c = settings();
  const key = admin ? c.secret : c.publishable;
  // Legacy keys are JWTs and also go in Authorization; the newer sb_ keys only go in apikey.
  const bearer = token || (key.startsWith('eyJ') ? key : '');
  const headers = { apikey: key, 'Content-Type': 'application/json', ...(bearer && { Authorization: `Bearer ${bearer}` }), ...(prefer && { Prefer: prefer }) };
  const r = await fetch(c.url.replace(/\/+$/, '') + path, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(8000) });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(`supabase_${r.status}`), { status: r.status });
  return data;
}
