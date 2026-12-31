// Emails a sign-in code. The answer is the same whether or not the address is known.
import { readBody, send, sameOrigin } from '../../../lib/util.js';
import { codeRequest } from '../../../shared/contracts/auth.js';
import { sendCode } from '../../../lib/auth.js';
import { allow, clientIp } from '../../../lib/ratelimit.js';

export const prerender = false;

export async function POST({ request }) {
  if (!sameOrigin(request)) return send(403, { error: 'forbidden' });
  const v = codeRequest.safeParse(await readBody(request));
  if (!v.success) return send(422, { error: 'Please enter a valid email address.' });
  const { email } = v.data;
  try {
    const ok = (await allow('code:ip:' + clientIp(request), 20, 3600)) && (await allow('code:min:' + email, 1, 60)) && (await allow('code:hour:' + email, 5, 3600));
    if (!ok) return send(429, { error: 'Please wait a minute before asking for another code.' });
    await sendCode(email);
    return send(200, { ok: true });
  } catch (e) {
    console.error('code_send_failed', e.message);
    return send(503, { error: "We couldn't send a code just now. Please try again shortly." });
  }
}

export const ALL = () => send(405, { error: 'method_not_allowed' });
