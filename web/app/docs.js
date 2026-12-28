// The docs page.
import { api } from './api.js';
import { codeBlock, snippetTabs, wireDocs } from './code.js';
import { esc } from './format.js';
import {
  ACCOUNT_DOCS, apiSnippets, ENDPOINT_DOCS, endpointTable, ERROR_DOCS, exampleModels, FREE_ERROR_DOCS,
  freeChatModel, freeModels, freeSnippets, MCP_TOOL_DOCS, mcpOauth, mcpPanel, modelCatalog,
} from './guides.js';
import { withIcon } from './icons.js';
import { keyForm } from './keys.js';
import { copyable, legalLink } from './links.js';
import { skeleton, skTable } from './skeletons.js';
import { brandName, CUSTOMER_STORE, main } from './state.js';
import { facts, table, wireCopies } from './ui.js';

const DOC_SECTIONS = [
  ['quick-start', 'Quick start'],
  ['authentication', 'Authentication'],
  ['free-tier', 'Free tier'],
  ['models', 'Models'],
  ['endpoints', 'Endpoints'],
  ['examples', 'Examples'],
  ['billing', 'Billing and balance'],
  ['errors', 'Errors and limits'],
  ['account-api', 'Account API'],
  ['mcp', 'MCP for agents'],
];

const quickStartCode = (base, model) => codeBlock(`export RESELLER_KEY="sk-res-..."\ncurl ${base}/chat/completions \\\n  -H "Authorization: Bearer $RESELLER_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model": "${model}", "messages": [{"role": "user", "content": "Hello"}]}'`, 'Terminal');

// Contents column: highlights the section in view and folds on narrow screens.
export function wireToc(root) {
  const links = new Map([...root.querySelectorAll('[data-doc-link]')].map(a => [a.dataset.docLink, a]));
  const toc = root.querySelector('.docs-nav');
  const toggle = toc.querySelector('.docs-nav-toggle');
  toggle.onclick = () => {
    const open = toc.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(open));
  };
  toc.addEventListener('click', e => {
    if (!e.target.closest('a')) return;
    toc.classList.remove('open');
    toggle.setAttribute('aria-expanded', 'false');
  });
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      links.forEach((a, id) => id === entry.target.id ? a.setAttribute('aria-current', 'location') : a.removeAttribute('aria-current'));
      toc.querySelector('[data-toc-current]').textContent = links.get(entry.target.id)?.textContent || '';
    }
  }, { rootMargin: '-15% 0px -70% 0px' });
  root.querySelectorAll('.doc-section').forEach(s => observer.observe(s));
}

export async function docs() {
  // Same-tab workspace session, if any, to show the caller's own models.
  const session = sessionStorage.getItem(CUSTOMER_STORE) || '';
  const base = `${location.origin}/v1`;
  const m = exampleModels();
  const modelsSlot = session
    ? skeleton(skTable(5, 4), 'Loading your models')
    : `<div class="callout info"><strong>Your model list</strong><p>Sign in to the <a href="/workspace/">workspace</a> in this tab to see the models your key can use here, or call the endpoint below.</p></div>`;
  main.innerHTML = `
    <div class="docs-layout">
      <nav class="docs-nav" aria-label="Documentation">
        <button type="button" class="docs-nav-toggle" aria-expanded="false" aria-controls="docs-toc"><span>On this page</span><strong data-toc-current>${esc(DOC_SECTIONS[0][1])}</strong></button>
        <div class="eyebrow">On this page</div>
        <ol id="docs-toc">${DOC_SECTIONS.map(([id, label]) => `<li${id === 'free-tier' ? ' hidden' : ''}><a href="#${id}" data-doc-link="${id}">${esc(label)}</a></li>`).join('')}</ol>
        <div class="docs-nav-legal">${legalLink('terms', { label: 'Terms', icon: 'file' })}${legalLink('privacy', { label: 'Privacy', icon: 'lock' })}</div>
      </nav>
      <article class="docs-body">
        <header class="docs-hero">
          <div class="docs-hero-main">
            <div class="eyebrow">${esc(brandName)} API</div>
            <h1>Developer docs</h1>
            <p class="lead">One OpenAI-compatible API for text, speech, transcription, and images. Change the base URL and key, keep your code.</p>
            <div class="actions">${session ? `<a class="button primary" href="/workspace/#keys">${withIcon('key', 'API keys')}</a>` : `<button type="button" class="primary" data-create>${withIcon('key', 'Get an API key')}</button><a class="button ghost" href="/workspace/">${withIcon('grid', 'Sign in')}</a>`}<a class="button ghost" href="#quick-start">${withIcon('terminal', 'Quick start')}</a></div>
          </div>
          <div class="connect-card" role="group" aria-label="Connection details">
            <div class="connect-row"><span class="label">Base URL</span>${copyable(base, 'Base URL')}</div>
            <div class="connect-row"><span class="label">MCP URL</span>${copyable(`${location.origin}/mcp`, 'MCP endpoint')}</div>
            <div class="connect-row"><span class="label">Auth header</span>${copyable('Authorization: Bearer $RESELLER_KEY', 'Auth header')}</div>
          </div>
        </header>

        <section id="quick-start" class="doc-section">
          <h2>Quick start</h2>
          <ol class="start-steps">
            <li class="card"><span class="step-num">1</span><div><h3>Get a key</h3><p>${session ? 'Create one in the workspace under API keys.' : 'Create an account. A short proof of work runs in your browser, no card needed.'} <span data-free-hint hidden>Free models need no key, see <a href="#free-tier">Free tier</a>.</span></p></div></li>
            <li class="card"><span class="step-num">2</span><div><h3>Export it</h3><p>Store it as <code>RESELLER_KEY</code> in your shell or secret store.</p></div></li>
            <li class="card"><span class="step-num">3</span><div><h3>Call the API</h3><p>Point your SDK at the base URL and send a request.</p></div></li>
          </ol>
          <div id="doc-quick">${quickStartCode(base, m.chat)}</div>
        </section>

        <section id="authentication" class="doc-section">
          <h2>Authentication</h2>
          <p>Paid models need a credential, sent as a bearer token: <code>Authorization: Bearer sk-res-...</code>. The <code>x-api-key</code> header works as well. Free models need none.</p>
          ${facts([
            ['No key', 'Send no credential, or any value that starts with neither <code>sk-res-</code> nor <code>dash_</code> (for SDKs that insist on a key, use <code>free</code>). You can call free models only, within the free-tier limits. A paid model answers <code>401 api_key_required</code>.'],
            ['API key', 'Starts with <code>sk-res-</code>. Calls the API and the MCP generation tools. Shown once when created or rotated.'],
            ['Unknown key', 'A value that starts with <code>sk-res-</code> but is not a valid key answers <code>401 invalid_api_key</code>. It is never treated as anonymous.'],
            ['Dashboard token', 'Starts with <code>dash_</code>. Signs in to the workspace and manages the account (keys, usage, billing, MCP account tools). It cannot call generation endpoints.'],
            ['Several keys', 'All keys of an account share one balance. Create one key per app to see spend per app.'],
            ['Administrator token', 'The operator token is also accepted on <code>/v1</code> and <code>/mcp</code> as an unbilled operator credential. Nothing is charged to any account.'],
          ])}
          <p class="hint">Lost a key? Rotate it under API keys. The old secret stops working at once.</p>
        </section>

        <section id="free-tier" class="doc-section" hidden>
          <h2>Free tier</h2>
          <p>Use free models without a key. Get a key to use paid models and higher limits. Free models are never billed.</p>
          <div id="doc-free"></div>
          ${facts([
            ['Which models', 'Models with <code>"tier": "free"</code> in <code>GET /v1/models</code>. Without a credential, the list shows free models only. A request with no <code>model</code> field uses the free default.'],
            ['Limits per client', 'Requests per minute, requests per day, tokens per day, requests in flight at once, and a cap on output tokens and request size. The operator sets the numbers, and every response shows your remaining allowance in the headers below.'],
            ['Who is one client', 'Your IP address. IPv6 addresses are grouped by their /64 prefix, so one network shares one allowance. Accounts that have paid, or that the operator trusts, get their own allowance. Extra accounts on one network do not add allowance.'],
            ['Output length', '<code>max_tokens</code>, <code>max_completion_tokens</code>, and <code>max_output_tokens</code> are lowered to the free cap, and the cap is added when a request has none. Reasoning effort is capped as well.'],
            ['Rate headers', '<code>x-ratelimit-limit-requests</code>, <code>x-ratelimit-remaining-requests</code>, and <code>x-ratelimit-reset-requests</code> describe the per-minute window. <code>RateLimit-Policy</code> and <code>RateLimit</code> (IETF draft fields) list the minute and the day windows.'],
            ['Retry', 'Over-limit requests fail at once and are never queued. The answer carries <code>Retry-After</code> (seconds) and <code>retry-after-ms</code>. The OpenAI SDKs wait that long and retry on their own. <code>free_quota_exceeded</code> (daily limit) sends <code>x-should-retry: false</code>, so do not loop on it.'],
          ])}
          ${table([
            ['Status', r => `<strong class="num">${esc(r[0])}</strong>`],
            ['Code', r => `<code>${esc(r[1])}</code>`],
            ['When', r => esc(r[2]), 'wrap'],
            ['What to do', r => esc(r[3]), 'wrap'],
          ], FREE_ERROR_DOCS)}
        </section>

        <section id="models" class="doc-section">
          <h2>Models</h2>
          <p>Send the model ID in the <code>model</code> field. <code>GET /v1/models</code> lists the models your key may use, in the OpenAI format. Each entry has a <code>tier</code> (<code>free</code> or <code>paid</code>) and <code>architecture.capability</code>.</p>
          <div id="doc-models">${modelsSlot}</div>
          ${codeBlock(`curl ${base}/models -H "Authorization: Bearer $RESELLER_KEY"`)}
        </section>

        <section id="endpoints" class="doc-section">
          <h2>Endpoints</h2>
          <p>Requests and responses follow the OpenAI API, including streaming. Upstream errors keep the OpenAI error shape.</p>
          ${endpointTable(ENDPOINT_DOCS)}
          <p class="hint"><a href="/v1">GET /v1</a> returns a machine-readable route list.</p>
        </section>

        <section id="examples" class="doc-section">
          <h2>Examples</h2>
          <p>Each example reads the key from <code>$RESELLER_KEY</code><span id="doc-examples-note"></span>.</p>
          <div id="doc-examples">${snippetTabs(apiSnippets(m))}</div>
        </section>

        <section id="billing" class="doc-section">
          <h2>Billing and balance</h2>
          <ul class="doc-list">
            <li>Each request is priced from its reported usage (tokens, characters, audio seconds, or images) and counted against your monthly quota.</li>
            <li>A plan gives a monthly quota that resets each month. Top-ups and codes add usage on top. The quota is used first, then top-ups, which never expire.</li>
            <li>Free models are never billed and never touch your quota or balance.</li>
            <li>A request that runs past the remaining balance completes. The difference is recorded as debt and settled from the next top-up.</li>
            <li>When the quota and top-ups are used up, calls return <code>402 insufficient_quota</code> with next steps in the message.</li>
            <li>Every charge is listed per request in the workspace under Requests, and <code>GET /v1/account</code> returns the quota and balance.</li>
          </ul>
        </section>

        <section id="errors" class="doc-section">
          <h2>Errors and limits</h2>
          <p>Errors use the OpenAI shape: <code>{"error": {"message", "type", "param", "code"}}</code>. Every <code>429</code> carries a <code>Retry-After</code> header in seconds. A <code>503 capacity_exhausted</code> does too, and free-tier answers add <code>retry-after-ms</code>.</p>
          ${table([
            ['Status', r => `<strong class="num">${esc(r[0])}</strong>`],
            ['Type', r => `<code>${esc(r[1])}</code>`],
            ['Code', r => r[2] === '-' ? '<span class="muted">-</span>' : r[2].split(', ').map(c => `<code>${esc(c)}</code>`).join(' '), 'wrap'],
            ['Meaning', r => esc(r[3]), 'wrap'],
          ], ERROR_DOCS)}
        </section>

        <section id="account-api" class="doc-section">
          <h2>Account API</h2>
          <p>Manage the account from code with the API key or the dashboard token.</p>
          ${endpointTable(ACCOUNT_DOCS)}
        </section>

        <section id="mcp" class="doc-section">
          <h2>MCP for agents</h2>
          <p>Agents connect over the Model Context Protocol (Streamable HTTP, POST only). Generation tools are billed like API calls.</p>
          <h3 class="docs-title" id="mcp-oauth">Connect with OAuth</h3>
          <p>Most clients only need the URL. Paste <code>${esc(location.origin)}/mcp</code> into Claude, ChatGPT, Cursor, or VS Code as a remote MCP server. The client opens a consent page in your browser. Sign in with an API key or dashboard token, or create an account, and choose Allow. Connected apps are listed in the workspace under Connect, where you can revoke them.</p>
          ${mcpOauth()}
          <h3 class="docs-title" id="mcp-static">Static Bearer key and local bridge</h3>
          ${mcpPanel('$RESELLER_KEY')}
          <div class="callout info"><strong>Operator credential</strong><p>The administrator token also works on <code>/v1</code> and <code>/mcp</code> as an unbilled operator credential. Use it for testing and support, not for customers.</p></div>
          <h3 class="docs-title" id="mcp-tools">Tools</h3>
          ${table([['Tool', r => `<code>${esc(r[0])}</code>`], ['Credential', r => esc(r[1])], ['Description', r => esc(r[2]), 'wrap']], MCP_TOOL_DOCS)}
        </section>
      </article>
    </div>`;
  wireDocs(main);
  wireCopies(main);
  main.querySelector('[data-create]')?.addEventListener('click', keyForm);
  wireToc(main);
  freeModels().then(list => {
    const model = freeChatModel(list);
    if (!model) return;
    const section = main.querySelector('#free-tier');
    section.hidden = false;
    main.querySelector('[data-free-hint]').hidden = false;
    main.querySelector('[data-doc-link="free-tier"]').parentElement.hidden = false;
    main.querySelector('#doc-free').innerHTML = `${snippetTabs(freeSnippets(model))}<p class="hint">Free models: ${list.map(x => `<code>${esc(x.id)}</code>`).join(', ')}</p>`;
    wireDocs(main);
    wireCopies(main);
    if (location.hash === '#free-tier') section.scrollIntoView();
  });
  if (location.hash && location.hash !== '#free-tier') document.getElementById(location.hash.slice(1))?.scrollIntoView();
  if (!session) return;
  // The model list arrives after the page: fill its slots in place.
  const slot = main.querySelector('#doc-models');
  slot.setAttribute('aria-busy', 'true');
  try {
    const models = (await api('/v1/account/models', 'GET', undefined, { token: session })).data || [];
    const ex = exampleModels(models);
    slot.innerHTML = modelCatalog(models);
    main.querySelector('#doc-examples').innerHTML = snippetTabs(apiSnippets(ex));
    main.querySelector('#doc-examples-note').textContent = ' and uses a model from your list';
    main.querySelector('#doc-quick').innerHTML = quickStartCode(base, ex.chat);
    wireDocs(main);
    wireCopies(main);
  } catch {
    slot.innerHTML = `<div class="callout info"><strong>Your model list</strong><p>Your workspace session expired. <a href="/workspace/">Sign in again</a> to list your models here.</p></div>`;
  } finally {
    slot.removeAttribute('aria-busy');
  }
}
