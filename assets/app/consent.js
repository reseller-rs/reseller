// The OAuth consent page.
import { api } from './api.js';
import { esc, shortId } from './format.js';
import { ico, withIcon } from './icons.js';
import { secrets } from './keys.js';
import { clickwrap } from './links.js';
import { signup } from './signup.js';
import { consentSkeleton } from './skeletons.js';
import { brandName, CUSTOMER_STORE, main } from './state.js';
import { alertBox } from './ui.js';

/* OAuth consent
   /oauth/authorize?... is opened by an MCP client. The page shows who is asking,
   lets the user prove which account to use (stored session, pasted credential, or
   a brand-new account), and posts the decision. The server answers with the URL to
   send the browser back to. */

const maskSecret = t => `${t.slice(0, t.startsWith('dash_') ? 9 : 15)}...`;
// Redirects come from the server, but never navigate to script-capable schemes.
function safeRedirect(url) {
  try {
    const u = new URL(url, location.origin);
    return ['javascript:', 'data:', 'vbscript:', 'file:', 'blob:'].includes(u.protocol) ? '' : u.href;
  } catch {
    return '';
  }
}
const httpsUrl = v => {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' ? u : null;
  } catch {
    return null;
  }
};

function consentFrame(inner) {
  main.innerHTML = `<div class="consent"><section class="card consent-card" aria-labelledby="consent-title">${inner}</section></div>`;
  main.removeAttribute('aria-busy');
  const heading = main.querySelector('#consent-title');
  heading?.setAttribute('tabindex', '-1');
  heading?.focus({ preventScroll: true });
}
function consentMessage({ ok = false, title, text, redirect = '', returnLabel = 'Return to app' }) {
  consentFrame(`<div class="consent-state" role="${ok ? 'status' : 'alert'}">
      <div class="badge${ok ? '' : ' bad'}" aria-hidden="true">${ico(ok ? 'check' : 'alert', 26)}</div>
      <h1 id="consent-title">${esc(title)}</h1>
      <p>${esc(text)}</p>
      <div class="actions">${redirect
        ? `<button type="button" class="primary" data-return>${esc(returnLabel)}</button>`
        : `<a class="button ghost" href="/">Back to ${esc(brandName)}</a>`}</div>
    </div>`);
  main.querySelector('[data-return]')?.addEventListener('click', () => location.assign(redirect));
}

export async function oauthConsent() {
  const query = location.search.replace(/^\?/, '');
  main.setAttribute('aria-busy', 'true');
  main.innerHTML = consentSkeleton();
  let info;
  try {
    if (!query) throw new Error('This page opens from an app that wants to connect. Start the connection from your MCP client, such as Claude, ChatGPT, Cursor, or VS Code.');
    info = await api(`/oauth/api/authorize?${query}`);
  } catch (e) {
    consentMessage({ title: 'This request cannot be completed', text: e.message, redirect: safeRedirect(e.redirect) });
    return;
  }

  const client = info.client || {};
  const clientName = client.client_name || client.client_id || 'An application';
  const clientSite = httpsUrl(client.client_uri);
  const logo = httpsUrl(client.logo_uri);
  const brandLogo = document.querySelector('.mark')?.getAttribute('src') || '';
  const host = info.redirect_host || (() => { try { return new URL(info.redirect_uri).host; } catch { return ''; } })();
  const stored = sessionStorage.getItem(CUSTOMER_STORE) || '';
  let modes = [...(stored ? [['session', 'Continue as you'] ] : []), ['paste', 'API key or token'], ['create', 'New account']];
  let mode = modes[0][0];
  let created = null;
  let busy = false;

  consentFrame(`<form class="consent-form" novalidate>
      <div class="consent-logos" aria-hidden="true">
        <span class="consent-logo">${brandLogo ? `<img src="${esc(brandLogo)}" alt="" width="52" height="52">` : esc([...brandName][0] || '')}</span>
        <span class="consent-link"></span>
        <span class="consent-logo" id="client-logo">${logo ? `<img src="${esc(logo.href)}" alt="" width="52" height="52" referrerpolicy="no-referrer">` : esc([...clientName][0].toUpperCase())}</span>
      </div>
      <h1 class="consent-title" id="consent-title"><strong>${esc(clientName)}</strong> wants to connect to your ${esc(brandName)} account</h1>
      <p class="consent-sub">${host ? `You return to <code>${esc(host)}</code> afterwards.` : ''}${clientSite ? ` App site: <a href="${esc(clientSite.href)}" target="_blank" rel="noopener noreferrer">${esc(clientSite.host)}</a>` : ''}</p>
      <div class="consent-section">
        <h2 id="perm-title">This app will be able to</h2>
        <ul class="auth-points consent-perms" aria-labelledby="perm-title">
          <li>Generate text, speech, images, and transcripts, billed to your balance</li>
          <li>View your balance, usage, and keys</li>
        </ul>
        <p class="hint">You can disconnect it at any time from your workspace.</p>
      </div>
      <div class="consent-section">
        <h2 id="auth-title">Authorize with</h2>
        <div class="seg" role="tablist" aria-labelledby="auth-title"></div>
        <div class="consent-panel" data-panel="session" role="tabpanel" hidden>
          <div class="consent-identity"><span class="avatar" aria-hidden="true">${esc([...brandName][0] || '')}</span><div><strong id="session-name">Your signed-in account</strong><span class="hint">${esc(stored ? maskSecret(stored) : '')}</span></div></div>
        </div>
        <div class="consent-panel" data-panel="paste" role="tabpanel" hidden>
          <label for="consent-credential">API key or dashboard token</label>
          <div class="pw-field">
            <input id="consent-credential" name="credential" type="password" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="sk-res-... or dash_..." aria-describedby="credential-help">
            <button type="button" class="ghost" data-toggle-secret aria-pressed="false" aria-controls="consent-credential">Show</button>
          </div>
          <p class="field-help" id="credential-help">Sent only to ${esc(brandName)} to confirm your account. It is never shared with the app.</p>
        </div>
        <div class="consent-panel" data-panel="create" role="tabpanel" hidden>
          <div data-create-form>
            <label for="consent-name">Key name</label>
            <input id="consent-name" name="name" maxlength="80" value="${esc(clientName.slice(0, 80))}" autocomplete="off">
            <label for="consent-contact">Contact (optional)</label>
            <input id="consent-contact" name="contact" type="email" placeholder="you@example.com" autocomplete="email">
            <p class="field-help">A key unlocks paid models and higher limits. No card needed.</p>
            <div class="pow" role="status" aria-live="polite" hidden><div class="loading"><span class="spinner" aria-hidden="true"></span><span>Checking that you are human...</span></div><progress max="100" value="0"></progress></div>
            ${clickwrap('Create account')}
            <div class="actions"><button type="button" class="primary" data-make-account>${withIcon('plus', 'Create account')}</button></div>
          </div>
          <div data-created hidden>
            ${alertBox('success', 'Account created', 'Save your credentials, then choose Allow to finish connecting.', { actions: '<button type="button" class="small" data-show-secrets>Show credentials</button>' })}
          </div>
        </div>
      </div>
      <div class="consent-error" role="alert" hidden></div>
      <div class="consent-buttons">
        <button type="button" class="ghost" data-deny>Deny</button>
        <button type="submit" class="primary" data-allow>Allow</button>
      </div>
      <p class="consent-foot">Only approve apps you trust.</p>
    </form>`);

  const form = main.querySelector('form');
  const errorBox = form.querySelector('.consent-error');
  const allow = form.querySelector('[data-allow]');
  const deny = form.querySelector('[data-deny]');
  const input = form.querySelector('#consent-credential');
  const tablist = form.querySelector('.seg');
  form.querySelector('#client-logo img')?.addEventListener('error', e => { e.target.replaceWith(clientName[0].toUpperCase()); });

  const credential = () => mode === 'session' ? stored : mode === 'paste' ? input.value.trim() : created?.key || '';
  const showError = message => {
    errorBox.textContent = message;
    errorBox.hidden = !message;
  };
  const refresh = () => {
    allow.disabled = busy || !credential();
    deny.disabled = busy;
  };
  const paintTabs = () => {
    tablist.innerHTML = modes.map(([id, label]) => `<button type="button" role="tab" id="mode-${id}" data-mode="${id}" aria-selected="${id === mode}" aria-controls="panel-${id}" tabindex="${id === mode ? 0 : -1}">${esc(label)}</button>`).join('');
    form.querySelectorAll('[data-panel]').forEach(p => {
      p.id = `panel-${p.dataset.panel}`;
      p.setAttribute('aria-labelledby', `mode-${p.dataset.panel}`);
      p.hidden = p.dataset.panel !== mode;
    });
    tablist.querySelectorAll('[data-mode]').forEach((b, i, all) => {
      b.onclick = () => setMode(b.dataset.mode);
      b.onkeydown = e => {
        const target = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
        if (target === undefined) return;
        e.preventDefault();
        const next = all[(target + all.length) % all.length];
        next.focus();
        next.click();
      };
    });
  };
  function setMode(next) {
    mode = next;
    showError('');
    paintTabs();
    refresh();
  }
  paintTabs();
  refresh();
  input.addEventListener('input', () => { showError(''); refresh(); });
  form.querySelector('[data-toggle-secret]').onclick = e => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    e.currentTarget.textContent = show ? 'Hide' : 'Show';
    e.currentTarget.setAttribute('aria-pressed', String(show));
    input.focus();
  };

  // A stored session is checked in the background: show who it is, or drop it when stale.
  if (stored) {
    api('/v1/account', 'GET', undefined, { token: stored }).then(v => {
      const name = form.querySelector('#session-name');
      if (name) name.textContent = `Continue as ${v.account?.contact || shortId(v.account?.id)}`;
    }).catch(e => {
      if (e.status !== 401 && e.status !== 403) return;
      modes = modes.filter(([id]) => id !== 'session');
      if (mode === 'session') mode = 'paste';
      paintTabs();
      refresh();
      showError('Your saved session has expired. Paste a key or create an account.');
    });
  }

  // New account: reuse the in-browser signup, then authorize with the key it returns.
  const makeButton = form.querySelector('[data-make-account]');
  makeButton.onclick = async () => {
    const pow = form.querySelector('.pow');
    const bar = pow.querySelector('progress');
    showError('');
    makeButton.disabled = true;
    busy = true;
    refresh();
    pow.hidden = false;
    try {
      created = await signup({ name: form.querySelector('#consent-name').value.trim() || clientName.slice(0, 80), contact: form.querySelector('#consent-contact').value.trim(), accept_terms: true }, p => { bar.value = Math.round(p * 100); });
      form.querySelector('[data-create-form]').hidden = true;
      form.querySelector('[data-created]').hidden = false;
      secrets(created, { embedded: true });
    } catch (e) {
      showError(e.message);
    } finally {
      pow.hidden = true;
      makeButton.disabled = false;
      busy = false;
      refresh();
    }
  };
  form.querySelector('[data-show-secrets]').onclick = () => created && secrets(created, { embedded: true });

  const finish = (decision, redirect) => {
    const target = safeRedirect(redirect);
    if (decision === 'allow') {
      consentMessage({ ok: true, title: `${clientName} is connected`, text: `You can close this tab and return to ${clientName}.`, redirect: target, returnLabel: `Return to ${clientName}` });
    } else {
      consentMessage({ ok: true, title: 'Access denied', text: `${clientName} was not given access. You can close this tab.`, redirect: target, returnLabel: `Return to ${clientName}` });
    }
    if (target) location.assign(target);
  };
  const decide = async decision => {
    if (busy) return;
    showError('');
    busy = true;
    const label = (decision === 'allow' ? allow : deny);
    const original = label.textContent;
    label.textContent = decision === 'allow' ? 'Authorizing...' : 'Denying...';
    allow.disabled = deny.disabled = true;
    form.setAttribute('aria-busy', 'true');
    try {
      const v = await api('/oauth/api/authorize', 'POST', { query, decision, credential: credential() });
      finish(decision, v.redirect);
    } catch (e) {
      if (decision === 'deny' && info.redirect_uri) {
        // Denying needs no account. Fall back to the standard OAuth error redirect.
        try {
          const u = new URL(info.redirect_uri);
          u.searchParams.set('error', 'access_denied');
          const state = new URLSearchParams(query).get('state');
          if (state) u.searchParams.set('state', state);
          finish('deny', u.href);
          return;
        } catch { /* fall through to the error message */ }
      }
      label.textContent = original;
      showError(e.message);
      if (mode === 'paste' && e.status === 401) input.focus();
    } finally {
      busy = false;
      form.removeAttribute('aria-busy');
      if (form.isConnected) refresh();
    }
  };
  form.addEventListener('submit', e => {
    e.preventDefault();
    if (credential()) decide('allow');
  });
  deny.onclick = () => decide('deny');
}
