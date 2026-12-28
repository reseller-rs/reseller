// Usage charts and per-model totals.
import { count, day, DAY, esc, nowSeconds, percent, plural, usd } from './format.js';
import { emptyState, table } from './ui.js';

// Sums a usage series into one entry per UTC day over the last `days`, with
// empty days filled in so the time axis is continuous.
export function dailyTotals(series, days = 30) {
  const totals = new Map();
  for (const r of series) {
    const current = totals.get(Number(r.day)) || { cost: 0, requests: 0, tokens: 0 };
    current.cost += Number(r.billed_cost_usd);
    current.requests += Number(r.requests || 0);
    current.tokens += Number(r.tokens || 0);
    totals.set(Number(r.day), current);
  }
  const today = Math.floor(nowSeconds() / DAY) * DAY;
  const first = Math.min(today - days * DAY, ...totals.keys());
  const out = [];
  for (let d = first; d <= today; d += DAY) out.push([d, totals.get(d) || { cost: 0, requests: 0, tokens: 0 }]);
  return out;
}
// Per-model totals of a usage series, largest spend first.
export function modelTotals(series) {
  const models = new Map();
  for (const r of series) {
    const m = models.get(r.model) || { model: r.model, cost: 0, upstream: 0, requests: 0, tokens: 0 };
    m.cost += Number(r.billed_cost_usd);
    m.upstream += Number(r.upstream_cost_usd || 0);
    m.requests += Number(r.requests || 0);
    m.tokens += Number(r.tokens || 0);
    models.set(r.model, m);
  }
  return [...models.values()].sort((a, b) => b.cost - a.cost || b.requests - a.requests);
}
export const seriesTotals = series => series.reduce((t, r) => ({
  cost: t.cost + Number(r.billed_cost_usd),
  requests: t.requests + Number(r.requests || 0),
  tokens: t.tokens + Number(r.tokens || 0),
}), { cost: 0, requests: 0, tokens: 0 });

let chartSeq = 0;
export function chart(series, { days = 30, compact = false } = {}) {
  if (!series.length) return emptyState('No usage yet', 'Usage appears here after the first API request.');
  const entries = dailyTotals(series, days);
  const totalCost = entries.reduce((sum, [, v]) => sum + v.cost, 0);
  const mode = totalCost > 0 ? 'cost' : 'requests';
  const value = v => mode === 'cost' ? v.cost : v.requests;
  const max = Math.max(...entries.map(([, v]) => value(v)), 1e-12);
  const W = 600, H = compact ? 120 : 170, base = H - 6, top = 10;
  const step = W / entries.length;
  const barWidth = Math.max(3, Math.min(22, step * .62));
  const id = `usage-${++chartSeq}`;
  const bars = entries.map(([d, v], i) => {
    const x = step * i + step / 2;
    const height = value(v) > 0 ? Math.max(2, (value(v) / max) * (base - top)) : 0;
    const summary = `${day(d, { weekday: 'short', month: 'short', day: 'numeric' })}|${usd(v.cost)} billed|${plural(v.requests, 'request')}|${count(v.tokens)} tokens`;
    return `<g class="chart-column" tabindex="0" data-chart-x="${(x / W).toFixed(4)}" data-chart-summary="${esc(summary)}"><rect class="chart-hit" x="${(step * i).toFixed(1)}" y="0" width="${step.toFixed(1)}" height="${base}"/>${height ? `<rect class="chart-bar" x="${(x - barWidth / 2).toFixed(1)}" y="${(base - height).toFixed(1)}" width="${barWidth.toFixed(1)}" height="${height.toFixed(1)}" rx="2"/>` : ''}<title>${esc(summary.replaceAll('|', ', '))}</title></g>`;
  }).join('');
  const mid = entries[Math.floor(entries.length / 2)][0];
  return `<div class="chart-wrap${compact ? ' compact' : ''}">
    <div class="chart-legend"><span><i></i>${mode === 'cost' ? `Billed per day, last ${days} days` : `Requests per day, last ${days} days (nothing billed)`}</span><strong>${mode === 'cost' ? esc(usd(totalCost)) : count(entries.reduce((sum, [, v]) => sum + v.requests, 0))}</strong></div>
    <svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-labelledby="${id}-title"><title id="${id}-title">${mode === 'cost' ? 'Daily billed cost' : 'Daily request count'}</title>
      <line x1="0" y1="${base}" x2="${W}" y2="${base}"/>
      ${bars}
    </svg>
    <div class="chart-tooltip" role="status" aria-live="polite" hidden></div>
    <div class="chart-foot"><span>${esc(day(entries[0][0]))}</span><span>${esc(day(mid))}</span><span>${esc(day(entries[entries.length - 1][0]))}</span></div>
  </div>`;
}

export function wireCharts(root) {
  root.querySelectorAll('.chart-wrap').forEach(wrap => {
    const tooltip = wrap.querySelector('.chart-tooltip');
    const show = column => {
      const [heading, ...lines] = column.dataset.chartSummary.split('|');
      tooltip.innerHTML = `<strong>${esc(heading)}</strong>${lines.map(line => `<span>${esc(line)}</span>`).join('')}`;
      tooltip.hidden = false;
      // Keep the tooltip inside the chart: anchor it at the column, clamped.
      const x = Number(column.dataset.chartX);
      tooltip.style.left = `${Math.min(Math.max(x * 100, 16), 84)}%`;
      column.classList.add('active');
    };
    const hide = column => {
      tooltip.hidden = true;
      column.classList.remove('active');
    };
    wrap.querySelectorAll('.chart-column').forEach(column => {
      column.addEventListener('mouseenter', () => show(column));
      column.addEventListener('focus', () => show(column));
      column.addEventListener('mouseleave', () => hide(column));
      column.addEventListener('blur', () => hide(column));
    });
  });
}

// Spend per model as a table with each model's share of the total.
export function modelTable(series, { upstream = false } = {}) {
  const models = modelTotals(series);
  const total = models.reduce((s, m) => s + m.cost, 0);
  const columns = [
    ['Model', m => `<code>${esc(m.model || '-')}</code>`, 'wrap'],
    ['Requests', m => `<span class="num">${count(m.requests)}</span>`, 'end'],
    ['Tokens', m => `<span class="num">${count(m.tokens)}</span>`, 'end'],
    ['Billed', m => `<span class="num">${esc(usd(m.cost))}</span>`, 'end'],
  ];
  if (upstream) columns.push(['Upstream', m => `<span class="num">${esc(usd(m.upstream))}</span>`, 'end']);
  columns.push(['Share', m => `<span class="share"><span class="share-bar"><i data-share="${total > 0 ? Math.round((m.cost / total) * 100) : 0}"></i></span><span class="num">${percent(m.cost, total)}</span></span>`]);
  return table(columns, models, { empty: ['No usage yet', 'Model totals appear after the first request.'] });
}
// Share bars are sized with CSSOM (the CSP forbids inline style attributes).
export function wireShares(root) {
  root.querySelectorAll('[data-share]').forEach(i => { i.style.width = `${i.dataset.share}%`; });
}
