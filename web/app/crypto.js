// Crypto amounts, addresses and explorer links.
import { copyBtn } from './feedback.js';
import { esc } from './format.js';
import { ico } from './icons.js';
import { copyable } from './links.js';
import { shortHash } from './ui.js';

export const joinOr = names => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
export function explorerHref(links, kind, value) {
  const template = links?.[kind];
  if (!template || !value) return '';
  try {
    const url = new URL(template.replace(`{${kind}}`, encodeURIComponent(value)));
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}
export function explorerLink(links, kind, value, label = 'View on explorer') {
  const href = explorerHref(links, kind, value);
  return href ? `<a class="icon-btn ghost" data-tip="${esc(label)}" aria-label="${esc(`${label} on ${links.name || 'explorer'} (opens in a new tab)`)}" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${ico('external')}</a>` : '';
}
// Base units to a decimal string, without floating point: ("19990000", 6) is "19.99".
export function fromUnits(units, decimals) {
  try {
    const digits = BigInt(units).toString().padStart(decimals + 1, '0');
    const whole = digits.slice(0, digits.length - decimals);
    const frac = digits.slice(digits.length - decimals).replace(/0+$/, '');
    return frac ? `${whole}.${frac}` : whole;
  } catch {
    return String(units);
  }
}
// EIP-681 payment request that wallets can scan: a token transfer, or a native
// coin transfer. Without a chain id there is nothing to encode but the address.
export function paymentUri(q) {
  if (!q.chain_id) return q.address;
  return q.contract
    ? `ethereum:${q.contract}@${q.chain_id}/transfer?address=${q.address}&uint256=${q.amount_units}`
    : `ethereum:${q.address}@${q.chain_id}?value=${q.amount_units}`;
}
// An address on one line, with an icon button that copies it. Narrow screens show the short form.
export const addrLine = (address, label) => `<div class="addr-line"><code class="addr-full" title="${esc(address)}">${esc(address)}</code><code class="addr-short" aria-hidden="true">${esc(shortHash(address))}</code>${copyBtn(address, label)}</div>`;
export const contractCell = (links, contract) => contract
  ? `<span class="contract">${copyable(contract, 'Contract address', shortHash(contract))}${explorerLink(links, 'token', contract)}</span>`
  : '<span class="muted">Native coin, no contract</span>';
const NOTE_LABELS = {
  unsupported_asset: 'Token is not credited',
  invalid_amount: 'Amount could not be valued',
  unquoted_asset: 'Not an asset this order accepts',
  address_mismatch: 'Sent to another address or network',
  late: 'Arrived after the quote expired',
};
export const noteLabel = n => NOTE_LABELS[n] || String(n).replace(/_/g, ' ');
export const countdown = seconds => {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
};
