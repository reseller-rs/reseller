// Landing page and sign-in.
import { api, endpoint } from './api.js';
import { codeBlock, snippetTabs, wireDocs } from './code.js';
import { esc } from './format.js';
import { apiSnippets, freeChatModel, freeModels, freeSnippets } from './guides.js';
import { renderHeader } from './header.js';
import { ico, withIcon } from './icons.js';
import { keyForm } from './keys.js';
import { planFaq, pricingSection, setRequestEstimate } from './plans.js';
import { shell } from './shell.js';
import { plansSkeleton } from './skeletons.js';
import { admin, brand, brandName, main, session, store } from './state.js';
import { bindForm, wireCopies } from './ui.js';

const FEATURES = [
  ['terminal', 'OpenAI-compatible', 'Use the SDK you already have. Change the base URL and the key.'],
  ['grid', 'Text, speech, and images', 'Chat, transcription, speech, and image models behind one endpoint.'],
  ['list', 'Every request on record', 'See tokens, status, and charges for each call in your workspace.'],
  ['key', 'Keys you control', 'Create, rename, block, and rotate keys without touching your apps.'],
  ['link', 'MCP ready', 'Connect Claude, ChatGPT, Cursor, or VS Code and approve in your browser.'],
  ['shield', 'Prepaid and predictable', 'Plans are prepaid with no auto-renewal, so there are no surprise bills.'],
];
const sectionTitle = (eyebrow, title, sub = '') => `<div class="section-title"><div class="eyebrow">${esc(eyebrow)}</div><h2>${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div>`;

export async function landing() {
  main.innerHTML = `
    <section class="hero">
      <div class="hero-copy">
        <div class="eyebrow">${esc(brand.hero_eyebrow || 'One endpoint, many models')}</div>
        <h1>${brand.hero_title ? esc(brand.hero_title) : 'Intelligence,<br>on your terms<span class="accent">.</span>'}</h1>
        <p>${esc(brand.hero_text || 'Language, speech, audio, and images through one familiar API. Create a key, connect your app, and stay in control of every request.')}</p>
        <div class="actions start">
          <button type="button" class="primary large" id="create">${withIcon('key', 'Get an API key')}</button>
          <a class="button large" href="/docs/">${withIcon('book', 'Read the docs')}</a>
        </div>
        <ul class="chips" aria-label="Highlights"><li>${ico('check')}OpenAI-compatible</li><li>${ico('check')}No card to start</li><li>${ico('check')}MCP ready</li><li>${ico('check')}Per-request history</li></ul>
      </div>
      <div class="hero-code">${codeBlock(`curl ${location.origin}/v1/chat/completions \\
  -H "Authorization: Bearer $RESELLER_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "your-model",
    "messages": [{
      "role": "user",
      "content": "Build something great."
    }],
    "stream": true
  }'`, { label: 'Quick start: cURL', lang: 'bash' })}</div>
    </section>
    <section class="home-section" id="how-it-works">
      ${sectionTitle('How it works', 'Your first request in three steps')}
      <ol class="start-steps">
        <li class="card"><span class="step-icon">${ico('key', 20)}</span><div><h3><span class="step-count">1.</span> Create a key</h3><p>Choose Get an API key. A short check runs in your browser. No card needed.</p></div></li>
        <li class="card"><span class="step-icon">${ico('terminal', 20)}</span><div><h3><span class="step-count">2.</span> Call the API</h3><p>Point any OpenAI SDK at <code>${esc(location.origin)}/v1</code> and send the key as a bearer token.</p></div></li>
        <li class="card"><span class="step-icon">${ico('link', 20)}</span><div><h3><span class="step-count">3.</span> Connect an agent</h3><p>Paste <code>${esc(location.origin)}/mcp</code> into Claude, ChatGPT, Cursor, or VS Code and approve in your browser.</p></div></li>
      </ol>
    </section>
    <section class="home-section" id="free-start" hidden>
      ${sectionTitle('Try it free', 'No key needed', 'Use free models without a key. Get a key to use paid models and higher limits.')}
      <div class="card">
        <div class="card-head"><h3>Call a free model</h3><a class="button ghost small" href="/docs/#free-tier">${withIcon('book', 'Limits and details')}</a></div>
        <div id="free-start-code"></div>
      </div>
    </section>
    <section class="home-section get-started" id="get-started">
      ${sectionTitle('Quick start', 'Copy, paste, run')}
      <div class="card">
        <div class="card-head"><h3>Call the API</h3><a class="button ghost small" href="/docs/#examples">${withIcon('book', 'All examples')}</a></div>
        ${snippetTabs(apiSnippets())}
      </div>
    </section>
    <section class="home-section" id="features">
      ${sectionTitle('Features', 'Everything you need, nothing you do not')}
      <ul class="features">${FEATURES.map(([icon, title, text]) => `<li class="card feature"><span class="step-icon">${ico(icon, 20)}</span><h3>${esc(title)}</h3><p>${esc(text)}</p></li>`).join('')}</ul>
    </section>
    <section class="home-section" id="pricing">
      ${sectionTitle('Pricing', 'Choose your plan', 'Prepaid plans with a monthly quota of usage.')}
      <div id="plans" aria-busy="true">${plansSkeleton()}</div>
    </section>
    <section class="home-section" id="faq" hidden>
      ${sectionTitle('FAQ', 'Common questions')}
      <div id="faq-slot"></div>
    </section>
    <section class="home-section final-cta">
      <div class="card cta-card">
        <div><h2>Ready to build?</h2><p>Create a key in under a minute and make your first request.</p></div>
        <div class="actions"><a class="button" href="/docs/">${withIcon('book', 'Read the docs')}</a><button type="button" class="primary" id="create-final">${withIcon('key', 'Get an API key')}</button></div>
      </div>
    </section>`;
  document.querySelector('#create').onclick = keyForm;
  document.querySelector('#create-final').onclick = keyForm;
  wireDocs(main);
  freeModels().then(list => {
    const model = freeChatModel(list);
    const section = document.querySelector('#free-start');
    if (!model || !section) return;
    section.querySelector('#free-start-code').innerHTML = snippetTabs(freeSnippets(model));
    section.hidden = false;
    wireDocs(section);
    wireCopies(section);
  });
  const slot = document.querySelector('#plans');
  try {
    const v = await api('/v1/plans');
    setRequestEstimate(v.request_estimate_usd);
    const methods = v.payment_methods || [];
    slot.innerHTML = pricingSection(v.plans, methods, undefined, { faq: false });
    if (v.plans.length) {
      document.querySelector('#faq-slot').innerHTML = planFaq(v.plans, methods);
      document.querySelector('#faq').hidden = false;
    }
  } catch (e) {
    slot.innerHTML = `<div class="card error"><strong>Plans could not be loaded</strong><p>${esc(e.message)}</p></div>`;
  } finally {
    slot.removeAttribute('aria-busy');
  }
}

export function login() {
  const intro = admin
    ? `<section class="auth-intro">
        <div class="eyebrow">Operator console</div>
        <h1>Run the<br>platform<span class="accent">.</span></h1>
        <p class="muted">Manage accounts, plans, redeem codes, payments, and every request from one place.</p>
      </section>`
    : `<section class="auth-intro">
        <div class="eyebrow">Your API workspace</div>
        <h1>Your keys.<br>Your usage.<span class="accent"> One balance.</span></h1>
        <p class="muted">Sign in with an API key or dashboard token to manage keys, redeem credit, and watch every request.</p>
        <ul class="auth-points">
          <li>Create, block, and rotate keys</li>
          <li>Track tokens, spend, and history</li>
          <li>Redeem codes and prepaid plans</li>
        </ul>
      </section>`;
  main.innerHTML = `
    <div class="auth">
      ${intro}
      <section class="auth-panel">
        <form class="card auth-card">
          <div class="eyebrow">${esc(admin ? `${brandName} administrator` : `Sign in to ${brandName}`)}</div>
          <h2>Welcome back<span class="accent">.</span></h2>
          <label for="login-token">${admin ? 'Administrator token' : 'API key or dashboard token'}</label>
          <input id="login-token" name="token" type="password" autocomplete="off" required>
          <p class="field-help">Credentials stay in this browser tab for the session.</p>
          <div class="actions full"><button class="primary" type="submit">${withIcon('logout', `Open ${admin ? 'console' : 'workspace'}`)}</button></div>
        </form>
        ${admin ? '' : `
        <div class="auth-alt">
          <div>
            <div class="label">New here?</div>
            <div class="hint">Create an account to get a key for paid models and higher limits. No card required.</div>
          </div>
          <button type="button" id="create" class="button ghost">${withIcon('plus', 'Create a new account')}</button>
        </div>`}
      </section>
    </div>`;
  bindForm(main.querySelector('form'), async b => {
    session.token = b.token.trim();
    try {
      await api(endpoint(admin ? 'overview' : 'account'));
    } catch (e) {
      session.token = '';
      throw e;
    }
    sessionStorage.setItem(store, session.token);
    renderHeader();
    await shell();
  });
  document.querySelector('#create')?.addEventListener('click', keyForm);
}
