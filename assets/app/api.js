// HTTP client of the management APIs.
import { admin, session } from './state.js';

const ERROR_HINTS = {
  rotate_cooldown: 'This key was created or rotated too recently to rotate again.',
  key_creation_daily_limit: 'Daily limit for creating or rotating keys reached.',
  signup_cooldown: 'Please wait a little before creating another account.',
  pow_required: 'Human verification is required. Please try again.',
  pow_invalid: 'Human verification failed. Please try again.',
  pow_replayed: 'That verification was already used. Please try again.',
  signup_disabled: 'Self-service signup is currently disabled.',
  product_id_in_use: 'That store product ID is already used by another plan.',
};
export function apiError(r, v) {
  const code = v?.error?.code || v?.error?.type || '';
  let message = v?.error?.message || ERROR_HINTS[code] || `Request failed (${r.status})`;
  const wait = Number.parseInt(r.headers.get('retry-after'), 10);
  if (r.status === 429) {
    if (!v?.error?.message && !ERROR_HINTS[code]) message = 'Too many requests. Please slow down.';
    if (wait > 0) message = `${message.replace(/[.!]?$/, '.')} Try again in ${wait >= 7200 ? `${Math.ceil(wait / 3600)} hours` : wait >= 120 ? `${Math.ceil(wait / 60)} minutes` : `${wait} second${wait === 1 ? '' : 's'}`}.`;
  }
  return Object.assign(new Error(message), { status: r.status, code, retryAfter: wait > 0 ? wait : null, redirect: typeof v?.redirect === 'string' ? v.redirect : '' });
}

export async function api(path, method = 'GET', data, options = {}) {
  const headers = {};
  const credential = options.token ?? session.token;
  if (credential) headers[admin ? 'x-admin-token' : 'authorization'] = admin ? credential : `Bearer ${credential}`;
  if (data !== undefined) headers['content-type'] = 'application/json';
  Object.assign(headers, options.headers);
  const r = await fetch(path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data), signal: options.signal });
  // Proxies and crashes can return non-JSON bodies. Surface the status instead of a parse error.
  const v = await r.json().catch(() => null);
  if (!r.ok) throw apiError(r, v);
  if (v === null) throw new Error(`Unexpected response from server (${r.status})`);
  return v;
}
export const endpoint = name => admin ? `/admin/api/${name}` : `/v1/${name}`;
export const get = (path, signal) => api(path, 'GET', undefined, { signal });
