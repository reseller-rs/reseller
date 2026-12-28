// Account management (operator).
import { api, endpoint } from './api.js';
import { chart, modelTable, seriesTotals, wireShares } from './charts.js';
import { notice } from './feedback.js';
import { count, date, esc, isPositive, plural, shortId, toUnix, usd, when } from './format.js';
import { withIcon } from './icons.js';
import { secrets } from './keys.js';
import { copyable, goButton, keyLink, keyPrefix } from './links.js';
import { approx, lotState, pill, planTitle, sourceCell, suggestedName } from './plans.js';
import { load } from './shell.js';
import { admin } from './state.js';
import { bindForm, confirmModal, DASH, facts, liveModal, metric, modal, table, tip } from './ui.js';

export function manageAccount(aid) {
  const keyLimit = 10;
  let keyOffset = 0;
  let hasPlans;
  const fetcher = async () => {
    const [account, planData] = await Promise.all([
      api(endpoint(`accounts/${aid}?key_limit=${keyLimit}&key_offset=${keyOffset}&key_sort=spend`)),
      hasPlans === undefined ? api(endpoint('plans')) : Promise.resolve(null),
    ]);
    if (planData) hasPlans = planData.plans.some(p => p.active);
    return account;
  };
  const render = v => {
    const a = v.account;
    const sub = a.subscription;
    const keys = v.keys || [];
    const keyTotal = Number(v.key_total ?? keys.length);
    const credits = v.credits || [];
    const series = v.usage?.series || [];
    const t = seriesTotals(series);
    return `
      <div class="entity-head">
        <div class="entity-title"><h3>${esc(a.contact || 'No contact')}</h3>${pill(a.status)}</div>
        <div class="entity-sub"><span class="hint">ID</span>${copyable(a.id, 'Account ID', shortId(a.id))}<span class="hint">Created ${esc(date(a.created_at))}</span></div>
        ${a.note ? `<p class="entity-note">${esc(a.note)}</p>` : ''}
      </div>
      <div class="tiles">
        ${metric('Balance', usd(a.balance_usd), isPositive(a.debt_usd) ? `Debt ${esc(usd(a.debt_usd))} settles from the next top-up` : `${esc(usd(a.topup_remaining_usd))} top-up, ${esc(usd(a.quota_remaining_usd))} quota left`, { tone: isPositive(a.debt_usd) ? 'warn' : '' })}
        ${metric('Spent, all time', usd(a.billed_usd))}
        ${metric('Last 30 days', usd(t.cost), esc(`${plural(t.requests, 'request')}, ${count(t.tokens)} tokens`))}
        ${metric('Plan', sub ? sub.plan_code : 'None', sub ? `${esc(usd(sub.quota_remaining_usd))} of ${esc(usd(sub.monthly_quota_usd))} quota left, ${sub.auto_renew ? 'renews' : 'ends'} ${esc(date(sub.expires_at))}` : 'No active plan')}
      </div>
      <div class="quick-links">
        ${goButton('Requests', 'requests', { account: a.id })}
        ${goButton(`Keys (${count(keyTotal)})`, 'keys', { account: a.id })}
        ${goButton('Payments', 'payments', { account: a.id })}
        <span class="spacer"></span>
        <button type="button" class="primary small" data-credit>${withIcon('plus', 'Add credit')}</button>
        ${hasPlans ? '<button type="button" class="small" data-sub>Grant plan</button>' : ''}
        <button type="button" class="small" data-key>${withIcon('key', 'Create key')}</button>
        <button type="button" class="small" data-edit>Edit</button>
        ${a.status === 'active' ? '<button type="button" class="danger small" data-suspend>Suspend</button>' : '<button type="button" class="small" data-activate>Reactivate</button>'}
      </div>
      ${a.status === 'suspended' ? `<p class="callout warn">Suspended: its keys cannot call the API and workspace sign-in is blocked.${a.suspended_reason === 'refund' ? ' It was suspended after a store refund.' : ''} Its credit is not counted as outstanding.</p>` : ''}
      <section class="detail-section">${chart(series, { compact: true })}</section>
      <section class="detail-section">
        <div class="section-head"><h4>Keys by spend</h4><span class="hint">${count(keyTotal)} total</span></div>
        ${table([
          ['Key', k => `${keyLink(k.id, k.name)}<div class="hint">${keyPrefix(k.key_prefix)}</div>`, 'wrap'],
          ['Status', k => pill(k.status)],
          ['Spent', k => `<span class="num">${esc(usd(k.billed_usd))}</span>`, 'end'],
          ['30 days', k => `<span class="num">${esc(usd(k.usage_30d_usd))}</span>`, 'end'],
          ['Last used', k => when(k.last_used_at)],
        ], keys, { empty: ['No keys', 'Create a key for this account.'] })}
        ${keyTotal > keyLimit ? `<div class="pager"><span class="hint">${count(keyOffset + 1)} to ${count(Math.min(keyOffset + keys.length, keyTotal))} of ${count(keyTotal)}</span><div class="pager-actions"><button type="button" class="ghost small" data-key-prev${keyOffset === 0 ? ' disabled' : ''}>Previous</button><button type="button" class="ghost small" data-key-next${keyOffset + keys.length >= keyTotal ? ' disabled' : ''}>Next</button></div></div>` : ''}
      </section>
      ${series.length ? `<section class="detail-section"><h4>Spend by model, last 30 days</h4>${modelTable(series, { upstream: true })}</section>` : ''}
      <section class="detail-section">
        <div class="section-head"><h4>Usage ledger</h4><span class="hint">Monthly quota is used first, then top-ups</span></div>
        ${creditTable(credits)}
      </section>
      <section class="detail-section"><h4>Settings</h4>${facts([
        ['Markup', a.markup_pct ? `${esc(a.markup_pct)}%` : 'Global default'],
        ['Account type', a.can_create_keys ? 'Trusted' : 'Standard'],
        ['Contact', esc(a.contact || '-')],
      ])}</section>`;
  };
  render.after = (body, v, refresh) => {
    wireShares(body);
    const a = v.account;
    body.querySelector('[data-credit]').onclick = () => creditForm(aid, refresh);
    body.querySelector('[data-sub]')?.addEventListener('click', () => grantForm(aid, refresh));
    body.querySelector('[data-key]').onclick = () => createAccountKeyForm(aid, refresh);
    body.querySelector('[data-edit]').onclick = () => editAccountForm(a, refresh);
    body.querySelector('[data-key-prev]')?.addEventListener('click', () => { keyOffset = Math.max(0, keyOffset - keyLimit); refresh(); });
    body.querySelector('[data-key-next]')?.addEventListener('click', () => { keyOffset += keyLimit; refresh(); });
    const setStatus = async (status, message) => {
      try {
        await api(endpoint(`accounts/${aid}`), 'PATCH', { status });
        notice(message);
        refresh();
        if (document.querySelector('#content')) load();
      } catch (e) {
        notice(e.message, true);
      }
    };
    body.querySelector('[data-suspend]')?.addEventListener('click', async () => {
      if (await confirmModal('Suspend account?', 'All of its keys stop working and workspace sign-in is blocked until the account is reactivated.', 'Suspend', true)) setStatus('suspended', 'Account suspended');
    });
    body.querySelector('[data-activate]')?.addEventListener('click', () => setStatus('active', 'Account reactivated'));
  };
  liveModal('Manage account', 'large', fetcher, render);
}

export function creditTable(credits) {
  return table([
    ['Source', c => sourceCell(c.source)],
    [admin ? 'Amount' : 'Requests', c => admin ? `<span class="num">${esc(usd(c.amount_usd))}</span>` : `<span class="num">${esc(approx(c.amount_usd))}</span>`, 'end'],
    [admin ? 'Remaining' : 'Remaining requests', c => admin ? `<span class="num">${esc(usd(c.remaining_usd))}</span>` : `<span class="num">${esc(approx(c.remaining_usd))}</span><div class="hint">${esc(usd(c.remaining_usd))}</div>`, 'end'],
    ['State', c => pill(lotState(c))],
    ['Expires', c => c.expires_at ? esc(date(c.expires_at)) : '<span class="muted">Never</span>'],
    ['Note', c => c.note ? esc(c.note) : DASH, 'wrap'],
  ], credits, { empty: ['No usage added yet', 'Plans, top-ups, and grants show up here.'] });
}

function creditForm(aid, done) {
  // One key per opened form: retries after a network error replay instead of double-crediting.
  const idempotencyKey = crypto.randomUUID();
  modal('Add credit', `
    <form>
      <div class="form-grid">
        <div><label for="credit-amount">Amount (USD)</label><input id="credit-amount" name="amount_usd" inputmode="decimal" placeholder="10" required></div>
        <div><label for="credit-source">Source</label>
        <select id="credit-source" name="source">
          <option value="admin" selected>Operator grant</option>
          <option value="refund">Refund</option>
          <option value="purchase">Purchase</option>
        </select></div>
      </div>
      <label for="credit-expiry">Expires (optional)</label>
      <input id="credit-expiry" name="expires_at" type="datetime-local">
      <label for="credit-note">Note (optional)</label>
      <input id="credit-note" name="note" placeholder="Goodwill credit">
      <p class="field-help">Outstanding debt is repaid first. Only the rest becomes spendable.</p>
      <div class="actions"><button class="primary" type="submit">Add credit</button></div>
    </form>`, d => bindForm(d.querySelector('form'), async b => {
    const payload = { amount_usd: b.amount_usd, source: b.source, note: b.note };
    if (b.expires_at) payload.expires_at = toUnix(b.expires_at);
    const v = await api(endpoint(`accounts/${aid}/credits`), 'POST', payload, { headers: { 'idempotency-key': idempotencyKey } });
    d.close();
    notice(v.credit?.replayed ? 'Already applied' : 'Credit added');
    done?.();
  }));
}

async function grantForm(aid, done) {
  let plans;
  try {
    plans = (await api(endpoint('plans'))).plans.filter(p => p.active);
  } catch (e) {
    notice(e.message, true);
    return;
  }
  if (!plans.length) {
    notice('No active plans to grant', true);
    return;
  }
  const idempotencyKey = crypto.randomUUID();
  modal('Grant plan', `
    <form>
      <label for="grant-plan">Plan</label>
      <select id="grant-plan" name="plan_code" required>
        ${plans.map(p => `<option value="${esc(p.code)}">${esc(planTitle(p))}</option>`).join('')}
      </select>
      <div class="actions"><button class="primary" type="submit">Grant plan</button></div>
    </form>`, d => bindForm(d.querySelector('form'), async b => {
    const v = await api(endpoint(`accounts/${aid}/subscriptions`), 'POST', { plan_code: b.plan_code }, { headers: { 'idempotency-key': idempotencyKey } });
    d.close();
    notice(v.grant?.replayed ? 'Already applied' : 'Plan granted');
    done?.();
  }));
}

function createAccountKeyForm(aid, done) {
  modal('Create account key', `
    <form>
      <label for="account-key-name">Key name</label>
      <input id="account-key-name" name="name" maxlength="80" value="${esc(suggestedName())}" required>
      <div class="actions"><button class="primary" type="submit">Create key</button></div>
    </form>`, d => bindForm(d.querySelector('form'), async b => {
    const v = await api(endpoint(`accounts/${aid}/keys`), 'POST', { name: b.name });
    d.close();
    done?.();
    secrets(v);
  }));
}

function editAccountForm(a, done) {
  modal('Edit account', `
    <form>
      <div class="form-grid">
        <div><label for="account-contact">Contact</label><input id="account-contact" name="contact" type="email" value="${esc(a.contact)}" placeholder="ops@example.com"></div>
        <div><label for="account-status">Status</label>
        <select id="account-status" name="status">
          <option value="active"${a.status === 'active' ? ' selected' : ''}>Active</option>
          <option value="suspended"${a.status === 'suspended' ? ' selected' : ''}>Suspended</option>
        </select></div>
      </div>
      <label for="account-note">Note</label>
      <input id="account-note" name="note" value="${esc(a.note)}" placeholder="VIP customer">
      <label for="account-markup">Markup %</label>
      <input id="account-markup" name="markup_pct" inputmode="decimal" value="${a.markup_pct ? esc(a.markup_pct) : ''}" placeholder="Global default">
      <label class="inline check-line"><input type="checkbox" name="can_create_keys"${a.can_create_keys ? ' checked' : ''}> Trusted account${tip('Skips the daily key creation budget and gets its own free-tier allowance instead of sharing its network\'s.')}</label>
      <div class="actions"><button class="primary" type="submit">Save changes</button></div>
    </form>`, d => bindForm(d.querySelector('form'), async b => {
    await api(endpoint(`accounts/${a.id}`), 'PATCH', {
      contact: b.contact,
      note: b.note,
      status: b.status,
      markup_pct: b.markup_pct?.trim() ? b.markup_pct.trim() : null,
      can_create_keys: b.can_create_keys === 'on',
    });
    d.close();
    notice('Account updated');
    done?.();
  }), 'wide');
}
