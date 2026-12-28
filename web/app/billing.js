// The billing view of the workspace.
import { creditTable } from './accounts.js';
import { date, esc, isPositive, plural, shortId, usd, when } from './format.js';
import { ico, withIcon } from './icons.js';
import { BILLING_SUBS, hashFor } from './lists.js';
import {
  approx, billedLine, estimateNote, lotState, methodLabel, monthsLabel, perMonthLabel, pill, planBadges,
  planFaq, planInfo, planRequests, requestsText, usdShort,
} from './plans.js';
import { session } from './state.js';
import { depositsTable } from './top-up.js';
import { alertBox, emptyState, table, tip } from './ui.js';
import { wire } from './wiring.js';

const BILLING_LABELS = { overview: 'Overview', add: 'Plans and top-ups', history: 'History' };
const billingTabs = () => `<div class="seg-tabs" role="tablist" aria-label="Billing sections">${BILLING_SUBS.map(k => `<button type="button" role="tab" data-bsub="${k}" aria-selected="${k === session.billingSub}" tabindex="${k === session.billingSub ? 0 : -1}">${esc(BILLING_LABELS[k])}</button>`).join('')}</div>`;
// A short plan tile for the plans section: price first, details in a tooltip.
function planTile(plan, badges, methods) {
  const i = planInfo(plan);
  const badge = badges.get(plan.code);
  const featured = badge === 'Best value';
  const detail = `${i.topup ? 'Never expires, used after your monthly quota.' : `${monthsLabel(i.months)}, prepaid, no auto-renewal. The quota resets each month.`} ${plan.description || ''}`.trim();
  return `<article class="card plan-tile${featured ? ' featured' : ''}" aria-label="${esc(plan.name)} ${i.topup ? 'top-up' : 'plan'}">
    <div class="plan-top"><h4 class="plan-name">${esc(plan.name)}</h4>${badge ? `<span class="plan-flag${featured ? '' : ' soft'}">${esc(badge)}</span>` : ''}${tip(detail)}</div>
    <div class="plan-price"><span class="plan-amount">${esc(i.topup ? usdShort(i.price) : perMonthLabel(i))}</span>${!i.topup && i.price > 0 ? '<span class="plan-unit">/mo</span>' : ''}</div>
    <div class="plan-billed">${esc(billedLine(i))}</div>
    <div class="plan-credit">${ico('zap')}<span><strong>${esc(planRequests(i).main)}</strong><small>${esc(planRequests(i).sub)}</small></span></div>
    ${methods.length ? `<button type="button" class="${featured ? 'primary' : ''}" data-checkout="${esc(plan.code)}">${i.topup ? 'Buy' : 'Choose'} ${esc(plan.name)}</button>` : ''}
  </article>`;
}
export function renderBilling() {
  const { v, p, orders, methods } = session.billingData;
  const a = v.account;
  const topUp = v.top_up || {};
  const hasTopUp = Boolean(topUp.networks?.length);
  const lots = v.credits.filter(c => lotState(c) === 'active');
  const subs = a.subscriptions || (a.subscription ? [a.subscription] : []);
  const sub = a.subscription;
  const refunded = a.status === 'suspended' && a.suspended_reason === 'refund';
  const empty = !isPositive(a.balance_usd);
  const debt = isPositive(a.debt_usd);
  const planName = code => p.plans.find(x => x.code === code)?.name || code;
  const badges = planBadges(p.plans);
  let body;
  if (session.billingSub === 'add') {
    body = `<div class="bill-section">
        <div class="section-head"><h3>Choose a plan</h3><span class="hint">Card and crypto plans are prepaid and do not auto-renew</span></div>
        ${p.plans.length ? `<div class="plan-tiles" data-count="${p.plans.length}">${p.plans.map(x => planTile(x, badges, methods)).join('')}</div>` : emptyState('No plans yet', 'An operator has not published any plans.')}
        ${methods.length ? '' : '<p class="hint">Online payments are not enabled. Redeem a code instead.</p>'}
        ${estimateNote()}
      </div>
      <div class="bill-section">
        <div class="section-head"><h3>Other ways to add usage</h3></div>
        <div class="ways">
          ${hasTopUp ? `<div class="card way"><div><strong>Top up with stablecoins</strong> ${tip('Send USDC or USDT to your personal address. Any amount is added 1:1 in USD as usage that never expires, no plan needed.')}</div><p>Any amount, no plan needed.</p><button type="button" class="small" data-topup-open>${withIcon('wallet', 'Show my address')}</button></div>` : ''}
          <div class="card way"><div><strong>Redeem a code</strong> ${tip('Apply a single-use code from the operator. The usage is available immediately.')}</div><p>Have a code?</p><button type="button" class="small" data-redeem>${withIcon('ticket', 'Redeem a code')}</button></div>
        </div>
      </div>
      <details class="more faq-more"><summary>Common questions</summary>${planFaq(p.plans, methods, hasTopUp)}</details>`;
  } else if (session.billingSub === 'history') {
    const dep = topUp.recent || [];
    body = `<div class="bill-section">
        <div class="section-head"><h3>Payments</h3><span class="hint">${esc(plural(orders.payments.length, 'payment'))}</span></div>
        ${table([
          ['Date', r => when(r.created_at)],
          ['Plan', r => `<strong>${esc(planName(r.plan_code))}</strong><div class="hint">${esc(methodLabel(r.method))}, ${r.kind === 'topup' ? 'top-up' : esc(monthsLabel(Number(r.months) || 1))}</div>`],
          ['Amount', r => `<span class="num">${esc(usd(r.price_usd))}</span>`, 'end'],
          ['Status', r => pill(r.refunded_at ? 'refunded' : r.status)],
          ['', r => `<div class="actions">${r.method === 'crypto' && r.status === 'pending' ? `<button type="button" class="small primary" data-order="${esc(r.id)}">Pay</button>` : ''}<button type="button" class="small" data-receipt="${esc(r.id)}" aria-label="Details of payment ${esc(shortId(r.id))}">Details</button></div>`, 'end'],
        ], orders.payments, { empty: ['No payments yet', 'Plan purchases appear here with their status and a receipt.'] })}
      </div>
      <div class="bill-section">
        <div class="section-head"><h3>Usage ledger</h3><span class="hint">${esc(plural(v.credits.length, 'entry'))}</span></div>
        <p class="hint ledger-note">Your monthly quota resets each month and top-ups never expire. The quota is used first, then top-ups.</p>
        ${creditTable(v.credits)}
      </div>
      ${dep.length ? `<div class="bill-section"><div class="section-head"><h3>Stablecoin deposits</h3><span class="hint">${esc(plural(dep.length, 'deposit'))}</span></div>${depositsTable(dep)}</div>` : ''}`;
  } else {
    const quotaLeft = Number(a.quota_remaining_usd), topupLeft = Number(a.topup_remaining_usd);
    const quotaMax = sub ? Number(sub.monthly_quota_usd) : 0;
    const quotaPct = quotaMax > 0 ? Math.max(0, Math.min(100, Math.round((Number(sub.quota_remaining_usd) / quotaMax) * 100))) : 0;
    const line = debt ? `Outstanding debt of ${usd(a.debt_usd)} is repaid from your next top-up.`
      : empty ? 'Nothing left. API calls are refused until you get a plan or top-up.'
      : 'Shared by every key on your account.';
    const subLine = s => {
      const left = `${approx(s.quota_remaining_usd)} of ${approx(s.monthly_quota_usd)} requests left this month${s.quota_resets_at ? `, resets ${date(s.quota_resets_at)}` : ''}`;
      const term = `${s.auto_renew ? 'Renews' : 'Ends'} ${date(s.expires_at)}${s.provider === 'app_store' ? ' (App Store)' : s.provider === 'google_play' ? ' (Google Play)' : ''}`;
      return `<div class="sub-line"><strong>${esc(s.plan_name || s.plan_code)}</strong> ${s.status && s.status !== 'active' ? pill(s.status) : ''}<div class="hint">${esc(left)}. ${esc(term)}.</div></div>`;
    };
    body = `${refunded ? alertBox('warn', 'Account suspended', 'This account was suspended after a refund through the App Store or Google Play. Contact the operator to restore access.', { live: true }) : ''}
      <section class="card balance-hero${empty || debt ? ' warn' : ''}" aria-labelledby="balance-label">
        <div class="balance-main">
          <div class="label" id="balance-label">${ico('zap', 16)}Requests left</div>
          <div class="metric balance-amount">${esc(requestsText(a.balance_usd))}</div>
          ${estimateNote()}
          <p class="balance-line${empty || debt ? ' warn' : ''}">${esc(line)}</p>
          ${!debt && !empty ? `<p class="balance-exact">Exact balance: <strong>${esc(usd(a.balance_usd))}</strong></p>` : ''}
        </div>
        <div class="actions"><button type="button" class="primary" data-bsub-go="add">${withIcon(sub ? 'plus' : 'tag', sub ? 'Add a top-up' : 'Get a plan')}</button></div>
      </section>
      <div class="balance-grid">
        <section class="card balance-card" aria-label="This month">
          <div class="label">${ico('refresh', 16)}This month</div>
          <div class="metric">${sub ? esc(requestsText(sub.quota_remaining_usd)) : '0 requests'}</div>
          ${sub ? `<div class="share-bar meter" role="img" aria-label="${quotaPct}% of this month's quota left"><i data-share="${quotaPct}"></i></div>
          <div class="hint">of ${esc(approx(sub.monthly_quota_usd))} a month${sub.quota_resets_at ? `, resets ${esc(date(sub.quota_resets_at))}` : ''}</div>
          <div class="hint">Exact: ${esc(usd(sub.quota_remaining_usd))}</div>` : `<div class="hint">${quotaLeft > 0 ? esc(`Exact: ${usd(quotaLeft)}`) : 'No active plan'}</div>`}
        </section>
        <section class="card balance-card" aria-label="Extra usage">
          <div class="label">${ico('infinity', 16)}Extra usage</div>
          <div class="metric">${esc(requestsText(a.topup_remaining_usd))}</div>
          <div class="hint">${topupLeft > 0 ? 'Never expires. Used after your monthly quota.' : 'Top-ups never expire.'}</div>
          ${topupLeft > 0 ? `<div class="hint">Exact: ${esc(usd(a.topup_remaining_usd))}</div>` : ''}
        </section>
        <section class="card balance-card" aria-label="Plan">
          <div class="label">${ico('tag', 16)}Plan</div>
          <div class="metric">${sub ? esc(sub.plan_name || sub.plan_code) : 'None'}</div>
          <div class="hint">${sub ? `${sub.auto_renew ? 'Renews' : 'Ends'} ${esc(date(sub.expires_at))}` : 'Choose a plan to get a monthly quota.'}</div>
        </section>
      </div>
      ${subs.length > 1 ? `<div class="bill-section"><div class="section-head"><h3>All plans</h3></div>${subs.map(subLine).join('')}</div>` : ''}
      <p class="hint spent-line">Spent so far: ${esc(usd(a.billed_usd))} across all keys.</p>`;
  }
  return `${billingTabs()}<div class="bill-body">${body}</div>`;
}

/* Interaction wiring */

// Switches the billing sub-section in place and keeps the URL hash in sync.
export function showBilling(sub, focus) {
  const content = document.querySelector('#content');
  if (!session.billingData || !content || session.tab !== 'billing') return;
  session.billingSub = sub;
  history.pushState(null, '', hashFor('billing'));
  content.innerHTML = renderBilling();
  wire(content);
  if (focus) content.querySelector('[data-bsub][aria-selected=true]')?.focus();
  else window.scrollTo({ top: 0 });
}
