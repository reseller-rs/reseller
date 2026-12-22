// Tables, dialogs, forms and other building blocks.
import { wireCharts } from './charts.js';
import { copyText, flash, flashCopied, notice } from './feedback.js';
import { count, esc } from './format.js';
import { ico } from './icons.js';
import { modalSkeleton } from './skeletons.js';

// A callout: info, success, warn, or danger. Icon, title, and body. Errors and
// warnings that appear at once use role="alert", the rest role="status".
const ALERT_ICONS = { info: 'info', success: 'check', warn: 'alert', danger: 'alert' };
export function alertBox(tone, title, body = '', { live = false, actions = '' } = {}) {
  const role = live ? ` role="${tone === 'danger' || tone === 'warn' ? 'alert' : 'status'}"` : '';
  return `<div class="alert tone-${tone}"${role}>${ico(ALERT_ICONS[tone] || 'info', 20)}<div class="alert-body">${title ? `<strong>${esc(title)}</strong>` : ''}${body ? `<p>${esc(body)}</p>` : ''}${actions ? `<div class="actions">${actions}</div>` : ''}</div></div>`;
}

/* Building blocks */

// columns: [label, render, className?]. Cells carry data-label so narrow screens
// can show each row as a labelled card.
export function table(columns, rows, { group, empty } = {}) {
  if (!rows.length) return emptyState(...(empty || ['Nothing here yet', 'Activity will appear here as it happens.']));
  const row = r => `<tr>${columns.map(([label, render, cls]) => `<td data-label="${esc(label)}"${cls ? ` class="${cls}"` : ''}>${render(r)}</td>`).join('')}</tr>`;
  let body = `<tbody>${rows.map(row).join('')}</tbody>`;
  if (group?.value) {
    const buckets = new Map();
    rows.forEach(r => {
      const value = group.value(r) || 'Unassigned';
      if (!buckets.has(value)) buckets.set(value, []);
      buckets.get(value).push(r);
    });
    body = [...buckets].map(([label, items]) => `<tbody><tr class="group-row"><th colspan="${columns.length}" scope="rowgroup">${esc(label)} <span>${count(items.length)}</span></th></tr>${items.map(row).join('')}</tbody>`).join('');
  }
  return `<div class="table-wrap stack"><table><thead><tr>${columns.map(([label, , cls]) => `<th scope="col"${cls ? ` class="${cls}"` : ''}>${esc(label)}</th>`).join('')}</tr></thead>${body}</table></div>`;
}
// hint, badge and extra are HTML: escape them at the call site.
export function metric(label, value, hint, { tone, html, icon, badge = '', extra = '' } = {}) {
  return `<div class="card metric-card${tone ? ` tone-${tone}` : ''}${extra ? ' has-extra' : ''}"><div class="label">${icon ? `<span class="metric-icon">${ico(icon, 14)}</span>` : ''}<span>${esc(label)}</span>${badge}</div><div class="metric">${html ? value : esc(value)}</div>${hint ? `<div class="hint">${hint}</div>` : ''}${extra}</div>`;
}
// A compact label/value list. Values are HTML, so escape them at the call site.
export const facts = items => `<dl class="facts">${items.filter(Boolean).map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
export function emptyState(title, text, icon = 'inbox') {
  return `<div class="empty"><span class="empty-icon">${ico(icon, 20)}</span><strong>${esc(title)}</strong><span>${esc(text)}</span></div>`;
}

/* Dialogs
   One structure everywhere: a header (title, short subtitle, close), a scrolling
   body, and an action row with the secondary action first and one primary action
   last, at the bottom right. Escape closes, focus stays inside while open, and
   focus returns to the control that opened the dialog. */
let dialogCount = 0;
export function setModalTitle(d, title, subtitle = '') {
  d.querySelector('.dialog-head h2').textContent = title;
  const sub = d.querySelector('.dialog-sub');
  sub.textContent = subtitle;
  sub.hidden = !subtitle;
}
export function modal(title, content, setup, size, subtitle = '') {
  const d = document.createElement('dialog');
  const id = `dialog-${++dialogCount}`;
  if (size) d.classList.add(...size.split(' '));
  d.setAttribute('aria-labelledby', `${id}-title`);
  d.innerHTML = `<div class="dialog-head"><div class="dialog-title"><h2 id="${id}-title">${esc(title)}</h2><p class="dialog-sub"${subtitle ? '' : ' hidden'}>${esc(subtitle)}</p></div><button type="button" data-close aria-label="Close dialog">${ico('x', 20)}</button></div><div class="dialog-content">${content}</div>`;
  const opener = document.activeElement;
  document.body.append(d);
  d.querySelector('[data-close]').onclick = () => d.close();
  // Close on a backdrop click (the dialog box itself fills its own rect).
  d.addEventListener('click', e => {
    if (e.target !== d) return;
    const r = d.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
  });
  d.addEventListener('close', () => {
    d.remove();
    if (opener?.isConnected && !document.querySelector('dialog[open]')) opener.focus?.({ preventScroll: true });
  });
  d.showModal();
  // Start on the first field so people can type right away.
  d.querySelector('.dialog-content input:not([type=hidden]):not([type=radio]), .dialog-content textarea, .dialog-content select')?.focus({ preventScroll: true });
  setup?.(d);
  return d;
}
// A dialog whose body loads asynchronously and can be refreshed in place.
export function liveModal(title, size, fetcher, render) {
  const d = modal(title, `<div class="live-body" aria-busy="true">${modalSkeleton()}</div>`, null, size);
  const body = d.querySelector('.live-body');
  let seq = 0;
  const refresh = async () => {
    const mine = ++seq;
    body.setAttribute('aria-busy', 'true');
    try {
      const data = await fetcher();
      if (mine !== seq || !body.isConnected) return;
      body.innerHTML = render(data, refresh);
      wireCopies(body);
      wireCharts(body);
      render.after?.(body, data, refresh);
    } catch (e) {
      if (mine !== seq || !body.isConnected) return;
      body.innerHTML = `<div class="card error">${esc(e.message)}</div>`;
    } finally {
      if (mine === seq) body.removeAttribute('aria-busy');
    }
  };
  refresh();
}
export function bindForm(form, handler) {
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const button = form.querySelector('[type=submit]');
    if (button) button.disabled = true;
    try {
      await handler(Object.fromEntries(new FormData(form)));
    } catch (e) {
      notice(e.message, true);
    } finally {
      if (button) button.disabled = false;
    }
  });
}
export function confirmModal(title, message, confirmLabel = 'Confirm', danger = false) {
  return new Promise(resolve => {
    const d = modal(title, `
      <p class="confirm-text">${esc(message)}</p>
      <div class="actions">
        <button type="button" data-cancel class="ghost">Cancel</button>
        <button type="button" data-confirm class="${danger ? 'danger-solid' : 'primary'}">${esc(confirmLabel)}</button>
      </div>`, el => {
      el.querySelector('[data-cancel]').onclick = () => d.close();
      el.querySelector('[data-confirm]').onclick = () => { d.close(); resolve(true); };
      el.querySelector('[data-cancel]').focus();
    }, 'narrow', danger ? 'This cannot be undone.' : '');
    d.addEventListener('close', () => resolve(false));
  });
}
export const tip = text => `<button type="button" class="tip" data-tip="${esc(text)}" aria-label="${esc(text)}">${ico('info', 14)}</button>`;

export const pageHead = (title, subtitle, actions = '') => `<div class="page-head"><div><h2>${esc(title)}</h2>${subtitle ? `<p class="muted">${subtitle}</p>` : ''}</div>${actions ? `<div class="actions">${actions}</div>` : ''}</div>`;

/* Payments */

export const shortHash = v => v && v.length > 18 ? `${v.slice(0, 10)}...${v.slice(-6)}` : v || '';
export function wireCopies(root) {
  root.querySelectorAll('[data-copy-value]').forEach(b => {
    b.onclick = () => copyText(b.dataset.copyValue, b.dataset.copyLabel || 'Value').then(ok => ok && (b.classList.contains('icon-btn') ? flashCopied(b) : flash(b)));
  });
}

/* Crypto helpers
   Used by the stablecoin top-up card and the "Pay with crypto" dialog. Every link
   comes from server-supplied explorer templates and must be https. */
export const DASH = '<span class="muted" title="Not available">-</span>';
