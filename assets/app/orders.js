// Crypto orders: the payment dialog, receipts and details.
import { api, endpoint } from './api.js';
import { checkout } from './checkout.js';
import {
  addrLine, contractCell, countdown, explorerHref, explorerLink, fromUnits, noteLabel, paymentUri,
} from './crypto.js';
import { copyBtn, notice } from './feedback.js';
import { count, date, DAY, esc, isPositive, nowSeconds, plural, shortId, usd, when } from './format.js';
import { accountLink, copyable, goButton } from './links.js';
import { methodLabel, monthsLabel, pill, planFacts, planInfo, planRequests, requestsText } from './plans.js';
import { qrSvg } from './qr.js';
import { load } from './shell.js';
import { session } from './state.js';
import { confirmModal, DASH, facts, metric, modal, shortHash, table, tip, wireCopies } from './ui.js';

function transfersTable(o) {
  const transfers = o.transfers || [];
  if (!transfers.length) return '';
  const quote = t => (o.quotes || []).find(q => q.asset === t.asset);
  return `<section class="detail-section"><h4>Transfers</h4>${table([
    ['Seen', r => when(r.seen_at)],
    ['Amount', r => { const q = quote(r); return q ? `<span class="num">${esc(fromUnits(r.amount_units, q.decimals))} ${esc(q.symbol)}</span><div class="hint">${esc(q.chain_name)}</div>` : DASH; }],
    ['Transaction', r => `<span class="contract">${copyable(r.transaction, 'Transaction hash', shortHash(r.transaction))}${explorerLink(r.explorer, 'tx', r.transaction)}</span>`],
    ['Status', r => r.status === 'confirmed' ? pill('Confirmed', 'ok') : pill('Detected', 'info')],
    ['Counted', r => r.status === 'confirmed' ? `<span class="num">${esc(usd(r.value_usd))}</span>` : DASH, 'end'],
    ['Note', r => r.note ? pill(noteLabel(r.note), 'warn') : ''],
  ], transfers)}</section>`;
}
const planOfOrder = o => {
  const known = session.planCatalog.plans.find(p => p.code === o.plan_code);
  return {
    code: o.plan_code, name: known?.name || o.plan_code, price_usd: o.price_usd,
    kind: o.kind || known?.kind || 'subscription', months: o.months ?? known?.months,
    monthly_quota_usd: known?.monthly_quota_usd, credit_usd: o.credit_usd ?? known?.credit_usd,
  };
};
// What an order gives, in words.
const orderGrant = (o, dollars = false) => {
  const i = planInfo(planOfOrder(o));
  if (dollars) return i.topup ? `${usd(i.credit)} of extra usage that never expires` : `${usd(i.quota)} of usage per month for ${monthsLabel(i.months)}`;
  return i.topup ? `${requestsText(i.credit)} of extra usage that never expires` : `${planRequests(i).main} over ${monthsLabel(i.months)}`;
};
// pending, confirming, underpaid, review, paid, expired, or failed.
function orderState(o) {
  if (o.status === 'paid') return 'paid';
  if (o.status === 'failed' || o.status === 'cancelled') return 'failed';
  const transfers = o.transfers || [];
  if (transfers.some(t => t.status === 'seen')) return 'confirming';
  const confirmed = transfers.filter(t => t.status === 'confirmed');
  if (confirmed.some(t => isPositive(t.value_usd))) return 'underpaid';
  if (confirmed.length) return 'review';
  return o.status === 'expired' ? 'expired' : 'pending';
}
const STATE_LABELS = { pending: 'Waiting', confirming: 'Confirming', paid: 'Paid', expired: 'Expired', failed: 'Failed', review: 'Needs review', underpaid: 'Partly paid' };
const STATE_TONES = { paid: 'ok', expired: 'warn', failed: 'danger', review: 'warn', underpaid: 'warn' };
function orderMessage(o, state, i) {
  const quotes = o.quotes || [];
  const seen = (o.transfers || []).find(t => t.status === 'seen');
  const confirmations = quotes.find(q => seen && q.chain === seen.chain)?.confirmations;
  const price = Number(o.price_usd), received = Number(o.received_usd);
  const tolerance = o.underpayment_tolerance_pct;
  const flagged = (o.transfers || []).find(t => t.note);
  switch (state) {
    case 'pending': return ['Waiting for your transfer', 'Send the amount shown below from your wallet or exchange. This window updates by itself.'];
    case 'confirming': return ['Payment detected', `The network has seen your transfer. Waiting for ${confirmations ? plural(confirmations, 'confirmation') : 'network confirmations'}. You can close this window: credit is added automatically.`];
    case 'underpaid': return ['Payment received, but it is not enough yet', `${usd(received)} of ${usd(price)} has been confirmed. Send the remaining ${usd(Math.max(0, price - received))} in any listed token to finish the order.${tolerance && Number(tolerance) > 0 ? ` Shortfalls up to ${tolerance}% are accepted.` : ''}${o.status === 'expired' ? ' The quote has expired: stablecoin transfers still count, native coin transfers need the operator.' : ''}`];
    case 'review': return ['A transfer needs review', `${flagged ? `${noteLabel(flagged.note)}. ` : ''}It was not counted towards this order. Contact the operator with the transaction hash shown below.`];
    case 'paid': return ['Payment confirmed', `${i.topup ? `${requestsText(i.credit)} of extra usage were added and never expire.` : `Your plan is active for ${monthsLabel(i.months)} with ${planRequests(i).main} in total.`}${received > price + 0.01 ? ` You sent ${usd(received)}: the purchase is applied once, so ask the operator about the extra ${usd(received - price)}.` : ''}`];
    case 'expired': return ['This quote expired', 'Quotes are valid for a limited time. If you already sent a stablecoin it is still counted once it confirms. Otherwise start a new payment to get fresh amounts.'];
    default: return ['Payment not completed', 'This order was cancelled or failed. Contact the operator if you already sent funds.'];
  }
}
function pickQuote(quotes, sel) {
  const stable = q => q.rate_usd === '1' ? 0 : 1;
  const chosen = quotes.find(q => q.asset === sel.asset && q.chain === sel.chain)
    || quotes.filter(q => q.chain === sel.chain).sort((a, b) => stable(a) - stable(b))[0]
    || quotes.slice().sort((a, b) => stable(a) - stable(b))[0];
  if (chosen) Object.assign(sel, { chain: chosen.chain, asset: chosen.asset });
  return chosen;
}
const RATE_NOTE = q => q.rate_usd === '1' ? `1 ${q.symbol} = ${usd(1)}` : `Quoted at ${usd(q.rate_usd)} per ${q.symbol}`;
function payDetails(o, q, sel, state) {
  const plan = planOfOrder(o);
  const tolerance = o.underpayment_tolerance_pct;
  const open = sel.details ?? state === 'review';
  const rows = [
    q && ['Token contract', contractCell(q.explorer, q.contract)],
    q && q.chain_id && ['Chain ID', esc(q.chain_id)],
    q && ['Rate', esc(RATE_NOTE(q))],
    q && q.confirmations && ['Confirmations', esc(plural(q.confirmations, 'confirmation'))],
    q && explorerHref(q.explorer, 'address', q.address) && ['Explorer', explorerLink(q.explorer, 'address', q.address, 'View address')],
    tolerance && Number(tolerance) > 0 && ['Tolerance', `Up to ${esc(tolerance)}% short`],
    o.expires_at && ['Quote expires', state === 'pending' ? `<span data-countdown="${esc(o.expires_at)}">${esc(countdown(o.expires_at - nowSeconds()))}</span> <span class="hint">${esc(date(o.expires_at))}</span>` : esc(date(o.expires_at))],
    ['Order ID', copyable(o.id, 'Order ID', shortId(o.id))],
  ];
  return `<details class="more pay-more" data-details${open ? ' open' : ''}><summary>Details</summary>
    ${facts(rows)}
    <h4 class="sub-head">Order</h4>${planFacts(plan, { paidAt: o.paid_at })}
    ${transfersTable(o)}
  </details>`;
}
const payPick = (attr, label, options, value) => options.length > 1
  ? `<select ${attr} aria-label="${esc(label)}">${options.map(([v, text]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select>`
  : `<span class="pay-chip">${esc(options[0]?.[1] || '')}</span>`;
function payScreen(o, q, sel, state, quotes, pill_) {
  const request = sel.qr === 'link' && Boolean(q.chain_id);
  const content = request ? paymentUri(q) : q.address;
  const networks = [...new Map(quotes.map(x => [x.chain, x.chain_name]))];
  const tokens = quotes.filter(x => x.chain === q.chain).map(x => [x.asset, x.symbol]);
  const editable = state === 'pending';
  const picks = editable
    ? `${payPick('data-pick-chain', 'Network', networks, q.chain)}${payPick('data-pick-asset', 'Token', tokens, q.asset)}`
    : `<span class="pay-chip">${esc(q.chain_name)}</span><span class="pay-chip">${esc(q.symbol)}</span>`;
  return `<div class="pay-top">${pill_}</div>
    <div class="pay-amount-line"><span class="pay-num">${esc(q.amount)}</span><span class="pay-sym">${esc(q.symbol)}</span>${copyBtn(q.amount, `${q.symbol} amount`)}</div>
    <div class="pay-picks">${picks}</div>
    <div class="pay-qr">
      <div class="qr-frame" data-qr-box data-qr-content="${esc(content)}">${qrSvg(content, request ? `QR code to pay ${q.amount} ${q.symbol} on ${q.chain_name}` : `QR code of the ${q.chain_name} address`) || qrSvg(q.address)}</div>
      ${q.chain_id ? `<div class="seg" role="group" aria-label="QR code contents"><button type="button" data-qr="link" aria-pressed="${sel.qr === 'link'}">Payment request</button><button type="button" data-qr="address" aria-pressed="${sel.qr === 'address'}">Address only</button>${tip(request ? 'The QR code carries the network, token, and amount. Wallets that support payment requests fill them in.' : 'The QR code carries the address only. Enter the amount yourself.')}</div>` : ''}
    </div>
    ${addrLine(q.address, `${q.chain_name} address`)}
    <p class="hint pay-warn">Send only ${esc(q.symbol)} on ${esc(q.chain_name)}.</p>`;
}
function cryptoView(o, sel) {
  const state = orderState(o);
  const plan = planOfOrder(o);
  const [title, text] = orderMessage(o, state, planInfo(plan));
  // After a partial payment, every quote shrinks to what is still owed.
  const price = Math.round(Number(o.price_usd) * 1e6), owed = Math.max(0, price - Math.round(Number(o.received_usd) * 1e6));
  const quotes = (o.quotes || []).map(x => {
    if (state !== 'underpaid' || price <= 0) return x;
    const units = (BigInt(x.amount_units) * BigInt(owed) + BigInt(price) - 1n) / BigInt(price) || 1n;
    return { ...x, amount_units: units.toString(), amount: fromUnits(units.toString(), x.decimals) };
  });
  const open = quotes.length && !['paid', 'failed', 'expired', 'review'].includes(state);
  // Start on the network and token of the latest transfer, when there is one.
  const latest = (o.transfers || []).at(-1);
  if (latest && !sel.chain) Object.assign(sel, { chain: latest.chain, asset: latest.asset });
  const q = open ? pickQuote(quotes, sel) : null;
  const tone = STATE_TONES[state] || 'info';
  const status = `<span class="pay-status" role="status">${pill(STATE_LABELS[state] || state, tone)}</span>`;
  // Essential outcomes stay visible. A plain wait needs no sentence at all.
  const note = ['pending', 'confirming'].includes(state) ? '' : `<div class="pay-note tone-${tone}"><strong>${esc(title)}</strong><span>${esc(text)}</span></div>`;
  let main, actions;
  if (q) {
    main = `${payScreen(o, q, sel, state, quotes, status)}${note}`;
    actions = `<button type="button" class="primary" data-pay-done>${state === 'pending' ? 'Done' : 'Close'}</button>`;
  } else {
    main = `<div class="pay-top">${status}</div>${note}`;
    actions = state === 'paid' ? '<button type="button" class="primary" data-pay-done>Done</button>'
      : state === 'expired' || state === 'failed' ? '<button type="button" class="primary" data-pay-again>Start a new payment</button>'
      : '<button type="button" class="primary" data-pay-done>Close</button>';
  }
  return `<div class="pay-screen">${main}${payDetails(o, q, sel, state)}<div class="actions sticky-actions">${actions}</div></div>`;
}
// Shows a crypto order in a dialog and keeps it fresh until it settles. Polling
// backs off after errors and stops when the dialog closes or the order is final.
export function runOrder(d, initial) {
  const box = d.querySelector('[data-pay]');
  const sel = { chain: '', asset: '', qr: 'link', details: undefined };
  const control = new AbortController();
  let order = initial, timer, clock, failures = 0, focus = '';
  const signature = o => JSON.stringify([o.status, o.received_usd, (o.transfers || []).map(t => [t.id, t.status, t.value_usd, t.note])]);
  const final = () => ['paid', 'failed', 'cancelled'].includes(order.status) || (order.status === 'expired' && !(order.transfers || []).length);
  const tick = () => {
    const el = box.querySelector('[data-countdown]');
    if (!el) return;
    const left = Number(el.dataset.countdown) - nowSeconds();
    el.textContent = countdown(left);
    if (left <= 0 && !el.dataset.expired) {
      el.dataset.expired = '1';
      clearTimeout(timer);
      poll();
    }
  };
  const draw = () => {
    box.innerHTML = cryptoView(order, sel);
    wireCopies(box);
    box.querySelector('[data-pay-done]')?.addEventListener('click', () => {
      if (order.status !== 'paid' && order.status !== 'expired' && order.status !== 'failed') notice('Your purchase applies once the payment is confirmed.');
      d.close();
    });
    box.querySelector('[data-pay-cancel]')?.addEventListener('click', () => d.close());
    box.querySelector('[data-pay-again]')?.addEventListener('click', () => {
      const plan = session.planCatalog.plans.find(p => p.code === order.plan_code);
      d.close();
      if (plan) checkout(plan, session.planCatalog.methods);
    });
    box.querySelector('[data-details]')?.addEventListener('toggle', e => { sel.details = e.target.open; });
    const choose = (attr, event, apply) => box.querySelectorAll(`[${attr}]`).forEach(b => b.addEventListener(event, () => {
      // A button's .value is an empty string, so read the attribute instead.
      apply(b.getAttribute(attr));
      focus = `[${attr}="${CSS.escape(b.getAttribute(attr))}"]`;
      draw();
    }));
    box.querySelectorAll('select[data-pick-chain]').forEach(b => b.addEventListener('change', () => { Object.assign(sel, { chain: b.value, asset: '' }); focus = '[data-pick-chain]'; draw(); }));
    box.querySelectorAll('select[data-pick-asset]').forEach(b => b.addEventListener('change', () => { sel.asset = b.value; focus = '[data-pick-asset]'; draw(); }));
    choose('data-qr', 'click', mode => { sel.qr = mode; });
    if (focus) box.querySelector(focus)?.focus();
    focus = '';
    tick();
  };
  const schedule = () => {
    clearTimeout(timer);
    if (d.open && !final()) timer = setTimeout(poll, Math.min(60_000, 5_000 * 2 ** failures));
  };
  async function poll() {
    if (!d.open) return;
    try {
      const next = await api(`/v1/account/payments/${encodeURIComponent(order.id)}`, 'GET', undefined, { signal: control.signal });
      failures = 0;
      const changed = signature(next) !== signature(order);
      const wasPaid = order.status === 'paid';
      order = next;
      if (changed) draw();
      if (order.status === 'paid' && !wasPaid) {
        notice('Payment confirmed');
        if (session.tab === 'billing') load();
      }
    } catch (e) {
      if (e.name === 'AbortError') return;
      failures = Math.min(failures + 1, 4);
    }
    schedule();
  }
  draw();
  clock = setInterval(tick, 1000);
  schedule();
  d.addEventListener('close', () => {
    control.abort();
    clearTimeout(timer);
    clearInterval(clock);
  });
}
export function cryptoOrder(initial) {
  modal('Pay with crypto', '<div data-pay></div>', d => runOrder(d, initial), 'narrow sheet');
}
// A customer's view of one of their payments, card or crypto.
export async function receiptModal(id) {
  const o = await api(`/v1/account/payments/${encodeURIComponent(id)}`);
  const plan = planOfOrder(o);
  const payable = o.method === 'crypto' && o.status === 'pending';
  modal(`Payment ${shortId(o.id)}`, `
    <div class="tiles">
      ${metric('Price', usd(o.price_usd), `${esc(plan.name)}, ${esc(methodLabel(o.method))}`)}
      ${metric('Received', usd(o.received_usd), o.status === 'paid' ? 'Applied to your account' : 'Counted so far')}
      ${metric('Status', pill(o.refunded_at ? 'refunded' : o.status), o.refunded_at ? `Refunded ${esc(date(o.refunded_at))}` : o.paid_at ? `Paid ${esc(date(o.paid_at))}` : o.expires_at && o.status !== 'paid' ? `Quote ${o.status === 'expired' ? 'expired' : 'expires'} ${esc(date(o.expires_at))}` : `Created ${esc(date(o.created_at))}`, { html: true })}
    </div>
    <section class="detail-section"><h4>Receipt</h4>${facts([
      ['Payment ID', copyable(o.id, 'Payment ID')],
      ['Plan', esc(plan.name)],
      ['Method', esc(methodLabel(o.method))],
      ['Created', esc(date(o.created_at))],
      o.paid_at && ['Paid', esc(date(o.paid_at))],
      ['Includes', esc(orderGrant(o))],
      o.platform && ['Store', esc(methodLabel(o.method))],
      o.refunded_at && ['Refunded', esc(date(o.refunded_at))],
      o.kind !== 'topup' && o.paid_at && o.months && ['Prepaid until', esc(date(o.paid_at + o.months * 30.4 * DAY))],
    ])}</section>
    ${transfersTable(o)}
    ${payable ? '<div class="actions"><button type="button" class="primary" data-continue>Continue payment</button></div>' : ''}`, d => {
    wireCopies(d);
    d.querySelector('[data-continue]')?.addEventListener('click', () => {
      d.close();
      cryptoOrder(o);
    });
  }, 'wide');
}
export async function paymentDetails(id) {
  const o = await api(endpoint(`payments/${encodeURIComponent(id)}`));
  const payable = o.status === 'pending' || o.status === 'expired';
  modal(`Payment ${shortId(o.id)}`, `
    <div class="tiles">
      ${metric('Price', usd(o.price_usd), `${esc(o.plan_code)}, ${esc(methodLabel(o.method))}`)}
      ${metric('Received', usd(o.received_usd), `Grants ${esc(orderGrant(o, true))}`)}
      ${metric('Status', pill(o.refunded_at ? 'refunded' : o.status), o.refunded_at ? `Refunded ${esc(date(o.refunded_at))}` : o.paid_at ? `Paid ${esc(date(o.paid_at))}${o.paid_by ? ` by ${esc(o.paid_by)}` : ''}` : `Created ${esc(date(o.created_at))}`, { html: true })}
    </div>
    <section class="detail-section"><h4>Order</h4>${facts([
      ['Order ID', copyable(o.id, 'Order ID')],
      ['Account', `${accountLink(o.account_id)} ${goButton('Account payments', 'payments', { account: o.account_id }, 'link')}`],
      ['Created', esc(date(o.created_at))],
      o.expires_at && ['Quote expires', esc(date(o.expires_at))],
    ])}</section>
    ${(o.quotes || []).length ? `<section class="detail-section"><h4>Quotes</h4>${table([
      ['Asset', q => `<strong>${esc(q.symbol)}</strong><div class="hint">${esc(q.chain_name)}</div>`],
      ['Amount', q => `<span class="num">${esc(q.amount)}</span>`],
      ['Rate', q => esc(usd(q.rate_usd))],
      ['Address', q => copyable(q.address, 'Address', shortHash(q.address))],
    ], o.quotes)}</section>` : ''}
    ${transfersTable(o)}
    ${payable ? `<div class="callout warn"><p>Use after verifying a late, underpaid, or otherwise flagged payment by hand. Credit is granted once.</p><div class="actions"><button type="button" class="primary" data-complete>Mark as paid and grant credit</button></div></div>` : ''}`, d => {
    wireCopies(d);
    d.querySelector('[data-complete]')?.addEventListener('click', async e => {
      if (!(await confirmModal('Complete payment?', 'Grant this order\'s plan or top-up to the account now?', 'Grant order'))) return;
      e.target.disabled = true;
      try {
        await api(endpoint(`payments/${encodeURIComponent(id)}/complete`), 'POST', {});
        d.close();
        notice('Payment completed');
        await load();
      } catch (err) {
        notice(err.message, true);
        e.target.disabled = false;
      }
    });
  }, 'wide');
}
export async function payroofSetup() {
  const s = await api(endpoint('payroof'));
  const yes = v => v ? pill('configured', 'ok') : pill('missing', 'warn');
  modal('Crypto payments (Payroof)', `
    <p class="muted">Configure <code>payroof.api_url</code>, <code>payroof.project</code> and <code>payroof.token</code> in Settings, then register the webhook so confirmed transfers complete orders automatically.</p>
    ${facts([
      ['Status', s.enabled ? pill('enabled', 'ok') : pill('disabled', 'warn')],
      ['Server', s.api_url ? `<code>${esc(s.api_url)}</code>` : pill('missing', 'warn')],
      ['Project', s.project ? `<code>${esc(s.project)}</code>` : pill('missing', 'warn')],
      ['Project token', yes(s.token_configured)],
      ['Webhook secret', yes(s.webhook_secret_configured)],
      ['Webhook URL', `${copyable(s.webhook_url, 'Webhook URL')} ${s.webhook_registered ? pill('registered', 'ok') : pill('not registered', 'warn')}`],
    ])}
    ${s.project_error ? `<div class="callout danger"><p>${esc(s.project_error)}</p></div>` : ''}
    ${s.webhooks_error ? `<p class="hint">Webhooks: ${esc(s.webhooks_error)}</p>` : ''}
    ${(s.chains || []).length ? `<section class="detail-section"><h4>Watched networks</h4>${table([
      ['Network', c => `<strong>${esc(c.name)}</strong><div class="hint"><code>${esc(c.id)}</code></div>`],
      ['Assets', c => esc((c.assets || []).map(x => x.symbol).join(', ')), 'wrap'],
      ['Confirmations', c => `<span class="num">${count(c.confirmations)}</span>`, 'end'],
    ], s.chains)}</section>` : ''}
    <div class="actions section"><button type="button" class="primary" data-register${s.project && s.token_configured ? '' : ' disabled'}>Register webhook</button></div>
    <p class="field-help">Registering subscribes the webhook URL to seen and confirmed events and stores the returned signing secret. Payroof only delivers to public HTTPS URLs.</p>`, d => {
    wireCopies(d);
    d.querySelector('[data-register]').onclick = async e => {
      e.target.disabled = true;
      try {
        const v = await api(endpoint('payroof/webhook'), 'POST', {});
        notice(v.notice);
        d.close();
        payroofSetup();
      } catch (err) {
        notice(err.message, true);
        e.target.disabled = false;
      }
    };
  }, 'wide');
}
