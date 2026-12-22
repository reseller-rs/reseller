// API keys: creation, secrets, details, limits and rotation.
import { api, endpoint } from './api.js';
import { chart, modelTable, seriesTotals, wireShares } from './charts.js';
import { copyText, flash, flashCopied, iconBtn, notice } from './feedback.js';
import { count, date, esc, localDateTime, nowSeconds, plural, shortId, toUnix, usd, when } from './format.js';
import { withIcon } from './icons.js';
import { accountLink, clickwrap, copyable, goButton, keyPrefix } from './links.js';
import { pill, suggestedName } from './plans.js';
import { load } from './shell.js';
import { signup } from './signup.js';
import { admin, CUSTOMER_STORE, docsPage, session } from './state.js';
import { alertBox, bindForm, confirmModal, facts, liveModal, metric, modal, tip } from './ui.js';

export function redeemForm() {
  modal('Redeem a code', `
    <form>
      <label for="redeem-code">Credit code</label>
      <input id="redeem-code" name="code" autocomplete="off" required placeholder="RES-...">
      <div class="actions"><button type="button" class="ghost" data-cancel>Cancel</button><button type="submit" class="primary">Redeem code</button></div>
    </form>`, d => {
    d.querySelector('[data-cancel]').onclick = () => d.close();
    bindForm(d.querySelector('form'), async b => {
      await api('/v1/account/redeem', 'POST', b);
      d.close();
      notice('Code redeemed');
      await load();
    });
  }, 'narrow');
}

export function secrets(v, { embedded = false } = {}) {
  modal('Save your credentials', `
    ${alertBox('warn', 'Save these now', 'They are shown only once.')}
    <div class="cred-row">
      <span class="cred-label">API key</span>
      <code class="cred-value secret" title="${esc(v.key)}">${esc(v.key)}</code>
      ${iconBtn('copy', 'Copy API key', 'data-copy="key"')}
    </div>
    <div class="cred-row">
      <span class="cred-label">Dashboard token${tip('Manages your account even if you block your API key.')}</span>
      <code class="cred-value" title="${esc(v.dashboard_token)}">${esc(v.dashboard_token)}</code>
      ${iconBtn('copy', 'Copy dashboard token', 'data-copy="token"')}
    </div>
    <div class="actions">
      ${iconBtn('copy', 'Copy key and token', 'data-copy-all')}
      ${admin || embedded ? '' : `<button type="button" data-open class="primary">${withIcon('grid', 'Open workspace')}</button>`}
    </div>`, d => {
    const wire = (selector, text, label) => {
      const button = d.querySelector(selector);
      const row = button.closest('.cred-row');
      const copy = () => copyText(text, label).then(ok => {
        if (ok) {
          flashCopied(button);
          flash(row);
        }
      });
      button.onclick = copy;
      row.querySelector('.cred-value').onclick = copy;
    };
    wire('[data-copy="key"]', v.key, 'API key');
    wire('[data-copy="token"]', v.dashboard_token, 'Dashboard token');
    const copyAll = d.querySelector('[data-copy-all]');
    copyAll.onclick = () => copyText(JSON.stringify(v, null, 2), 'Credentials').then(ok => ok && flashCopied(copyAll));
    d.querySelector('[data-open]')?.addEventListener('click', () => {
      sessionStorage.setItem(CUSTOMER_STORE, v.dashboard_token);
      location.href = '/workspace/';
    });
  }, 'wide');
}

export function keyForm() {
  const signedIn = Boolean(session.token) && !docsPage;
  modal(signedIn ? 'Create an API key' : 'Create an account', `
    <form>
      <label for="key-name">Key name</label>
      <input id="key-name" name="name" maxlength="80" value="${esc(suggestedName())}" placeholder="My application" required>
      <label for="contact">Contact (optional)</label>
      <input id="contact" name="contact" type="email" placeholder="you@example.com">
      ${signedIn ? '' : '<p class="field-help">An API key unlocks paid models and higher limits. Free models work without one.</p>'}
      <div class="pow" role="status" aria-live="polite" hidden><div class="loading"><span class="spinner" aria-hidden="true"></span><span class="pow-text">Checking that you are human...</span></div><progress max="100" value="0"></progress></div>
      ${signedIn ? '' : clickwrap('Create key')}
      <div class="actions"><button type="button" class="ghost" data-cancel>Cancel</button><button class="primary" type="submit">${withIcon('plus', 'Create key')}</button></div>
    </form>`, d => {
    d.querySelector('[data-cancel]').onclick = () => d.close();
    bindForm(d.querySelector('form'), async b => {
      const pow = d.querySelector('.pow');
      const bar = pow.querySelector('progress');
      const ctl = new AbortController();
      d.addEventListener('close', () => ctl.abort(), { once: true });
      let v;
      try {
        if (signedIn) v = await api('/v1/keys', 'POST', b);
        else {
          pow.hidden = false;
          v = await signup({ name: b.name, contact: b.contact, accept_terms: true }, p => { bar.value = Math.round(p * 100); }, ctl.signal);
        }
      } finally {
        pow.hidden = true;
      }
      d.close();
      secrets(v);
      if (document.querySelector('#content')) await load();
    });
  }, 'narrow');
}

/* Key details */

function limitList(l = {}) {
  const parts = [];
  if (l.rpm) parts.push(['Requests per minute', count(l.rpm)]);
  if (l.requests) parts.push(['Requests', `${count(l.requests.max)} per ${plural(l.requests.window_hours, 'hour')}`]);
  if (l.tokens) parts.push(['Tokens', `${count(l.tokens.max)} per ${plural(l.tokens.window_hours, 'hour')}`]);
  if (l.spend) parts.push(['Spend', `${usd(l.spend.max_usd)} per ${plural(l.spend.window_hours, 'hour')}`]);
  if (l.max_children) parts.push(['Child keys', count(l.max_children)]);
  if (l.allowed_models?.length) parts.push(['Models', l.allowed_models.map(m => `<code>${esc(m)}</code>`).join(' ')]);
  return parts.map(([k, v]) => [k, k === 'Models' ? v : esc(v)]);
}
async function blockKey(kid) {
  if (!(await confirmModal('Block key?', admin
    ? 'Requests with this key are refused until it is set back to active.'
    : 'Requests with this key are refused. Only the operator can unblock it.', 'Block key', true))) return false;
  await api(endpoint(`keys/${kid}`), 'PATCH', { status: 'blocked' });
  notice('Key blocked');
  return true;
}
async function revokeKey(kid) {
  if (!(await confirmModal('Revoke key?', 'Permanently revoke this key and its dashboard token? This cannot be undone.', 'Revoke key', true))) return false;
  await api(endpoint(`keys/${kid}/revoke`), 'POST', {});
  notice('Key revoked');
  return true;
}
export async function rotateKey(kid) {
  if (!(await confirmModal('Rotate key?', 'A new secret replaces this key and the old one stops working. Applications using it need the new key.', 'Rotate key'))) return false;
  secrets(await api(endpoint(`keys/${kid}/rotate`), 'POST', {}));
  return true;
}

export function keyDetails(kid) {
  const render = v => {
    const k = v.key;
    const a = v.account?.account;
    const series = v.usage?.series || [];
    const t = seriesTotals(series);
    const limits = limitList(k.limits);
    const expired = k.expires_at && k.expires_at < nowSeconds();
    return `
      <div class="entity-head">
        <div class="entity-title"><h3>${esc(k.name)}</h3>${pill(k.status)}${expired ? pill('expired', 'warn') : ''}</div>
        <div class="entity-sub">${keyPrefix(k.key_prefix)}<span class="hint">ID</span>${copyable(k.id, 'Key ID', shortId(k.id))}</div>
      </div>
      <div class="tiles">
        ${metric('Spent, all time', usd(k.billed_usd))}
        ${metric('Last 30 days', usd(t.cost), esc(plural(t.requests, 'request')))}
        ${metric('Tokens, 30 days', count(t.tokens))}
        ${metric('Last used', when(k.last_used_at), `Created ${esc(date(k.created_at))}`, { html: true })}
      </div>
      <div class="quick-links">
        ${goButton('View requests', 'requests', { key: k.id }, 'primary small')}
        <button type="button" class="small" data-key-edit>${withIcon('edit', admin ? 'Edit key' : 'Rename')}</button>
        <button type="button" class="small" data-key-rotate${k.status !== 'active' ? ' disabled' : ''}>${withIcon('refresh', 'Rotate')}</button>
        ${k.status === 'active' ? `<button type="button" class="small danger" data-key-block>${withIcon('ban', 'Block')}</button>` : ''}
        ${admin && k.status !== 'revoked' ? `<button type="button" class="small danger" data-key-revoke>${withIcon('ban', 'Revoke')}</button>` : ''}
      </div>
      <section class="detail-section">${chart(series, { compact: true })}</section>
      ${series.length ? `<section class="detail-section"><h4>By model</h4>${modelTable(series, { upstream: admin })}</section>` : ''}
      <div class="detail-columns">
        <section class="detail-section"><h4>Settings</h4>${facts([
          ['Expires', k.expires_at ? esc(date(k.expires_at)) : 'Never'],
          admin && ['Markup', k.markup_pct ? `${esc(k.markup_pct)}%` : 'Account default'],
          ...(limits.length ? limits : [['Limits', 'Account defaults']]),
        ])}</section>
        ${a ? `<section class="detail-section"><h4>Account</h4>${facts([
          ['Account', accountLink(a.id, a.contact)],
          ['Status', pill(a.status)],
          ['Balance', `<span class="num">${esc(usd(a.balance_usd))}</span>`],
          ['Spent, all time', `<span class="num">${esc(usd(a.billed_usd))}</span>`],
        ])}</section>` : ''}
      </div>`;
  };
  render.after = (body, v, refresh) => {
    wireShares(body);
    const k = v.key;
    const run = fn => async e => {
      const button = e.currentTarget;
      button.disabled = true;
      try {
        if (await fn()) {
          refresh();
          if (document.querySelector('#content')) load();
        }
      } catch (err) {
        notice(err.message, true);
      } finally {
        button.disabled = false;
      }
    };
    body.querySelector('[data-key-edit]').onclick = () => editKeyForm(k.id, k.name, () => { refresh(); load(); });
    body.querySelector('[data-key-rotate]').onclick = run(() => rotateKey(k.id));
    body.querySelector('[data-key-block]')?.addEventListener('click', run(() => blockKey(k.id)));
    body.querySelector('[data-key-revoke]')?.addEventListener('click', run(() => revokeKey(k.id)));
  };
  liveModal('API key', 'large', () => api(endpoint(`keys/${encodeURIComponent(kid)}`)), render);
}

export async function editKeyForm(kid, name, done) {
  const key = admin ? (await api(endpoint(`keys/${kid}`))).key : { name };
  const limits = key.limits || {};
  const windowFields = (field, label, value, placeholder, step = '1') => `<div><label for="key-${field}-max">${label}</label><input id="key-${field}-max" name="${field}_max" type="number" min="${step === '1' ? '1' : '0.000001'}" step="${step}" value="${esc(value?.max || '')}" placeholder="No limit"></div><div><label for="key-${field}-window">Window (hours)</label><input id="key-${field}-window" name="${field}_window" type="number" min="1" value="${esc(value?.window_hours || '')}" placeholder="${placeholder}"></div>`;
  modal(admin ? 'Edit API key' : 'Rename API key', `<form>
    <label for="edit-key-name">Key name</label><input id="edit-key-name" name="name" maxlength="80" value="${esc(key.name)}" required>
    ${admin ? `<div class="form-grid"><div><label for="edit-key-status">Status</label><select id="edit-key-status" name="status">${key.status === 'revoked' ? '<option value="revoked">Revoked (permanent)</option>' : `<option value="active"${key.status === 'active' ? ' selected' : ''}>Active</option><option value="blocked"${key.status === 'blocked' ? ' selected' : ''}>Blocked</option>`}</select></div><div><label for="edit-key-markup">Markup %</label><input id="edit-key-markup" name="markup_pct" type="number" step="0.000001" value="${esc(key.markup_pct || '')}" placeholder="Account default"></div><div><label for="edit-key-expiry">Expires</label><input id="edit-key-expiry" name="expires_at" type="datetime-local" value="${esc(localDateTime(key.expires_at))}"></div><div><label for="edit-key-rpm">Requests per minute</label><input id="edit-key-rpm" name="rpm" type="number" min="1" value="${esc(limits.rpm || '')}" placeholder="No limit"></div></div>
    <details class="advanced-fields"><summary>Usage limits and models</summary><div class="form-grid">${windowFields('requests', 'Request limit', limits.requests, '24')}${windowFields('tokens', 'Token limit', limits.tokens, '720')}${windowFields('spend', 'Spend limit (USD)', limits.spend && { max: limits.spend.max_usd, window_hours: limits.spend.window_hours }, '720', '0.000001')}<div><label for="edit-key-children">Maximum child keys</label><input id="edit-key-children" name="max_children" type="number" min="1" value="${esc(limits.max_children || '')}" placeholder="No limit"></div></div><label for="edit-key-models">Allowed models</label><textarea id="edit-key-models" name="allowed_models" rows="4" placeholder="One model per line. Blank allows all">${esc((limits.allowed_models || []).join('\n'))}</textarea></details>` : ''}
    <div class="actions"><button class="primary" type="submit">Save changes</button></div>
  </form>`, d => bindForm(d.querySelector('form'), async b => {
    const payload = { name: b.name };
    if (admin) {
      const bounded = (field, fallback) => b[`${field}_max`] ? { max: Number(b[`${field}_max`]), window_hours: Number(b[`${field}_window`]) || fallback } : null;
      Object.assign(payload, {
        status: b.status,
        markup_pct: b.markup_pct || null,
        expires_at: toUnix(b.expires_at),
        limits: {
          rpm: b.rpm ? Number(b.rpm) : null,
          requests: bounded('requests', 24),
          tokens: bounded('tokens', 720),
          spend: b.spend_max ? { max_usd: b.spend_max, window_hours: Number(b.spend_window) || 720 } : null,
          max_children: b.max_children ? Number(b.max_children) : null,
          allowed_models: b.allowed_models.split(/[\n,]/).map(v => v.trim()).filter(Boolean),
        },
      });
    }
    await api(endpoint(`keys/${kid}`), 'PATCH', payload);
    d.close();
    notice('Key updated');
    await (done || load)();
  }), 'wide');
}
