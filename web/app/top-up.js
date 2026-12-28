// Standing stablecoin top-up address.
import { addrLine, contractCell, explorerLink, joinOr, noteLabel } from './crypto.js';
import { date, esc, isPositive, plural, usd, when } from './format.js';
import { copyable } from './links.js';
import { pill } from './plans.js';
import { qrSvg } from './qr.js';
import { session } from './state.js';
import { alertBox, DASH, facts, modal, shortHash, table, wireCopies } from './ui.js';

/* Stablecoin top-up
   Standing per-account addresses. The server lists, per network, the address and
   the tokens it credits 1:1. Anything else sent there is recorded, not credited. */
let topUpState = { data: null, chain: '' };
const DEPOSIT_STATES = { confirming: ['Confirming', 'info'], credited: ['Credited', 'ok'], not_credited: ['Not credited', 'warn'] };
export function depositsTable(rows) {
  return table([
    ['Seen', r => when(r.seen_at)],
    ['Network', r => esc(r.chain_name || r.chain)],
    ['Amount', r => r.amount ? `<span class="num">${esc(r.amount)} ${esc(r.symbol)}</span>` : DASH, 'end'],
    ['Status', r => { const [label, tone] = DEPOSIT_STATES[r.state] || [r.state, 'muted']; return `${pill(label, tone)}${r.note ? `<div class="hint">${esc(noteLabel(r.note))}</div>` : ''}`; }],
    ['Credited', r => isPositive(r.credited_usd) ? `<span class="num">${esc(usd(r.credited_usd))}</span>` : DASH, 'end'],
    ['Transaction', r => `<span class="contract">${copyable(r.transaction, 'Transaction hash', shortHash(r.transaction))}${explorerLink(r.explorer, 'tx', r.transaction)}</span>`],
  ], rows, { empty: ['No deposits yet', 'Transfers to your address show up here as soon as the network reports them.'] });
}
function netPanel(n, t) {
  const symbols = [...new Set(n.tokens.map(x => x.symbol))];
  const minimum = n.min_deposit_usd ? `${usd(n.min_deposit_usd)} per transfer` : 'None enforced. You pay the network fee, so very small transfers are rarely worth sending.';
  const timing = [
    n.confirmations ? `${plural(n.confirmations, 'confirmation')}` : null,
    n.eta_minutes ? `usually about ${plural(n.eta_minutes, 'minute')}` : null,
  ].filter(Boolean).join(', ');
  return `<p class="send-line">Send <strong>${esc(joinOr(symbols))}</strong> on <strong>${esc(n.chain_name)}</strong>.</p>
    <div class="addr-main">
      <div class="qr-box">${qrSvg(n.address, `QR code of your ${n.chain_name} deposit address`)}</div>
      <div class="addr-body">
        <div class="label">Your ${esc(n.chain_name)} deposit address</div>
        ${addrLine(n.address, `${n.chain_name} address`)}
      </div>
    </div>
    ${alertBox('warn', `Send only ${joinOr(symbols)} on ${n.chain_name}`, 'Other tokens or networks can be lost.')}
    <details class="more"><summary>Details</summary>
      ${facts([
        ['Network', `${esc(n.chain_name)}${n.chain_id ? ` <span class="hint">chain ID ${esc(n.chain_id)}</span>` : ''}`],
        ['Address', `The address is personal to your account${t.watch_until ? `. Send by ${esc(date(t.watch_until))} or open this page again: an address that was never paid can change. ` : ' and does not change. '}${explorerLink(n.explorer, 'address', n.address, 'View on explorer')}`],
        ['Credit', `Each accepted token is credited 1:1 in USD (1 ${esc(symbols[0] || 'USDC')} = ${esc(usd(1))}), once the network confirms it. Native coins and any other token are recorded but not credited.`],
        timing && ['Credited after', esc(timing)],
        ['Minimum', esc(minimum)],
      ])}
      <h4 class="sub-head">Accepted tokens</h4>
      ${table([
        ['Token', x => `<div class="model-cell"><strong>${esc(x.symbol)}</strong>${x.name && x.name !== x.symbol ? `<span class="hint">${esc(x.name)}</span>` : ''}</div>`],
        ['Contract address', x => contractCell(n.explorer, x.contract), 'wrap'],
        ['Decimals', x => `<span class="num">${esc(x.decimals)}</span>`, 'end'],
        ['Credited as', x => esc(x.credit)],
      ], n.tokens)}
      <h4 class="sub-head">Recent deposits</h4>
      ${depositsTable(t.recent || [])}
    </details>`;
}
// The stablecoin top-up lives in a dialog, opened from the Add credit section.
function topUpModal() {
  const t = session.billingData?.v?.top_up;
  if (!t?.networks?.length) return;
  if (!t.networks.some(n => n.chain === topUpState.chain)) topUpState.chain = t.networks[0].chain;
  modal('Top up with stablecoins', `<div data-topup>
    ${t.networks.length > 1 ? `<div class="net-tabs" role="tablist" aria-label="Network">${t.networks.map(n => `<button type="button" role="tab" data-net="${esc(n.chain)}" aria-selected="${n.chain === topUpState.chain}" aria-controls="net-panel" tabindex="${n.chain === topUpState.chain ? 0 : -1}">${esc(n.chain_name)}</button>`).join('')}</div>` : ''}
    <div id="net-panel" role="tabpanel" data-net-panel>${netPanel(t.networks.find(n => n.chain === topUpState.chain), t)}</div>
  </div>`, d => {
    wireCopies(d);
    const tabs = [...d.querySelectorAll('[data-net]')];
    const select = (chain, focus) => {
      topUpState.chain = chain;
      const panel = d.querySelector('[data-net-panel]');
      const open = panel.querySelector('details')?.open;
      tabs.forEach(b => {
        b.setAttribute('aria-selected', String(b.dataset.net === chain));
        b.tabIndex = b.dataset.net === chain ? 0 : -1;
        if (focus && b.dataset.net === chain) b.focus();
      });
      panel.innerHTML = netPanel(t.networks.find(n => n.chain === chain), t);
      if (open) panel.querySelector('details').open = true;
      wireCopies(panel);
    };
    tabs.forEach((b, i) => {
      b.onclick = () => select(b.dataset.net);
      b.onkeydown = e => {
        const target = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
        if (target === undefined) return;
        e.preventDefault();
        select(tabs[(target + tabs.length) % tabs.length].dataset.net, true);
      };
    });
  }, 'wide sheet');
}
export function wireTopUp(root) {
  root.querySelectorAll('[data-topup-open]').forEach(b => b.onclick = topUpModal);
}
