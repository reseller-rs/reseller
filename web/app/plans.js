// Plan facts, request estimates, status labels, and plan cards.
import { day, DAY, esc, isPositive, nowSeconds } from './format.js';
import { ico } from './icons.js';
import { brand } from './state.js';
import { emptyState, facts, tip } from './ui.js';

/* Request counts
   Customers see approximate requests, not dollars of usage. The server sends the
   typical billed cost of one request (branding.request_estimate_usd, refreshed by
   /v1/plans and /v1/account). All rounding happens in roundRequests() so every
   screen shows the same numbers. */
let requestEstimate = Number(brand.request_estimate_usd) > 0 ? Number(brand.request_estimate_usd) : 0.001;
export const setRequestEstimate = v => { if (Number(v) > 0) requestEstimate = Number(v); };
// From 10,000 up, round to the nearest `step` (10,000 for a whole paid term,
// 1,000 for monthly figures and balances). Below 10,000, keep 2 significant digits.
function roundRequests(n, step = 1000) {
  if (!(n > 0)) return 0;
  return n >= 10000 ? Math.round(n / step) * step : Number(n.toPrecision(2));
}
// Requests that a USD amount buys, spread over `months` (1 for a single month).
const requestsFor = (amount, { months = 1, step = months > 1 ? 10000 : 1000 } = {}) => roundRequests(Number(amount || 0) * months / requestEstimate, step);
const formatApprox = n => n === 0 ? '0' : n < 1 ? '<1' : `~${n.toLocaleString('en-US')}`;
// "~20,000" for a USD amount, "0" when nothing is left.
export const approx = (amount, options) => formatApprox(requestsFor(amount, options));
// "~100 requests", "~1 request", "0 requests".
export const requestsText = (amount, options) => {
  const n = requestsFor(amount, options);
  return n === 0 ? '0 requests' : n < 1 ? 'less than 1 request' : `~${n.toLocaleString('en-US')} request${n === 1 ? '' : 's'}`;
};
// Requests for a whole paid term plus an honest monthly line, because the quota
// does not carry over. Example with 0.001 per request: $17 a month for 6 months
// gives "~100,000 requests" and "Quota resets monthly, up to ~17,000 a month".
export function planRequests(i) {
  if (i.topup) return { main: `${requestsText(i.credit)} of extra usage`, sub: 'Never expires and is used after your monthly quota', short: formatApprox(requestsFor(i.credit)) };
  const total = requestsFor(i.quota, { months: i.months });
  const monthly = requestsFor(i.quota);
  return {
    main: `${requestsText(i.quota, { months: i.months })}`,
    sub: i.months > 1 ? `Quota resets monthly, up to ${formatApprox(monthly)} a month` : 'Unused quota does not carry over',
    short: formatApprox(total),
    monthly: formatApprox(monthly),
    total,
  };
}
export const ESTIMATE_NOTE = 'Request counts are estimates for typical requests. Long prompts and outputs use more.';
export const estimateNote = () => `<p class="estimate-note"><span>Counts are estimates</span>${tip(ESTIMATE_NOTE)}</p>`;
/* Plan maths
   Everything shown about a plan is derived from the API values (price, credit,
   duration), so operators can change the catalog without touching this file. */
// Whole dollars drop the cents ($12), other amounts keep two ($16.67).
export const usdShort = n => {
  const r = Math.round(Number(n) * 100) / 100;
  return `$${Number.isInteger(r) ? r.toLocaleString() : r.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
// Subscriptions have a monthly quota that resets. Top-ups are extra usage that never expires.
export function planInfo(p) {
  const price = Number(p.price_usd);
  const topup = p.kind === 'topup';
  const months = topup ? 0 : Math.max(1, Number(p.months) || 1);
  const quota = topup ? 0 : Number(p.monthly_quota_usd || 0);
  const credit = topup ? Number(p.credit_usd || 0) : 0;
  return {
    price, topup, months, quota, credit,
    perMonth: topup ? price : price / months,
    ratio: price > 0 ? (topup ? credit / price : (quota * months) / price) : 0,
  };
}
export const monthsLabel = n => n === 1 ? '1 month' : `${n} months`;
export const billedLine = i => i.topup ? `${usdShort(i.price)} one-time` : i.price <= 0 ? 'No charge' : `${usdShort(i.price)} for ${monthsLabel(i.months)}`;
export const perMonthLabel = i => i.price <= 0 ? 'Free' : usdShort(i.perMonth);
export const planTitle = p => p.kind === 'topup' ? `${p.name}: ${usdShort(p.credit_usd)} never expires` : `${p.name}: ${usdShort(p.monthly_quota_usd)}/month quota for ${monthsLabel(Math.max(1, Number(p.months) || 1))}`;
// Best value: most usage per dollar paid, ties go to the longest plan. Shown only
// when subscriptions actually differ. "Most flexible" marks the one-month plan.
export function planBadges(plans) {
  const badges = new Map();
  const subs = plans.filter(p => p.kind !== 'topup');
  if (subs.length < 2) return badges;
  const key = p => Math.round(planInfo(p).ratio * 1e6);
  const ranked = subs.slice().sort((a, b) => key(b) - key(a) || b.months - a.months);
  if (key(ranked[0]) > key(ranked[ranked.length - 1])) badges.set(ranked[0].code, 'Best value');
  const monthly = subs.find(p => planInfo(p).months === 1 && !badges.has(p.code));
  if (monthly) badges.set(monthly.code, 'Most flexible');
  return badges;
}
export const bestCode = plans => [...planBadges(plans)].find(([, label]) => label === 'Best value')?.[0];
const TONES = new Map(Object.entries({ active: 'ok', paid: 'ok', available: 'ok', completed: 'ok', confirmed: 'ok', blocked: 'warn', suspended: 'warn', expired: 'warn', late: 'warn', pending: 'info', redeemed: 'info', seen: 'info', revoked: 'danger', failed: 'danger', cancelled: 'danger', 'used up': 'muted', refunded: 'warn' }));
const METHOD_LABELS = { stripe: 'Card', crypto: 'Crypto', app_store: 'App Store', google_play: 'Google Play' };
export const methodLabel = m => METHOD_LABELS[m] || m;
export const KIND_LABELS = { llm: 'Text', tts: 'Speech', stt: 'Transcription', image: 'Image' };
export const kindLabel = k => KIND_LABELS[k] || k || '-';
const SOURCE_LABELS = { purchase: 'Purchase', admin: 'Operator grant', refund: 'Refund', subscription: 'Plan quota', topup: 'Top-up' };
const sourceLabel = s => SOURCE_LABELS[s] || s;
const SOURCE_ICONS = { purchase: 'card', admin: 'shield', refund: 'refresh', subscription: 'calendar', topup: 'plus' };
export const sourceCell = s => `<span class="source">${ico(SOURCE_ICONS[s] || 'wallet')}<span>${esc(sourceLabel(s))}</span></span>`;
export const pill = (value, tone) => `<span class="pill tone-${tone || TONES.get(String(value).toLowerCase()) || 'muted'}">${esc(value)}</span>`;
export const requestPill = r => !r.finished ? pill('In progress', 'info') : r.status >= 400 ? pill(r.status, 'danger') : pill(r.status, 'ok');
export const lotState = c => c.expires_at && c.expires_at < nowSeconds() ? 'expired' : isPositive(c.remaining_usd) ? 'active' : 'used up';
const KEY_NAMES = [
  'My application', 'Production', 'Staging', 'Development', 'Mobile app',
  'Backend service', 'Data pipeline', 'Chat assistant', 'Automation', 'Playground',
  'Local tests', 'CI pipeline', 'Agent runtime', 'Voice demo', 'Translation service',
  'Analytics', 'Internal tools', 'Sandbox', 'Batch jobs', 'Scheduled tasks',
];
export const suggestedName = () => KEY_NAMES[Math.floor(Math.random() * KEY_NAMES.length)];

const CHECK = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
function planCard(p, badges, cta) {
  const i = planInfo(p);
  const r = planRequests(i);
  const badge = badges.get(p.code);
  const featured = badge === 'Best value';
  return `<article class="card plan-card${featured ? ' featured' : ''}" aria-label="${esc(p.name)} ${p.kind === 'topup' ? 'top-up' : 'plan'}">
    <div class="plan-top"><h3 class="plan-name">${esc(p.name)}</h3>${badge ? `<span class="plan-flag${featured ? '' : ' soft'}">${esc(badge)}</span>` : ''}</div>
    <div class="plan-price"><span class="plan-amount">${esc(i.topup ? usdShort(i.price) : perMonthLabel(i))}</span>${!i.topup && i.price > 0 ? '<span class="plan-unit">/mo</span>' : ''}</div>
    <div class="plan-billed">${esc(billedLine(i))}</div>
    <ul class="plan-features">${i.topup
      ? `<li>${ico('zap')}<span><strong>${esc(r.main)}</strong><small>${esc(r.sub)}</small></span></li>
      <li>${ico('infinity')}<span>Carries over, no deadline</span></li>`
      : `<li>${ico('zap')}<span><strong>${esc(r.main)}</strong><small>${esc(r.sub)}</small></span></li>
      <li>${ico('calendar')}<span>${esc(monthsLabel(i.months))} prepaid, no auto-renewal</span></li>`}</ul>
    <p class="plan-desc">${esc(p.description || (i.topup ? 'Extra usage that never expires.' : 'Monthly usage quota.'))}</p>
    <div class="plan-cta">${cta || `<a class="button${featured ? ' primary' : ''}" href="/workspace/#billing/add">${p.kind === 'topup' ? 'Add top-up' : 'Choose plan'}</a>`}</div>
  </article>`;
}
export function planFaq(plans, methods, deposits = false) {
  const topups = plans.some(p => p.kind === 'topup');
  const extra = [topups && 'add a top-up', deposits && 'send stablecoins to your deposit address', 'redeem a code'].filter(Boolean).join(', ');
  const faq = [
    ['How does the monthly quota work?', 'A plan gives you a quota of usage each month. Each request is priced from its usage (tokens, characters, audio seconds, or images) and counted against the quota. The quota resets every month and unused quota does not carry over. Every key on your account shares it.'],
    ['How many requests do I get?', 'Plans show the approximate number of requests for the whole term, based on a typical request. Short requests use less of your quota and long prompts or outputs use more, so the real count varies.'],
    ['What happens when my quota runs out?', `Requests stop with a 402 insufficient_quota error that explains your options. Wait for the quota to reset, or ${extra}, and calls work again right away.`],
    topups && ['Do top-ups expire?', 'No. A top-up is extra usage that never expires and carries over. Your monthly quota is used first, then your top-up balance.'],
    (topups || deposits) && ['Can I add usage without a plan?', deposits
      ? `Yes. ${topups ? 'Buy a top-up, or open' : 'Open'} Billing in your workspace and send stablecoins to your personal deposit address. Any amount you send is added as usage that never expires.`
      : 'Yes. Buy a top-up, or ask the operator for a code.'],
  ].filter(Boolean);
  return `<div class="faq" role="list">${faq.map(([q, a]) => `<details role="listitem"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div>`;
}
const methodNames = methods => [methods.includes('stripe') && 'card', methods.includes('crypto') && 'crypto'].filter(Boolean);
// Plan grid, reassurance row, and a short FAQ. `cta(plan)` renders each button.
export function pricingSection(plans, methods = [], cta, { faq = true, deposits = false } = {}) {
  if (!plans.length) return emptyState('No plans yet', 'An operator has not published any plans.');
  const badges = planBadges(plans);
  const paid = methodNames(methods);
  const assurances = [
    'Monthly quota resets each month',
    paid.length ? `Pay by ${paid.join(' or ')}` : 'Redeem a code from the operator',
    'Card and crypto plans are prepaid and do not auto-renew',
    plans.some(p => p.kind === 'topup') && 'Top-ups never expire and are used after the quota',
  ].filter(Boolean);
  return `<div class="plans pricing" data-count="${plans.length}">${plans.map(p => planCard(p, badges, cta?.(p))).join('')}</div>
    <ul class="assurance">${assurances.map(a => `<li>${CHECK}${esc(a)}</li>`).join('')}</ul>
    ${estimateNote()}
    ${faq ? planFaq(plans, methods, deposits) : ''}`;
}
// Compact plan facts shared by checkout and the payment dialog.
export function planFacts(p, { paidAt } = {}) {
  const i = planInfo(p);
  return facts(i.topup ? [
    ['Top-up', `<strong>${esc(p.name || p.code)}</strong>`],
    ['Total today', `<strong>${esc(usdShort(i.price))}</strong> <span class="muted">one-time</span>`],
    ['Extra requests', `<strong>${esc(planRequests(i).short)}</strong> <span class="muted">never expire</span>`],
  ] : [
    ['Plan', `<strong>${esc(p.name || p.code)}</strong>`],
    ['Per month', esc(perMonthLabel(i))],
    ['Total today', `<strong>${esc(usdShort(i.price))}</strong> <span class="muted">${esc(monthsLabel(i.months))}, prepaid</span>`],
    ['Requests in total', `<strong>${esc(planRequests(i).short)}</strong> <span class="muted">${esc(planRequests(i).sub)}</span>`],
    ['Term', esc(`${monthsLabel(i.months)}, until ${day((paidAt || nowSeconds()) + i.months * 30.4 * DAY, { dateStyle: 'medium' })}`)],
  ]);
}
