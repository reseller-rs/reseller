// Request history and details.
import { bytes, count, date, esc, ms, usd, when } from './format.js';
import { methodTag } from './guides.js';
import { accountLink, copyable, goButton, keyLink, keyPrefix } from './links.js';
import { kindLabel, pill, requestPill } from './plans.js';
import { admin } from './state.js';
import { facts, metric, modal, table, wireCopies } from './ui.js';

// Rows seen in any request table, so details open without another fetch.
export const requestIndex = new Map();
function remember(rows) {
  if (requestIndex.size > 2000) requestIndex.clear();
  rows.forEach(r => requestIndex.set(r.id, r));
}
// The customer's model is already the public id. The operator's row carries the upstream name in `model`.
const requestModel = r => (admin && r.public_model) || r.model;
const tierPill = t => t ? pill(t === 'free' ? 'Free' : 'Paid', t === 'free' ? 'info' : 'muted') : '';
const routeCell = r => `<span class="route">${methodTag(r.method)}<code>${esc(r.path)}</code></span>`;
export function requestTable(rows, { compact = false } = {}) {
  remember(rows);
  const columns = [
    ['Time', r => when(r.created_at)],
    ['Request', r => `${routeCell(r)}${requestModel(r) ? `<div class="hint"><code>${esc(requestModel(r))}</code>${r.tier === 'free' ? ` ${tierPill(r.tier)}` : ''}${admin && r.provider ? ` <span>${esc(r.provider)}</span>` : ''}</div>` : ''}`, 'wrap'],
  ];
  if (!compact) columns.push(['Key', r => `${r.key_id ? keyLink(r.key_id, r.key_name, r.key_prefix) : '<span class="muted">No key</span>'}${admin ? `<div class="hint">${accountLink(r.account_id, r.account_contact)}</div>` : ''}`, 'wrap']);
  columns.push(
    ['Status', r => `${requestPill(r)}${r.finished ? `<div class="hint">${esc(ms(r.duration_ms))}</div>` : ''}`],
    ['Tokens', r => `<span class="num">${count(r.tokens)}</span>`, 'end'],
    ['Billed', r => r.tier === 'free' ? '<span class="muted">Free</span>' : `<span class="num">${esc(usd(r.billed_usd))}</span>`, 'end'],
    ['', r => `<button type="button" class="small" data-request-details="${esc(r.id)}">Details</button>`, 'end'],
  );
  return table(columns, rows, { empty: ['No requests', 'Requests appear here as soon as a key is used.'] });
}

export function requestDetails(r) {
  document.querySelector('dialog[data-request-dialog]')?.close();
  const usage = [
    ['Total tokens', count(r.tokens)],
    r.input_tokens > 0 && ['Input tokens', count(r.input_tokens)],
    r.cached_tokens > 0 && ['Cached input', count(r.cached_tokens)],
    r.output_tokens > 0 && ['Output tokens', count(r.output_tokens)],
    r.characters > 0 && ['Characters', count(r.characters)],
    r.audio_ms > 0 && ['Audio', esc(ms(r.audio_ms))],
    r.images > 0 && ['Images', count(r.images)],
  ];
  const d = modal('Request details', `
    <div class="request-hero">
      ${routeCell(r)}
      <div class="request-meta">${requestPill(r)}<span>${esc(date(r.created_at))}</span><span>${esc(ms(r.duration_ms))}</span></div>
    </div>
    ${r.error ? `<div class="callout danger"><strong>Error</strong><p>${esc(r.error)}</p></div>` : ''}
    <div class="tiles">
      ${r.tier === 'free' ? metric('Billed', 'Free', 'Free models are never billed') : metric('Billed', usd(r.billed_usd), r.estimated ? 'Tokens estimated: the provider reported no usage' : 'Deducted from the balance')}
      ${admin ? metric('Upstream cost', usd(r.upstream_usd), r.tier === 'free' ? 'Free request, nothing billed' : `Margin ${esc(usd(Number(r.billed_usd) - Number(r.upstream_usd)))}`) : ''}
      ${metric('Tokens', count(r.tokens), r.estimated ? 'Estimated' : 'Reported by the provider')}
    </div>
    <div class="detail-columns">
      <section class="detail-section"><h4>Request</h4>${facts([
        ['Request ID', copyable(r.id, 'Request ID')],
        ['Model', requestModel(r) ? `<code>${esc(requestModel(r))}</code>` : '-'],
        admin && r.public_model && r.model && r.model !== r.public_model && ['Upstream model', `<code>${esc(r.model)}</code>`],
        admin && r.provider && ['Provider', `<code>${esc(r.provider)}</code>`],
        r.tier && ['Tier', tierPill(r.tier)],
        Number(r.attempts) > 0 && ['Attempts', Number(r.attempts) > 1 ? `${count(r.attempts)} (retried on another route)` : '1'],
        ['Kind', esc(kindLabel(r.kind))],
        ['Key', r.key_id ? `${keyLink(r.key_id, r.key_name, r.key_prefix)}${r.key_prefix ? ` ${keyPrefix(r.key_prefix)}` : ''}` : '<span class="muted">No key</span>'],
        admin && ['Account', accountLink(r.account_id, r.account_contact)],
        ['Client IP', `<code>${esc(r.ip || '-')}</code>`],
      ])}</section>
      <section class="detail-section"><h4>Usage and transfer</h4>${facts([
        ...usage,
        ['Sent', esc(bytes(r.bytes_in))],
        ['Received', esc(bytes(r.bytes_out))],
      ])}</section>
    </div>
    <div class="actions section">
      ${r.key_id ? goButton('All requests from this key', 'requests', { key: r.key_id }) : ''}
      ${admin && r.account_id ? goButton('All requests from this account', 'requests', { account: r.account_id }) : ''}
    </div>`, null, 'wide');
  d.dataset.requestDialog = '';
  wireCopies(d);
}
