// The workspace and console views.
import { endpoint, get } from './api.js';
import { renderBilling } from './billing.js';
import { chart, dailyTotals, modelTable, modelTotals, seriesTotals } from './charts.js';
import { snippetTabs } from './code.js';
import {
  count, date, day, esc, isPositive, ms, nowSeconds, percent, plural, shortId, usd, when,
} from './format.js';
import { apiSnippets, appsCard, exampleModels, mcpOauth, mcpPanel, modelCatalog } from './guides.js';
import { ico, withIcon } from './icons.js';
import { accountLabel, accountLink, copyable, goButton, keyLink, keyPrefix } from './links.js';
import { filterChip, FILTERS, listPager, listStates, listToolbar } from './lists.js';
import {
  approx, bestCode, estimateNote, KIND_LABELS, methodLabel, monthsLabel, pill, requestsText,
  setRequestEstimate,
} from './plans.js';
import { requestTable } from './requests.js';
import { circuitPill, limitsCell, providerState, routingUsage } from './routing.js';
import { admin, session } from './state.js';
import { DASH, facts, metric, pageHead, table } from './ui.js';

/* Dashboard widgets
   Small, decorative companions to the figures on the overview pages. Each one
   repeats information that is also present as text, so they are hidden from
   assistive tech or carry a full text label. */

// Values of one field per day for the last `days` days, oldest first.
const dailyValues = (series, field, days = 30) => dailyTotals(series, days).slice(-days).map(([, v]) => v[field]);

function sparkline(values) {
  if (values.length < 2 || !values.some(v => v > 0)) return '';
  const W = 120, H = 30, max = Math.max(...values), step = W / (values.length - 1);
  const path = values.map((v, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(1)} ${(H - 2 - (v / max) * (H - 4)).toFixed(1)}`).join('');
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path class="spark-area" d="${path}L${W} ${H}L0 ${H}Z"/><path class="spark-line" d="${path}"/></svg>`;
}

// The last 7 days against the 7 days before, as a badge beside a metric label.
function trendBadge(values) {
  const sum = a => a.reduce((t, v) => t + v, 0);
  const recent = sum(values.slice(-7));
  const before = sum(values.slice(-14, -7));
  const title = 'Last 7 days compared with the 7 days before';
  if (!recent && !before) return '';
  if (!before) return `<span class="trend up" title="${title}">${ico('trendUp', 12)}New</span>`;
  const change = (recent - before) / before;
  const pct = Math.round(Math.abs(change) * 100);
  if (pct === 0) return `<span class="trend flat" title="${title}">0%</span>`;
  const dir = change > 0 ? 'up' : 'down';
  return `<span class="trend ${dir}" title="${title}"><span class="sr-only">${dir === 'up' ? 'Up' : 'Down'} </span>${ico(dir === 'up' ? 'trendUp' : 'trendDown', 12)}${pct > 999 ? '>999' : pct}%</span>`;
}

// A progress ring for the share of a quota that is left.
function quotaRing(fraction, label) {
  const f = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  const r = 26, c = 2 * Math.PI * r;
  const tone = f <= .1 ? ' low' : f <= .25 ? ' mid' : '';
  return `<svg class="ring${tone}" viewBox="0 0 64 64" width="72" height="72" role="img" aria-label="${esc(label)}"><circle class="ring-track" cx="32" cy="32" r="${r}"/><circle class="ring-value" cx="32" cy="32" r="${r}" stroke-dasharray="${(f * c).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 32 32)"/><text x="32" y="36.5" text-anchor="middle">${Math.round(f * 100)}%</text></svg>`;
}

// Large shortcut tiles. Each item: [icon, title, text, attributes]; an `href`
// attribute renders a link, anything else a button (data-go, data-create...).
const quickActions = items => `<nav class="quick-actions" aria-label="Shortcuts">${items.map(([icon, title, text, attrs]) => {
  const tag = attrs.startsWith('href=') ? 'a' : 'button';
  return `<${tag} ${tag === 'button' ? 'type="button" ' : ''}class="quick-action" ${attrs}><span class="step-icon">${ico(icon, 20)}</span><span class="quick-text"><strong>${esc(title)}</strong><span class="hint">${esc(text)}</span></span><span class="quick-go">${ico('chevron')}</span></${tag}>`;
}).join('')}</nav>`;

// First-run checklist. Items: [done, title, text, action HTML]. Hidden once every
// step is done.
function onboarding(steps) {
  const done = steps.filter(s => s[0]).length;
  if (done === steps.length) return '';
  return `<section class="card onboarding" aria-labelledby="onboarding-title">
    <div class="card-head"><h3 id="onboarding-title">Get started</h3><span class="onboarding-count">${done} of ${steps.length} done</span></div>
    <progress class="progress" max="${steps.length}" value="${done}" aria-label="Setup progress">${done} of ${steps.length}</progress>
    <ol class="checklist">${steps.map(([ok, title, text, action]) => `<li class="${ok ? 'done' : ''}"><span class="check-dot" aria-hidden="true">${ok ? ico('check', 14) : ''}</span><div><strong>${esc(title)}</strong><span class="hint">${esc(text)}</span></div>${ok ? '<span class="sr-only">Done</span>' : action || ''}</li>`).join('')}</ol>
  </section>`;
}

export const views = {
  async overview(signal) {
    if (admin) {
      const [v, u, topKeys, topAccounts] = await Promise.all([
        get(endpoint('overview'), signal),
        get(endpoint('usage'), signal),
        get(endpoint('keys?sort=usage&dir=desc&limit=5'), signal),
        get(endpoint('accounts?sort=usage&dir=desc&limit=5'), signal),
      ]);
      const billed = Number(v.billed_cost_usd);
      const revenue = dailyValues(u.series, 'cost');
      const margin = billed > 0 ? Math.max(0, Math.min(100, Number(v.margin_usd) / billed * 100)) : 0;
      const top = (rows, label, link, value) => rows.filter(r => isPositive(value(r))).length
        ? `<ol class="leaderboard">${rows.filter(r => isPositive(value(r))).map(r => `<li><span class="leader-name">${link(r)}</span><span class="num">${esc(usd(value(r)))}</span></li>`).join('')}</ol>`
        : `<p class="hint">No ${label} spent anything in the last 30 days.</p>`;
      return `${pageHead('Overview', 'Platform totals since launch. Charts and rankings cover the last 30 days.', `<button type="button" data-refresh class="ghost small">${withIcon('refresh', 'Refresh')}</button>`)}
        <div class="stats">
          ${metric('API revenue', usd(v.billed_cost_usd), `${esc(count(v.requests))} requests, ${esc(count(v.tokens))} tokens`, { icon: 'wallet', badge: trendBadge(revenue), extra: sparkline(revenue) })}
          ${metric('Upstream cost', usd(v.upstream_cost_usd), 'Paid to model providers', { icon: 'zap' })}
          ${metric('Gross margin', usd(v.margin_usd), `${percent(Number(v.margin_usd), billed)} of revenue`, { icon: 'chart', extra: billed > 0 ? `<meter class="meter" min="0" max="100" low="15" high="40" optimum="100" value="${margin.toFixed(1)}" aria-label="Margin share of revenue">${margin.toFixed(0)}%</meter>` : '' })}
          ${metric('Outstanding credit', usd(v.outstanding_usd), isPositive(v.suspended_credit_usd) ? `Spendable by active accounts. ${esc(usd(v.suspended_credit_usd))} more is held by suspended accounts.` : 'Unexpired usage active accounts can spend', { icon: 'card' })}
        </div>
        <div class="card">
          <div class="card-head"><h3>Usage</h3>${goButton('Request log', 'requests')}</div>
          ${chart(u.series)}
        </div>
        <div class="stats">
          ${metric('Accounts', count(v.accounts), Number(v.suspended_accounts) ? `${esc(count(v.suspended_accounts))} suspended` : 'None suspended', { icon: 'users' })}
          ${metric('Usable keys', count(v.active_keys), 'Active, unexpired, on active accounts', { icon: 'key' })}
          ${metric('Customer debt', usd(v.debt_usd), 'Spend not yet covered by credit', { tone: isPositive(v.debt_usd) ? 'warn' : '', icon: 'alert' })}
        </div>
        <div class="split-even">
          <div class="card">
            <div class="card-head"><h3>Top keys, 30 days</h3>${goButton('All keys', 'keys', { sort: 'usage' })}</div>
            ${top(topKeys.keys, 'key', k => `${keyLink(k.id, k.name)}<span class="hint">${esc(accountLabel(k.account_id, k.account_contact))}</span>`, k => k.usage_30d_usd)}
          </div>
          <div class="card">
            <div class="card-head"><h3>Top accounts, 30 days</h3>${goButton('All accounts', 'accounts', { sort: 'usage' })}</div>
            ${top(topAccounts.accounts, 'account', a => accountLink(a.id, a.contact), a => a.usage_30d_usd)}
          </div>
        </div>
        <div class="card docs-note">
          <div class="card-head"><h3>Customer docs</h3><a class="button ghost small" href="/docs/">${withIcon('book', 'Open docs')}</a></div>
          <p>Customers connect through the OpenAI-compatible API at <code>${esc(location.origin)}/v1</code> and MCP at <code>${esc(location.origin)}/mcp</code>. The public docs page lists endpoints, examples, errors, and billing rules.</p>
        </div>`;
    }
    const [v, u, r] = await Promise.all([get('/v1/account', signal), get('/v1/account/usage', signal), get('/v1/account/requests?limit=5', signal)]);
    setRequestEstimate(v.request_estimate_usd);
    const a = v.account;
    const sub = a.subscription;
    const t = seriesTotals(u.series);
    const empty = !isPositive(a.balance_usd);
    const daily = dailyValues(u.series, t.cost > 0 ? 'cost' : 'requests');
    const quota = Number(sub?.monthly_quota_usd);
    const ring = sub && quota > 0 ? quotaRing(Number(sub.quota_remaining_usd) / quota, `${Math.round(Math.max(0, Number(sub.quota_remaining_usd)) / quota * 100)}% of this month's quota left`) : '';
    const used = r.requests.length > 0 || isPositive(a.billed_usd);
    const funded = Boolean(sub) || isPositive(a.topup_remaining_usd) || isPositive(a.balance_usd);
    return `${onboarding([
        [true, 'Create an API key', 'Done. Create one key per app so you can rotate them separately.'],
        [funded, 'Add usage', 'Choose a plan or a top-up. Paid models need a balance.', goButton('Add usage', 'billing', { sub: 'add' }, 'primary small')],
        [used, 'Make your first request', 'Copy a snippet from Connect and run it with your key.', goButton('Open Connect', 'connect', {}, 'small')],
      ])}
      <div class="banner hero-banner${empty ? ' warn' : ''}">
        <div class="banner-main">${ring}<div>
          <div class="label">${ico('zap', 14)}Requests left</div>
          <div class="metric">${esc(requestsText(a.balance_usd))}</div>
          <div class="hint">${isPositive(a.debt_usd) ? `Outstanding debt ${esc(usd(a.debt_usd))} settles from the next top-up.` : empty ? 'API calls are refused until you get a plan or top-up.' : `${esc([isPositive(a.quota_remaining_usd) && `${approx(a.quota_remaining_usd)} from this month's quota`, isPositive(a.topup_remaining_usd) && `${approx(a.topup_remaining_usd)} from top-ups`].filter(Boolean).join(' and ') || 'Available')}, shared by every key. Balance ${esc(usd(a.balance_usd))}.`}</div>
        </div></div>
        <div class="actions">${goButton('Add usage', 'billing', { sub: 'add' }, empty ? 'primary' : 'ghost')}<button type="button" class="${empty ? 'ghost' : 'primary'}" data-create>${withIcon('plus', 'Create key')}</button></div>
      </div>
      <div class="stats">
        ${metric('Spent, all time', usd(a.billed_usd), 'Across all keys', { icon: 'wallet' })}
        ${metric('Last 30 days', usd(t.cost), esc(`${plural(t.requests, 'request')}, ${count(t.tokens)} tokens`), { icon: 'chart', badge: trendBadge(daily), extra: sparkline(daily) })}
        ${metric('Plan', sub ? sub.plan_name || sub.plan_code : 'None', sub ? `${esc(approx(sub.quota_remaining_usd))} of ${esc(approx(sub.monthly_quota_usd))} requests left${sub.quota_resets_at ? `, resets ${esc(date(sub.quota_resets_at))}` : ''}` : 'No active plan', { icon: 'tag' })}
        ${metric('Top-up requests', requestsText(a.topup_remaining_usd), 'Never expire, used after the quota', { icon: 'infinity' })}
      </div>
      ${estimateNote()}
      ${quickActions([
        ['key', 'Create a key', 'One per app or agent', 'data-create'],
        ['card', 'Add usage', 'Plans and top-ups', `data-go="billing" data-go-params="sub=add"`],
        ['link', 'Connect', 'Snippets, MCP, and models', 'data-go="connect" data-go-params=""'],
        ['book', 'Read the docs', 'Endpoints, errors, limits', 'href="/docs/"'],
      ])}
      <div class="card">
        <div class="card-head"><h3>Your usage</h3>${goButton('Usage details', 'usage')}</div>
        ${chart(u.series)}
      </div>
      <div class="card">
        <div class="card-head"><h3>Recent requests</h3>${goButton('All requests', 'requests')}</div>
        ${requestTable(r.requests, { compact: true })}
      </div>`;
  },
  async connect(signal) {
    let prefix = session.token.startsWith('sk-res-') ? session.token.slice(0, 15) : '';
    const [keys, models, apps] = await Promise.all([
      prefix ? Promise.resolve([]) : get('/v1/keys?limit=50', signal).then(v => v.keys || []).catch(e => { if (e.name === 'AbortError') throw e; return []; }),
      get('/v1/account/models', signal).then(v => v.data || []).catch(e => { if (e.name === 'AbortError') throw e; return []; }),
      // Older servers have no connected-apps route: hide the section instead of failing the page.
      get('/v1/account/apps', signal).then(v => v.apps || []).catch(e => { if (e.name === 'AbortError') throw e; return e.status === 404 ? null : { error: e.message }; }),
    ]);
    if (!prefix) prefix = (keys.find(x => x.status === 'active') || keys[0] || {}).key_prefix || '';
    const m = exampleModels(models);
    return `${pageHead('Connect', 'Everything an app or agent needs to call the API.', `<a class="button ghost small" href="/docs/">${withIcon('book', 'Full docs')}</a>`)}
      <div class="card">
        <div class="card-head"><h3>Connection details</h3></div>
        ${facts([
          ['API base URL', `${copyable(`${location.origin}/v1`, 'API base URL')}<div class="hint">Works with any OpenAI-compatible SDK.</div>`],
          ['MCP endpoint', `${copyable(`${location.origin}/mcp`, 'MCP endpoint')}<div class="hint">Streamable HTTP, POST only.</div>`],
          ['API key', `${prefix ? keyPrefix(prefix) : '<span class="muted">No active key</span>'}<div class="hint">The full key is shown only once, when it is created or rotated. Lost it? Rotate the key under API keys.</div>`],
        ])}
      </div>
      <div class="card">
        <div class="card-head"><h3>Your models</h3><span class="hint">${esc(plural(models.length, 'model'))}</span></div>
        ${modelCatalog(models)}
      </div>
      <div class="card">
        <div class="card-head"><h3>Call the API</h3><span class="hint">Reads the key from <code>$RESELLER_KEY</code></span></div>
        ${snippetTabs(apiSnippets(m))}
      </div>
      <h3 class="docs-title">Connect an agent over MCP</h3>
      ${mcpOauth()}
      <div class="section-gap"></div>
      ${apps ? appsCard(apps) : ''}
      <h3 class="docs-title">Other ways to connect</h3>
      ${mcpPanel('$RESELLER_KEY')}`;
  },
  async keys(signal) {
    const state = listStates.keys;
    const params = listParams(state);
    if (admin && state.account) params.set('account', state.account);
    const v = await get(`${endpoint('keys')}?${params}`, signal);
    const columns = [
      ['Key', r => `${keyLink(r.id, r.name)}<div class="hint">${keyPrefix(r.key_prefix)}</div>`, 'wrap'],
      ['Status', r => `${pill(r.status)}${r.expires_at ? `<div class="hint">${r.expires_at < nowSeconds() ? 'expired' : 'expires'} ${esc(date(r.expires_at))}</div>` : ''}`],
    ];
    if (admin) columns.push(['Account', r => accountLink(r.account_id, r.account_contact), 'wrap']);
    columns.push(
      ['Spent', r => `<span class="num">${esc(usd(r.billed_usd))}</span>`, 'end'],
      ['30 days', r => `<span class="num">${esc(usd(r.usage_30d_usd))}</span>`, 'end'],
      ['Last used', r => when(r.last_used_at)],
    );
    columns.push(['', r => `<div class="actions">
        ${goButton('Requests', 'requests', { key: r.id }, 'small')}
        <button type="button" class="small" data-edit-key="${esc(r.id)}" data-key-name="${esc(r.name)}">${admin ? 'Edit' : 'Rename'}</button>
        <button type="button" class="small" data-rotate="${esc(r.id)}"${r.status !== 'active' ? ' disabled' : ''}>${withIcon('refresh', 'Rotate')}</button>
      </div>`, 'end']);
    const toolbar = listToolbar('keys', state, {
      placeholder: 'Search name, prefix, or ID',
      statuses: [['active', 'Active'], ['blocked', 'Blocked'], ['revoked', 'Revoked']],
      sorts: [['created', 'Created'], ['spend', 'Spent, all time'], ['usage', 'Spent, 30 days'], ['last_used', 'Last used'], ['name', 'Name'], ['status', 'Status'], ...(admin ? [['account', 'Account']] : [])],
      groups: [['status', 'Group by status'], ...(admin ? [['account', 'Group by account']] : [])],
    });
    const group = state.group === 'status' ? { value: r => r.status } : state.group === 'account' ? { value: r => accountLabel(r.account_id, r.account_contact) } : null;
    const scope = admin && state.account
      ? `<div class="filter-chips">${filterChip('keys', 'account', 'Account', esc(accountLabel(state.account, v.keys[0]?.account_contact)), `<button type="button" class="link" data-open-account="${esc(state.account)}">Open account</button>`)}</div>`
      : '';
    return `${pageHead('API keys', `${esc(plural(v.total, 'key'))}${admin ? '' : ' on this account'}. Open a key for its usage, limits, and requests.`, admin ? '' : `<button type="button" class="primary" data-create>${withIcon('plus', 'Create key')}</button>`)}
      ${toolbar}${scope}${table(columns, v.keys, { group, empty: ['No keys match', 'Change the filters or create a key.'] })}${listPager('keys', state, Number(v.total || 0), v.keys.length)}`;
  },
  async accounts(signal) {
    const state = listStates.accounts;
    const v = await get(`${endpoint('accounts')}?${listParams(state)}`, signal);
    const toolbar = listToolbar('accounts', state, {
      placeholder: 'Search account ID or contact',
      statuses: [['active', 'Active'], ['suspended', 'Suspended']],
      sorts: [['created', 'Created'], ['spend', 'Spent, all time'], ['usage', 'Spent, 30 days'], ['balance', 'Balance'], ['keys', 'Key count'], ['contact', 'Contact'], ['status', 'Status']],
      groups: [['status', 'Group by status'], ['plan', 'Group by plan']],
    });
    const group = state.group === 'status' ? { value: r => r.status } : state.group === 'plan' ? { value: r => r.plan_code || 'No active plan' } : null;
    return `${pageHead('Accounts', `${esc(plural(v.total, 'customer account'))}. Open one to manage credit, keys, and status.`)}
      ${toolbar}${table([
        ['Account', r => `${accountLink(r.id, r.contact)}<div class="hint"><code>${esc(shortId(r.id))}</code></div>`, 'wrap'],
        ['Status', r => pill(r.status)],
        ['Balance', r => `<strong class="num${Number(r.balance_usd) < 0 ? ' negative' : ''}">${esc(usd(r.balance_usd))}</strong>${isPositive(r.debt_usd) ? `<div class="hint warn">debt ${esc(usd(r.debt_usd))}</div>` : ''}`, 'end'],
        ['Spent', r => `<span class="num">${esc(usd(r.billed_usd))}</span>`, 'end'],
        ['30 days', r => `<span class="num">${esc(usd(r.usage_30d_usd))}</span>`, 'end'],
        ['Keys', r => `<span class="num">${count(r.active_key_count)} / ${count(r.key_count)}</span><div class="hint">active / all</div>`, 'end'],
        ['Plan', r => r.plan_code ? `<code>${esc(r.plan_code)}</code>` : '<span class="muted">-</span>'],
        ['Created', r => when(r.created_at)],
        ['', r => `<div class="actions"><button type="button" class="small primary" data-open-account="${esc(r.id)}">Manage</button>${goButton('Keys', 'keys', { account: r.id }, 'small')}${goButton('Requests', 'requests', { account: r.id }, 'small')}</div>`, 'end'],
      ], v.accounts, { group, empty: ['No accounts match', 'Change the filters.'] })}${listPager('accounts', state, Number(v.total || 0), v.accounts.length)}`;
  },
  async plans(signal) {
    const v = await get(endpoint('plans'), signal);
    session.adminPlans = v.plans;
    const best = bestCode(v.plans.filter(p => p.active));
    return `${pageHead('Plans', 'Deactivate a plan to hide it from customers. Plans referenced by subscriptions, payments, or redeem codes cannot be deleted, only retired.', `<button type="button" class="primary" data-plan>${withIcon('plus', 'Create plan')}</button>`)}
      ${table([
        ['Plan', r => `<strong>${esc(r.name)}</strong><div class="hint"><code>${esc(r.code)}</code></div>`, 'wrap'],
        ['Price', r => `<span class="num">${esc(usd(r.price_usd))}</span>`, 'end'],
        ['Kind', r => pill(r.kind === 'topup' ? 'top-up' : 'subscription', r.kind === 'topup' ? 'info' : 'muted')],
        ['Quota / credit', r => r.kind === 'topup' ? `<span class="num">${esc(usd(r.credit_usd))}</span><div class="hint">never expires</div>` : `<span class="num">${esc(usd(r.monthly_quota_usd))}</span><div class="hint">per month</div>`, 'end'],
        ['Months', r => r.kind === 'topup' ? DASH : `<span class="num">${count(r.months)}</span>`, 'end'],
        ['Store products', r => r.apple_product_id || r.google_product_id ? `${r.apple_product_id ? `<div class="hint">Apple <code>${esc(r.apple_product_id)}</code></div>` : ''}${r.google_product_id ? `<div class="hint">Google <code>${esc(r.google_product_id)}</code></div>` : ''}` : '<span class="muted">-</span>', 'wrap'],
        ['Status', r => r.active ? pill(r.code === best ? 'best value' : 'active', 'ok') : pill('inactive', 'muted')],
        ['', r => `<div class="actions">
          <button type="button" class="small" data-edit-plan="${esc(r.code)}">Edit</button>
          <button type="button" class="small danger" data-delete-plan="${esc(r.code)}">Delete</button>
        </div>`, 'end'],
      ], v.plans)}`;
  },
  async codes(signal) {
    const v = await get(endpoint('codes'), signal);
    const now = nowSeconds();
    const state = r => r.redeemed_at ? pill('redeemed', 'info') : r.expires_at && r.expires_at < now ? pill('expired', 'warn') : pill('available', 'ok');
    return `${pageHead('Redeem codes', 'Codes are shown once and stored hashed. Unredeemed codes can be edited or cancelled. Redeemed codes are kept as audit records.', `<button type="button" class="primary" data-code>${withIcon('ticket', 'Issue codes')}</button>`)}
      ${table([
        ['Code', r => `<code>${esc(r.code_prefix)}...</code>${r.note ? `<div class="hint">${esc(r.note)}</div>` : ''}`, 'wrap'],
        ['Grants', r => r.plan_code ? `Plan <code>${esc(r.plan_code)}</code>` : `<span class="num">${esc(usd(r.credit_usd))}</span>`],
        ['Status', state],
        ['Redeemed by', r => r.redeemed_by ? `${accountLink(r.redeemed_by)}<div class="hint">${esc(date(r.redeemed_at))}</div>` : '<span class="muted">-</span>'],
        ['Expires', r => r.expires_at ? esc(date(r.expires_at)) : '<span class="muted">Never</span>'],
        ['', r => r.redeemed_at ? '' : `<div class="actions">
          <button type="button" class="small" data-edit-code="${esc(r.id)}" data-code-expires="${esc(r.expires_at ?? '')}" data-code-note="${esc(r.note)}">Edit</button>
          <button type="button" class="small danger" data-delete-code="${esc(r.id)}">Delete</button>
        </div>`, 'end'],
      ], v.codes)}`;
  },
  async payments(signal) {
    const state = listStates.payments;
    const params = listParams(state);
    if (state.account) params.set('account', state.account);
    const v = await get(`${endpoint('payments')}?${params}`, signal);
    const toolbar = listToolbar('payments', state, {
      placeholder: 'Search order, account, plan, or provider',
      statuses: [['pending', 'Pending'], ['paid', 'Paid'], ['refunded', 'Refunded']],
      sorts: [['created', 'Created'], ['amount', 'Amount'], ['status', 'Status'], ['provider', 'Method'], ['account', 'Account'], ['plan', 'Plan']],
      groups: [['status', 'Group by status'], ['method', 'Group by method'], ['plan', 'Group by plan'], ['account', 'Group by account']],
    });
    const group = state.group ? { value: r => state.group === 'plan' ? r.plan_code : state.group === 'account' ? r.account_id : state.group === 'method' ? methodLabel(r.method) : r.status } : null;
    const scope = state.account ? `<div class="filter-chips">${filterChip('payments', 'account', 'Account', esc(shortId(state.account)), `<button type="button" class="link" data-open-account="${esc(state.account)}">Open account</button>`)}</div>` : '';
    return `${pageHead('Payments', `${esc(plural(v.total, 'order'))} by card, crypto, App Store, or Google Play.`, `<button type="button" class="ghost" data-payroof>${withIcon('wallet', 'Crypto payments setup')}</button>`)}
      ${toolbar}${scope}${table([
        ['Created', r => when(r.created_at)],
        ['Order', r => `<code title="${esc(r.id)}">${esc(shortId(r.id))}</code>`],
        ['Account', r => accountLink(r.account_id)],
        ['Plan', r => `<code>${esc(r.plan_code)}</code><div class="hint">${r.kind === 'topup' ? 'Top-up' : `${esc(monthsLabel(Number(r.months) || 1))}`}</div>`],
        ['Method', r => `${esc(methodLabel(r.method))}${r.product_id ? `<div class="hint"><code>${esc(r.product_id)}</code></div>` : ''}`],
        ['Amount', r => `<span class="num">${esc(usd(r.price_usd))}</span>`, 'end'],
        ['Received', r => `<span class="num">${esc(usd(r.received_usd))}</span>`, 'end'],
        ['Status', r => `${pill(r.refunded_at ? 'refunded' : r.status)}${r.refunded_at ? `<div class="hint">${esc(date(r.refunded_at))}</div>` : r.paid_at ? `<div class="hint">${esc(date(r.paid_at))}</div>` : ''}`],
        ['', r => `<button type="button" class="small" data-payment="${esc(r.id)}">Details</button>`, 'end'],
      ], v.payments, { group, empty: ['No payments match', 'Orders appear when customers check out.'] })}${listPager('payments', state, Number(v.total || 0), v.payments.length)}`;
  },
  async requests(signal) {
    const state = listStates.requests;
    const params = new URLSearchParams({ limit: state.limit, offset: state.offset });
    for (const f of FILTERS.requests) if (state[f]) params.set(f, state[f]);
    const [v, models] = await Promise.all([
      get(`${endpoint(admin ? 'requests' : 'account/requests')}?${params}`, signal),
      requestModels(signal),
    ]);
    const first = v.requests[0];
    const chips = [];
    if (state.key) chips.push(filterChip('requests', 'key', 'Key', esc(first?.key_name || shortId(state.key)), `<button type="button" class="link" data-open-key="${esc(state.key)}">Open key</button>`));
    if (state.account && admin) chips.push(filterChip('requests', 'account', 'Account', esc(accountLabel(state.account, first?.account_contact)), `<button type="button" class="link" data-open-account="${esc(state.account)}">Open account</button>`));
    if (state.model) chips.push(filterChip('requests', 'model', 'Model', `<code>${esc(state.model)}</code>`));
    const option = (value, label, selected) => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`;
    return `${pageHead('Requests', admin ? 'Every proxied request with its usage and charge.' : 'Every request made with your keys and what it was billed.', `<button type="button" data-refresh class="ghost small">${withIcon('refresh', 'Refresh')}</button>`)}
      <form class="toolbar" data-list-form="requests" role="search">
        <input class="toolbar-search" name="q" type="search" value="${esc(state.q)}" aria-label="Search model, route, or request ID" placeholder="Search model, route, or request ID">
        <button type="button" class="ghost toolbar-toggle" data-toolbar-toggle aria-expanded="false" aria-controls="requests-filters">Filters${state.model || state.kind || state.status ? ' (active)' : ''}</button>
        <div class="toolbar-extra" id="requests-filters">
        <select name="model" aria-label="Model"><option value="">All models</option>${[...new Set([state.model, ...models].filter(Boolean))].map(m => option(m, m, state.model)).join('')}</select>
        <select name="kind" aria-label="Kind">${option('', 'All kinds', state.kind)}${Object.entries(KIND_LABELS).map(([k, l]) => option(k, l, state.kind)).join('')}</select>
        <select name="status" aria-label="Status">${[['', 'All statuses'], ['2xx', 'Succeeded (2xx)'], ['4xx', 'Rejected (4xx)'], ['5xx', 'Failed (5xx)'], ['pending', 'In progress']].map(([k, l]) => option(k, l, state.status)).join('')}</select>
        <input type="hidden" name="key" value="${esc(state.key)}"><input type="hidden" name="account" value="${esc(state.account)}">
        <div class="toolbar-actions"><button type="submit" class="primary">Apply</button><button type="button" class="ghost" data-list-clear="requests">Reset</button></div>
        </div>
      </form>
      ${chips.length ? `<div class="filter-chips">${chips.join('')}</div>` : ''}
      ${requestTable(v.requests)}
      ${listPager('requests', state, Number(v.total || 0), v.requests.length)}`;
  },
  async routing(signal) {
    const v = await get(endpoint('routing'), signal);
    const providers = v.providers || [], routes = v.routes || [];
    const open = routes.filter(r => r.circuit === 'open').length;
    const cooling = providers.filter(p => p.cooldown_until && p.cooldown_until > nowSeconds()).length;
    const inFlight = providers.reduce((sum, p) => sum + Number(p.in_flight || 0), 0);
    return `${pageHead('Routing', 'Live health of every provider and route. Circuit state, in-flight counts, and remaining budgets are kept in memory and start fresh after a restart. The 24 hour columns come from the request log.', `<button type="button" data-refresh class="ghost small">${withIcon('refresh', 'Refresh')}</button>`)}
      <div class="stats">
        ${metric('Free in flight', count(v.free?.in_flight), 'Free requests being served now', { icon: 'zap' })}
        ${metric('Free clients tracked', count(v.free?.subjects), 'Addresses and accounts with a live allowance window', { icon: 'users' })}
        ${metric('Upstream in flight', count(inFlight), plural(providers.length, 'provider'), { icon: 'link' })}
        ${metric('Routes out of rotation', count(open), open || cooling ? `${plural(open, 'open circuit')}, ${plural(cooling, 'provider')} cooling down` : 'All circuits closed', { tone: open || cooling ? 'warn' : '', icon: 'alert' })}
      </div>
      <div class="card">
        <div class="card-head"><h3>Providers</h3><span class="hint">One upstream key each</span></div>
        ${table([
          ['Provider', p => `<code>${esc(p.id)}</code>${p.enabled ? '' : ` ${pill('Disabled', 'muted')}`}`, 'wrap'],
          ['State', p => providerState(p)],
          ['In flight', p => `<span class="num">${count(p.in_flight)}</span>`, 'end'],
          ['Remaining budget', p => limitsCell(p.limits), 'wrap'],
          ['24 h requests', p => routingUsage(p.usage_24h).requests, 'end'],
          ['Failures', p => routingUsage(p.usage_24h).failures, 'end'],
          ['Latency', p => routingUsage(p.usage_24h).latency, 'end'],
          ['Upstream cost', p => `<span class="num">${esc(usd(p.usage_24h?.upstream_cost_usd))}</span>`, 'end'],
        ], providers, { empty: ['No providers', 'Add a provider under Settings.'] })}
      </div>
      <div class="card">
        <div class="card-head"><h3>Routes</h3><span class="hint">A provider and the upstream model name</span></div>
        ${table([
          ['Route', r => `<code>${esc(r.provider)}</code> <code>${esc(r.model)}</code><div class="hint">${esc((r.models || []).join(', ') || 'Not used')}</div>`, 'wrap'],
          ['Circuit', r => `${circuitPill(r.circuit)}${r.failures > 0 ? `<div class="hint">${esc(plural(r.failures, 'failure'))} in a row</div>` : ''}`],
          ['Cooldown', r => r.cooldown_until && r.cooldown_until > nowSeconds() ? `${when(r.cooldown_until)}` : DASH],
          ['In flight', r => `<span class="num">${count(r.in_flight)}</span>`, 'end'],
          ['Remaining budget', r => limitsCell(r.limits, r.in_flight), 'wrap'],
          ['24 h requests', r => routingUsage(r.usage_24h).requests, 'end'],
          ['Failures', r => routingUsage(r.usage_24h).failures, 'end'],
          ['Latency', r => `${r.latency_ms == null ? DASH : `<span class="num">${esc(ms(r.latency_ms))}</span>`}<div class="hint">${esc(routingUsage(r.usage_24h).average)}</div>`, 'end'],
          ['Success rate', r => `<span class="num">${esc(percent(Number(r.success_rate), 1))}</span>`, 'end'],
        ], routes, { empty: ['No routes', 'Add models with routes under Settings.'] })}
      </div>`;
  },
  async usage(signal) {
    const v = await get('/v1/account/usage', signal);
    const t = seriesTotals(v.series);
    const days = [...dailyTotals(v.series)].filter(([, d]) => d.requests > 0).reverse();
    return `${pageHead('Usage', 'Billed usage of all keys over the last 30 days. Open a key under API keys for its own numbers.')}
      <div class="stats">
        ${metric('Billed', usd(t.cost))}
        ${metric('Requests', count(t.requests))}
        ${metric('Tokens', count(t.tokens))}
      </div>
      <div class="card"><div class="card-head"><h3>Daily spend</h3></div>${chart(v.series)}</div>
      <div class="card"><div class="card-head"><h3>By model</h3></div>${modelTable(v.series)}</div>
      <div class="card"><div class="card-head"><h3>By day</h3></div>${table([
        ['Day', ([d]) => esc(day(d, { weekday: 'short', month: 'short', day: 'numeric' }))],
        ['Requests', ([, d]) => `<span class="num">${count(d.requests)}</span>`, 'end'],
        ['Tokens', ([, d]) => `<span class="num">${count(d.tokens)}</span>`, 'end'],
        ['Billed', ([, d]) => `<span class="num">${esc(usd(d.cost))}</span>`, 'end'],
      ], days, { empty: ['No usage yet', 'Daily totals appear after the first request.'] })}</div>`;
  },
  async billing(signal) {
    const [v, p, orders] = await Promise.all([get('/v1/account', signal), get('/v1/plans', signal), get('/v1/account/payments', signal)]);
    const methods = p.payment_methods || [];
    setRequestEstimate(v.request_estimate_usd ?? p.request_estimate_usd);
    session.planCatalog = { plans: p.plans, methods };
    session.billingData = { v, p, orders, methods };
    return renderBilling();
  },
  async settings(signal) {
    const v = await get(endpoint('settings'), signal);
    return `${pageHead('Settings', 'Runtime configuration stored in SQLite. Secret fields are redacted: leave them blank to keep their values. USD amounts and percentages are decimal strings. CORS changes need a restart.')}
      <div class="callout info"><p><code>branding</code> controls the name, copy, logo, favicon, colours (<code>css_vars</code>), and custom CSS of these pages. <code>stripe</code> and <code>payroof</code> enable card and crypto checkout. <code>providers</code> are the upstream keys, <code>models</code> is the catalog customers see with the routes that serve each model, and <code>routing</code> and <code>free</code> tune failover and keyless access. See the Routing tab for live state.</p></div>
      <form id="settings" class="card">
        <label for="settings-json">Configuration JSON</label>
        <textarea id="settings-json" name="json" rows="30" spellcheck="false">${esc(JSON.stringify(v.settings, null, 2))}</textarea>
        <div class="actions"><button class="primary" type="submit">Save settings</button></div>
      </form>`;
  },
};

const listParams = state => {
  const params = new URLSearchParams({ limit: state.limit, offset: state.offset, sort: state.sort, dir: state.dir });
  if (state.q) params.set('q', state.q);
  if (state.status) params.set('status', state.status);
  return params;
};

// Model names for the request filter, cached for a minute.
let requestModelCache = { values: [], expiresAt: 0 };
async function requestModels(signal) {
  if (requestModelCache.expiresAt > Date.now()) return requestModelCache.values;
  try {
    const values = admin
      ? (await get(endpoint('requests/groups?field=model&limit=200'), signal)).groups.map(g => g.label)
      : modelTotals((await get('/v1/account/usage', signal)).series).map(m => m.model);
    requestModelCache = { values: values.filter(Boolean).sort(), expiresAt: Date.now() + 60_000 };
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    // Suggestions are optional. The filter still works without them.
  }
  return requestModelCache.values;
}
