// Plan and redeem code forms (operator).
import { api, endpoint } from './api.js';
import { copyText, flashCopied, iconBtn, notice } from './feedback.js';
import { count, esc, localDateTime, toUnix } from './format.js';
import { load } from './shell.js';
import { bindForm, modal } from './ui.js';

export function planForm(initial = {}) {
  const editing = Boolean(initial.code);
  const kind = initial.kind === 'topup' ? 'topup' : 'subscription';
  modal(editing ? `Edit plan: ${initial.code}` : 'Create plan', `<form><div class="form-grid">
    <div><label for="plan-code">Code</label><input id="plan-code" name="code" value="${esc(initial.code || '')}" placeholder="starter" maxlength="80" pattern="[A-Za-z0-9_-]+" ${editing ? 'readonly' : 'required'}></div>
    <div><label for="plan-name">Name</label><input id="plan-name" name="name" value="${esc(initial.name || '')}" placeholder="Starter" required></div>
    <div><label for="plan-kind">Kind</label><select id="plan-kind" name="kind"><option value="subscription"${kind === 'subscription' ? ' selected' : ''}>Subscription (monthly quota)</option><option value="topup"${kind === 'topup' ? ' selected' : ''}>Top-up (never expires)</option></select></div>
    <div><label for="plan-price">Price (USD)</label><input id="plan-price" name="price_usd" type="number" min="0.50" step="0.01" value="${esc(initial.price_usd || '10')}" required></div>
    <div data-kind="subscription"><label for="plan-months">Months</label><input id="plan-months" name="months" type="number" min="1" max="12" step="1" value="${esc(initial.months || 1)}" required></div>
    <div data-kind="subscription"><label for="plan-quota">Monthly quota (USD)</label><input id="plan-quota" name="monthly_quota_usd" type="number" min="0.000001" step="0.000001" value="${esc(initial.monthly_quota_usd || '10')}" required></div>
    <div data-kind="topup"><label for="plan-credit">Extra usage (USD)</label><input id="plan-credit" name="credit_usd" type="number" min="0.000001" step="0.000001" value="${esc(initial.credit_usd || '10')}" required></div>
    <div><label for="plan-apple">Apple product ID (optional)</label><input id="plan-apple" name="apple_product_id" value="${esc(initial.apple_product_id || '')}" maxlength="200" autocomplete="off"></div>
    <div><label for="plan-google">Google product ID (optional)</label><input id="plan-google" name="google_product_id" value="${esc(initial.google_product_id || '')}" maxlength="200" autocomplete="off"></div>
  </div><label for="plan-description">Description</label><input id="plan-description" name="description" value="${esc(initial.description || '')}" maxlength="4096" placeholder="Monthly usage quota"><label class="inline check-line"><input type="checkbox" name="active"${initial.active !== false ? ' checked' : ''}> Visible to customers</label><div class="actions"><button class="primary" type="submit">${editing ? 'Save changes' : 'Create plan'}</button></div></form>`, d => {
    const form = d.querySelector('form');
    // Show only the fields of the chosen kind and disable the others so they are neither validated nor sent.
    const sync = () => {
      for (const el of form.querySelectorAll('[data-kind]')) {
        const on = el.dataset.kind === form.elements.kind.value;
        el.hidden = !on;
        el.querySelectorAll('input').forEach(input => { input.disabled = !on; });
      }
    };
    form.elements.kind.onchange = sync;
    sync();
    bindForm(form, async b => {
      const payload = { code: b.code, name: b.name, kind: b.kind, price_usd: b.price_usd, description: b.description, active: b.active === 'on', apple_product_id: b.apple_product_id?.trim() || null, google_product_id: b.google_product_id?.trim() || null };
      if (b.kind === 'topup') payload.credit_usd = b.credit_usd;
      else Object.assign(payload, { months: Number(b.months), monthly_quota_usd: b.monthly_quota_usd });
      await api(endpoint('plans'), 'POST', payload);
      d.close();
      notice(editing ? 'Plan updated' : 'Plan created');
      await load();
    });
  }, 'wide');
}

function showIssuedCodes(v) {
  const codes = v.codes || [v.code];
  const list = codes.join('\n');
  modal(codes.length > 1 ? 'Save your redeem codes' : 'Save your redeem code', `<p class="muted">${count(codes.length)} single-use code${codes.length === 1 ? '' : 's'}. Shown only once.</p><pre class="code-list secret">${esc(list)}</pre><div class="actions section">${iconBtn('copy', codes.length === 1 ? 'Copy code' : 'Copy all codes', 'data-copy-codes', 'primary')}</div>`, d => {
    const button = d.querySelector('[data-copy-codes]');
    button.onclick = () => copyText(list, 'Redeem codes').then(ok => ok && flashCopied(button));
  }, 'wide');
}

export async function codeForm() {
  const plans = (await api(endpoint('plans'))).plans.filter(p => p.active);
  modal('Issue redeem codes', `<form><div class="form-grid"><div><label for="code-plan">Credit source</label><select id="code-plan" name="plan_code"><option value="">Fixed credit amount</option>${plans.map(p => `<option value="${esc(p.code)}">Plan: ${esc(p.name)}</option>`).join('')}</select></div><div><label for="code-credit">Credit (USD)</label><input id="code-credit" name="credit_usd" type="number" min="0.000001" step="0.000001" value="10" required></div><div><label for="code-count">Number of codes</label><input id="code-count" name="count" type="number" min="1" max="100" value="1" required></div><div><label for="code-expiry">Expires (optional)</label><input id="code-expiry" name="expires_at" type="datetime-local"></div></div><label for="code-note">Internal note (optional)</label><input id="code-note" name="note" maxlength="4096" placeholder="Campaign or customer reference"><p class="field-help">Codes are single use and only displayed once after creation.</p><div class="actions"><button class="primary" type="submit">Issue codes</button></div></form>`, d => {
    const form = d.querySelector('form');
    const plan = form.querySelector('[name=plan_code]');
    const credit = form.querySelector('[name=credit_usd]');
    plan.onchange = () => {
      credit.disabled = Boolean(plan.value);
      credit.required = !plan.value;
    };
    bindForm(form, async b => {
      const item = { note: b.note, expires_at: toUnix(b.expires_at) };
      if (b.plan_code) item.plan_code = b.plan_code;
      else item.credit_usd = b.credit_usd;
      const amount = Number(b.count);
      const result = await api(endpoint('codes'), 'POST', amount === 1 ? item : Array.from({ length: amount }, () => ({ ...item })));
      d.close();
      showIssuedCodes(result);
      await load();
    });
  }, 'wide');
}

export function editCodeForm(button) {
  modal('Edit redeem code', `<form><label for="edit-code-expiry">Expires (optional)</label><input id="edit-code-expiry" name="expires_at" type="datetime-local" value="${esc(localDateTime(button.dataset.codeExpires))}"><label for="edit-code-note">Internal note</label><input id="edit-code-note" name="note" value="${esc(button.dataset.codeNote || '')}" maxlength="4096"><div class="actions"><button class="primary" type="submit">Save changes</button></div></form>`, d => bindForm(d.querySelector('form'), async b => {
    await api(endpoint(`codes/${button.dataset.editCode}`), 'PATCH', { expires_at: toUnix(b.expires_at), note: b.note });
    d.close();
    notice('Code updated');
    await load();
  }));
}
