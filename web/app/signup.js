// Anonymous signup with proof of work.
import { api } from './api.js';

/* Proof of work (ALTCHA v1): find n with sha256(salt + n) == challenge. Solved on
   the main thread in async batches (CSP forbids blob workers), yielding to the UI. */
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function solveChallenge(c, onProgress, signal) {
  if (!globalThis.crypto?.subtle) throw new Error('Human verification needs a secure (HTTPS) connection.');
  const enc = new TextEncoder();
  const BATCH = 250;
  for (let start = 0; start <= c.maxnumber; start += BATCH) {
    if (signal?.aborted) throw new Error('Verification cancelled.');
    const end = Math.min(start + BATCH - 1, c.maxnumber);
    const digests = [];
    for (let n = start; n <= end; n++) digests.push(crypto.subtle.digest('SHA-256', enc.encode(c.salt + n)));
    const results = await Promise.all(digests);
    for (let i = 0; i < results.length; i++) if (hex(results[i]) === c.challenge) return start + i;
    onProgress?.(Math.min(1, (end + 1) / (c.maxnumber + 1)));
    await new Promise(r => setTimeout(r));
  }
  throw new Error('Could not complete human verification. Please try again.');
}
export async function signup(fields, onProgress, signal) {
  const c = await api('/v1/signup/challenge');
  let altcha;
  if (c.required !== false) {
    const number = await solveChallenge(c, onProgress, signal);
    altcha = btoa(JSON.stringify({ algorithm: c.algorithm, challenge: c.challenge, number, salt: c.salt, signature: c.signature }));
  }
  return api('/v1/signup', 'POST', { ...fields, ...(altcha ? { altcha } : {}) });
}
