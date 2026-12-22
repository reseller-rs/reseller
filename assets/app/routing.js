// Provider and route health cells of the routing view.
import { count, esc, ms, nowSeconds, when } from './format.js';
import { pill } from './plans.js';
import { DASH } from './ui.js';

const CIRCUIT_TONES = { closed: ['Closed', 'ok'], half_open: ['Half open', 'warn'], open: ['Open', 'danger'] };
export const circuitPill = c => pill(...(CIRCUIT_TONES[c] || [c || 'Unknown', 'muted']));
export function providerState(p) {
  if (!p.enabled) return pill('Disabled', 'muted');
  return p.cooldown_until && p.cooldown_until > nowSeconds()
    ? `${pill('Cooling down', 'warn')}<div class="hint">Until ${when(p.cooldown_until)}</div>`
    : pill('Available', 'ok');
}
// Remaining budget per window, with the time until each resets in the tooltip.
const LIMIT_NAMES = { rpm: 'per minute', rpd: 'per day', tpm: 'tokens per minute', tpd: 'tokens per day' };
export function limitsCell(limits = {}, inFlight = 0) {
  const lines = Object.entries(LIMIT_NAMES).filter(([k]) => limits[k]).map(([k, label]) => {
    const l = limits[k];
    const low = l.limit > 0 && l.remaining / l.limit < 0.1;
    const reset = l.reset_seconds > 0 ? `resets in ${ms(l.reset_seconds * 1000)}` : 'full';
    return `<div title="${esc(reset)}"><span class="num${low ? ' low' : ''}">${count(l.remaining)}</span> <span class="hint">of ${count(l.limit)} ${esc(label)}</span></div>`;
  });
  if (limits.concurrent) lines.push(`<div><span class="num">${count(limits.concurrent.in_flight ?? inFlight)}</span> <span class="hint">of ${count(limits.concurrent.limit)} at once</span></div>`);
  return lines.length ? lines.join('') : '<span class="muted">No limits</span>';
}
export function routingUsage(u = {}) {
  const requests = Number(u.requests || 0);
  const average = requests ? `${ms(u.avg_latency_ms)} average` : '';
  return {
    requests: `<span class="num">${count(requests)}</span>${Number(u.free_requests) ? `<div class="hint">${esc(count(u.free_requests))} free</div>` : ''}`,
    failures: `<span class="num">${count(u.failures)}</span>${Number(u.rate_limited) ? `<div class="hint">${esc(count(u.rate_limited))} rate limited</div>` : ''}`,
    latency: requests ? `<span class="num">${esc(ms(u.avg_latency_ms))}</span>` : DASH,
    average,
  };
}
