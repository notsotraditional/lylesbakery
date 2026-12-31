// The sign-in card (components/SignIn.astro). onDone runs once the session is ready.
const $ = (s) => document.querySelector(s);

export async function api(url, body) {
  const r = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

export function initSignIn({ admin = false, onDone }) {
  const fail = (m) => { $('#si-err').textContent = m || ''; $('#si-err').hidden = !m; };
  const step = (id) => {
    fail('');
    $('#signin').hidden = false;
    for (const f of ['#email-form', '#code-form', '#mfa-form']) $(f).hidden = f !== id;
  };
  let factorId = null;

  async function authenticator() {
    step('#mfa-form');
    const r = await api('/api/admin-mfa');
    if (!r.ok) return fail(r.data.error || 'Something went wrong.');
    factorId = r.data.factorId;
    $('#mfa-setup').hidden = !!factorId;
    if (factorId) return;
    const e = await api('/api/admin-mfa', { action: 'enroll' });
    if (!e.ok) return fail(e.data.error || 'Could not set up the authenticator.');
    factorId = e.data.factorId;
    $('#mfa-qr').src = e.data.qr.startsWith('data:') ? e.data.qr : 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(e.data.qr);
    $('#mfa-secret').textContent = e.data.secret;
  }

  const submit = (form, run) => $(form).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = $(form + ' button');
    btn.disabled = true;
    fail('');
    try { await run(); } catch { fail("We couldn't reach the server. Check your connection and try again."); }
    btn.disabled = false;
  });

  submit('#email-form', async () => {
    const r = await api('/api/auth/code', { email: $('#si-email').value });
    if (!r.ok) return fail(r.data.error || 'Something went wrong.');
    step('#code-form');
  });
  submit('#code-form', async () => {
    const r = await api('/api/auth/verify', { email: $('#si-email').value, code: $('#si-code').value });
    if (!r.ok) return fail(r.data.error || 'Something went wrong.');
    if (admin) return authenticator();
    $('#signin').hidden = true;
    await onDone();
  });
  submit('#mfa-form', async () => {
    const r = await api('/api/admin-mfa', { action: 'verify', factorId, code: $('#si-mfa').value });
    if (!r.ok) return fail(r.data.error || 'Something went wrong.');
    $('#signin').hidden = true;
    await onDone();
  });

  return { email: () => step('#email-form'), authenticator, fail };
}
