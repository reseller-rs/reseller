// List filters, paging, and the hash routes that hold them.
import { count, esc } from './format.js';
import { ico } from './icons.js';
import { load, selectTab } from './shell.js';
import { admin, session } from './state.js';

/* List state and routing
   The hash holds the tab and its filters, e.g. #requests?key=<id>, so every
   filtered view can be linked, bookmarked, and reached with Back. */
export const LIST_DEFAULTS = {
  keys: { q: '', status: '', sort: 'created', dir: 'desc', group: '', account: '', limit: 20, offset: 0 },
  accounts: { q: '', status: '', sort: 'created', dir: 'desc', group: '', limit: 20, offset: 0 },
  payments: { q: '', status: '', sort: 'created', dir: 'desc', group: '', account: '', limit: 20, offset: 0 },
  requests: { q: '', kind: '', status: '', model: '', account: '', key: '', limit: 20, offset: 0 },
};
export const FILTERS = Object.fromEntries(Object.entries(LIST_DEFAULTS).map(([name, d]) => [name, Object.keys(d).filter(k => k !== 'limit' && k !== 'offset')]));
export const listStates = Object.fromEntries(Object.entries(LIST_DEFAULTS).map(([name, d]) => [name, { ...d }]));
export const TABS = admin
  ? ['overview', 'accounts', 'keys', 'requests', 'routing', 'payments', 'plans', 'codes', 'settings']
  : ['overview', 'keys', 'requests', 'usage', 'billing', 'connect'];
export const BILLING_SUBS = ['overview', 'add', 'history'];
export const TAB_LABELS = { overview: 'Overview', accounts: 'Accounts', keys: 'API keys', requests: 'Requests', routing: 'Routing', payments: 'Payments', plans: 'Plans', codes: 'Redeem codes', settings: 'Settings', usage: 'Usage', billing: 'Billing', connect: 'Connect' };

export const TAB_ICONS = { overview: 'home', accounts: 'users', keys: 'key', requests: 'list', routing: 'link', payments: 'wallet', plans: 'tag', codes: 'ticket', settings: 'sliders', usage: 'chart', billing: 'card', connect: 'link' };

export function hashFor(name) {
  const state = listStates[name];
  const params = new URLSearchParams();
  if (state) for (const f of FILTERS[name]) if (state[f] && state[f] !== LIST_DEFAULTS[name][f]) params.set(f, state[f]);
  const qs = params.toString();
  const sub = name === 'billing' && session.billingSub !== 'overview' ? `/${session.billingSub}` : '';
  return `#${name}${sub}${qs ? `?${qs}` : ''}`;
}
// Reads the tab and its filters from the hash into the list state.
export function applyRoute() {
  const [path, qs = ''] = location.hash.slice(1).split('?');
  const [name, sub] = path.split('/');
  session.tab = TABS.includes(name) ? name : 'overview';
  if (session.tab === 'billing') session.billingSub = BILLING_SUBS.includes(sub) ? sub : 'overview';
  const state = listStates[session.tab];
  if (state) {
    const params = new URLSearchParams(qs);
    Object.assign(state, LIST_DEFAULTS[session.tab], { limit: state.limit });
    for (const f of FILTERS[session.tab]) if (params.get(f)) state[f] = params.get(f);
  }
}
// Navigates to a tab. With params, its filters are replaced by them.
export function go(name, params) {
  if (name === 'billing') session.billingSub = BILLING_SUBS.includes(params?.sub) ? params.sub : 'overview';
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  const state = listStates[name];
  if (state && params) Object.assign(state, LIST_DEFAULTS[name], { limit: state.limit }, params);
  const next = hashFor(name);
  if (location.hash === next) {
    applyRoute();
    selectTab();
    load();
  } else {
    location.hash = next;
  }
}
// Records filter changes made in place without adding history entries.
export const syncHash = () => history.replaceState(null, '', hashFor(session.tab));

export function listToolbar(id, state, { placeholder, statuses, sorts, groups }) {
  const options = (items, selected) => items.map(([value, label]) => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`).join('');
  return `<form class="toolbar" data-list-form="${id}" role="search">
    <input class="toolbar-search" name="q" type="search" value="${esc(state.q)}" aria-label="Search" placeholder="${esc(placeholder)}">
    <button type="button" class="ghost toolbar-toggle" data-toolbar-toggle aria-expanded="false" aria-controls="${id}-filters">Filters${state.status || state.group ? ' (active)' : ''}</button>
    <div class="toolbar-extra" id="${id}-filters">
    <select name="status" aria-label="Filter by status"><option value="">All statuses</option>${options(statuses, state.status)}</select>
    <select name="sort" aria-label="Sort by">${options(sorts, state.sort)}</select>
    <select name="dir" aria-label="Sort direction"><option value="desc"${state.dir === 'desc' ? ' selected' : ''}>High to low, newest first</option><option value="asc"${state.dir === 'asc' ? ' selected' : ''}>Low to high, oldest first</option></select>
    ${groups ? `<select name="group" aria-label="Group by"><option value="">No grouping</option>${options(groups, state.group)}</select>` : ''}
    <div class="toolbar-actions"><button type="submit" class="primary">Apply</button><button type="button" class="ghost" data-list-clear="${id}">Reset</button></div>
    </div>
  </form>`;
}
// A removable filter shown above a list, e.g. "Account: ops@example.com".
export function filterChip(id, field, label, value, extra = '') {
  return `<div class="filter-chip"><span class="label">${esc(label)}</span><strong>${value}</strong>${extra}<button type="button" class="chip-remove" data-chip-remove="${esc(id)}" data-chip-field="${esc(field)}" aria-label="Remove ${esc(label.toLowerCase())} filter">${ico('x', 14)}</button></div>`;
}
export function listPager(id, state, total, shown) {
  const start = total ? state.offset + 1 : 0;
  const end = state.offset + shown;
  return `<div class="pager">
    <span class="hint">${total ? `Showing ${count(start)} to ${count(end)} of ${count(total)}` : 'No matching rows'}</span>
    <div class="pager-actions"><label class="inline" for="${id}-size">Rows</label><select id="${id}-size" data-list-size="${id}">${[20, 50, 100].map(n => `<option${state.limit === n ? ' selected' : ''}>${n}</option>`).join('')}</select><button type="button" class="ghost" data-list-prev="${id}"${state.offset === 0 ? ' disabled' : ''}>Previous</button><button type="button" class="ghost" data-list-next="${id}"${end >= total ? ' disabled' : ''}>Next</button></div>
  </div>`;
}
