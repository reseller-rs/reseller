// Links to legal pages, accounts and keys.
import { esc, shortId } from './format.js';
import { ico } from './icons.js';
import { admin, brand } from './state.js';

export const LEGAL_LABELS = { terms: 'Terms of Service', privacy: 'Privacy Policy' };
export function legalUrl(kind) {
  const url = (kind === 'terms' ? brand.terms_url : brand.privacy_url) || '';
  if (!url) return '';
  try {
    return ['http:', 'https:'].includes(new URL(url, location.origin).protocol) ? url : '';
  } catch {
    return '';
  }
}
export function legalLink(kind, { label = LEGAL_LABELS[kind], newTab = false, icon = '' } = {}) {
  const external = Boolean(legalUrl(kind));
  const blank = newTab || external;
  return `<a href="${esc(legalUrl(kind) || `/${kind}`)}"${blank ? ' target="_blank" rel="noopener noreferrer"' : ''}>${icon ? ico(icon) : ''}${esc(label)}${blank ? '<span class="sr-only"> (opens in a new tab)</span>' : ''}</a>`;
}
// Shown under the button that creates an account: using it is the agreement.
export const clickwrap = button => `<p class="clickwrap">By clicking ${esc(button)}, you agree to the ${legalLink('terms', { newTab: true })} and ${legalLink('privacy', { newTab: true })}.</p>`;

/* Entity links
   Rendered as buttons and handled by one document-level listener (see the end
   of this file), so they work in views and dialogs alike. */
export const accountLabel = (id, contact) => contact || shortId(id);
export function accountLink(id, contact) {
  if (!id) return '<span class="muted">-</span>';
  if (!admin) return esc(accountLabel(id, contact));
  return `<button type="button" class="link" data-open-account="${esc(id)}" title="Open account ${esc(id)}">${esc(accountLabel(id, contact))}</button>`;
}
export function keyLink(id, name, prefix) {
  if (!id) return '<span class="muted">-</span>';
  const label = name || (prefix ? `${String(prefix).slice(0, 12)}...` : shortId(id));
  return `<button type="button" class="link" data-open-key="${esc(id)}" title="Open key details">${esc(label)}</button>`;
}
export const goButton = (label, name, params = {}, cls = 'ghost small') =>
  `<button type="button" class="${cls}" data-go="${esc(name)}" data-go-params="${esc(new URLSearchParams(params))}">${esc(label)}</button>`;
const KEY_PREFIX_TIP = 'Key prefix. The full key is shown only once, when it is created or rotated.';
// A key prefix is only a label for recognising a key. It is deliberately not selectable or copyable.
export const keyPrefix = p => p ? `<span class="key-prefix" tabindex="0" title="${esc(KEY_PREFIX_TIP)}">${esc(String(p).slice(0, 12))}...</span>` : '';
export const copyable = (value, label, display = value) =>
  `<button type="button" class="copy-value" data-copy-value="${esc(value)}" data-copy-label="${esc(label)}" title="Copy ${esc(label.toLowerCase())}"><code>${esc(display)}</code></button>`;
