// Escaping and formatting of values.

// Every server- or user-supplied value interpolated into an HTML string must go
// through esc() (text and quoted attribute values). Never build `style=` or
// `on*=` attributes: the CSP forbids them.
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => HTML_ESCAPES[c]);
const usdFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 6 });
export const usd = v => usdFormat.format(Number(v || 0));
// Money arrives as decimal strings such as "0" or "0.000000".
export const isPositive = v => Number(v) > 0;
export const DAY = 86400;
export const nowSeconds = () => Date.now() / 1000;
export const toUnix = local => local ? Math.floor(new Date(local).getTime() / 1000) : null;
export const date = v => v ? new Date(v * 1000).toLocaleString(undefined, { hour12: false, dateStyle: 'medium', timeStyle: 'short' }) : 'Never';
// Usage days are UTC midnights. Format them in UTC so the label matches the bucket.
export const day = (v, opts = { month: 'short', day: 'numeric' }) => new Date(Number(v) * 1000).toLocaleDateString(undefined, { timeZone: 'UTC', ...opts });
const relativeFormat = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
function ago(v) {
  if (!v) return 'Never';
  const diff = v - nowSeconds();
  const abs = Math.abs(diff);
  const [unit, size] = abs < 60 ? ['second', 1] : abs < 3600 ? ['minute', 60] : abs < DAY ? ['hour', 3600] : abs < 30 * DAY ? ['day', DAY] : abs < 365 * DAY ? ['month', 30 * DAY] : ['year', 365 * DAY];
  return relativeFormat.format(Math.round(diff / size), unit);
}
export const when = v => v ? `<time datetime="${esc(new Date(v * 1000).toISOString())}" title="${esc(date(v))}">${esc(ago(v))}</time>` : '<span class="muted">Never</span>';
export const localDateTime = v => {
  if (!v) return '';
  const d = new Date(Number(v) * 1000);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};
export const count = v => Number(v || 0).toLocaleString();
export const plural = (n, word) => `${count(n)} ${word}${Number(n) === 1 ? '' : 's'}`;
export const bytes = n => {
  n = Number(n || 0);
  if (n < 1024) return `${count(n)} B`;
  const units = ['KB', 'MB', 'GB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < units.length - 1);
  return `${n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`;
};
export const ms = v => {
  const n = Number(v || 0);
  return n < 1000 ? `${count(n)} ms` : `${(n / 1000).toFixed(n < 10_000 ? 2 : 1)} s`;
};
export const shortId = id => id ? `${String(id).slice(0, 8)}...` : '-';
export const percent = (part, whole) => whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '-';
