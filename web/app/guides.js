// API and MCP reference content shared by the docs and the workspace.
import { codeBlock } from './code.js';
import { count, esc, isPositive, plural, when } from './format.js';
import { copyable } from './links.js';
import { brandName } from './state.js';
import { DASH, emptyState, table } from './ui.js';

// Example model names for the snippets, chosen by what each model really does.
// `known` is false when no model list is available: placeholders are then shown.
export function exampleModels(models = []) {
  const first = {};
  models.forEach(m => {
    const kind = modelKind(m);
    if (kind && !first[kind]) first[kind] = m.id;
  });
  return {
    chat: first.chat || 'your-model',
    tts: first.speech || 'your-tts-model',
    stt: first.transcription || 'your-stt-model',
    image: first.image || 'your-image-model',
    has: Object.fromEntries(Object.keys(CAPABILITIES).map(k => [k, Boolean(first[k])])),
    known: models.length > 0,
  };
}

// Free models need no credential. The anonymous model list is empty (or refused)
// when the operator offers none, so the free sections stay hidden then.
let freeModelsPromise;
export const freeModels = () => freeModelsPromise ||= fetch('/v1/models', { headers: { accept: 'application/json' } })
  .then(r => r.ok ? r.json() : { data: [] })
  .then(v => (v.data || []).filter(m => m.tier === 'free'))
  .catch(() => []);
export const freeChatModel = models => (models.find(m => modelKind(m) === 'chat') || {}).id || '';
export function freeSnippets(model) {
  const base = `${location.origin}/v1`;
  return [
    { label: 'cURL', lang: 'bash', code: `curl ${base}/chat/completions \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${model}",
    "messages": [{"role": "user", "content": "Hello"}]
  }'` },
    { label: 'Python', lang: 'python', code: `# pip install openai
from openai import OpenAI

# Any placeholder works as the key for free models.
client = OpenAI(base_url="${base}", api_key="free")
reply = client.chat.completions.create(
    model="${model}",
    messages=[{"role": "user", "content": "Hello"}],
)
print(reply.choices[0].message.content)` },
    { label: 'Node', lang: 'js', code: `// npm install openai
import OpenAI from "openai";

// Any placeholder works as the key for free models.
const client = new OpenAI({ baseURL: "${base}", apiKey: "free" });
const reply = await client.chat.completions.create({
  model: "${model}",
  messages: [{ role: "user", content: "Hello" }],
});
console.log(reply.choices[0].message.content);` },
    { label: 'Rate headers', lang: 'bash', code: `curl -i ${base}/chat/completions \\
  -H "Content-Type: application/json" \\
  -d '{"model": "${model}", "messages": [{"role": "user", "content": "Hi"}]}'

# Every free response carries:
#   x-ratelimit-limit-requests: 10
#   x-ratelimit-remaining-requests: 9
#   x-ratelimit-reset-requests: 6s
#   ratelimit-policy: "free";q=10;w=60, "free-day";q=300;w=86400
#   ratelimit: "free";a=9;w=12, "free-day";a=299;w=40000` },
  ];
}

export function apiSnippets(m = exampleModels()) {
  const base = `${location.origin}/v1`;
  const all = [
    { label: 'cURL', lang: 'bash', code: `curl ${base}/chat/completions \\
  -H "Authorization: Bearer $RESELLER_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${m.chat}",
    "messages": [{"role": "user", "content": "Hello"}]
  }'` },
    { label: 'Python', lang: 'python', code: `# pip install openai
import os
from openai import OpenAI

client = OpenAI(base_url="${base}", api_key=os.environ["RESELLER_KEY"])
reply = client.chat.completions.create(
    model="${m.chat}",
    messages=[{"role": "user", "content": "Hello"}],
)
print(reply.choices[0].message.content)` },
    { label: 'Node', lang: 'js', code: `// npm install openai
import OpenAI from "openai";

const client = new OpenAI({ baseURL: "${base}", apiKey: process.env.RESELLER_KEY });
const reply = await client.chat.completions.create({
  model: "${m.chat}",
  messages: [{ role: "user", content: "Hello" }],
});
console.log(reply.choices[0].message.content);` },
    { label: 'Streaming', code: `curl -N ${base}/chat/completions \\
  -H "Authorization: Bearer $RESELLER_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "${m.chat}", "stream": true,
       "messages": [{"role": "user", "content": "Count to five"}]}'` },
    { label: 'Speech', code: `curl ${base}/audio/speech \\
  -H "Authorization: Bearer $RESELLER_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "${m.tts}", "input": "Hello there", "voice": "alloy"}' \\
  --output speech.mp3` },
    { label: 'Transcription', code: `curl ${base}/audio/transcriptions \\
  -H "Authorization: Bearer $RESELLER_KEY" \\
  -F model=${m.stt} \\
  -F file=@audio.mp3` },
    { label: 'Image', code: `curl ${base}/images/generations \\
  -H "Authorization: Bearer $RESELLER_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "${m.image}", "prompt": "A lighthouse at dusk", "size": "1024x1024"}'` },
  ];
  // With a known model list, only offer examples the account can actually run.
  const kinds = { cURL: 'chat', Python: 'chat', Node: 'chat', Streaming: 'chat', Speech: 'speech', Transcription: 'transcription', Image: 'image' };
  return all.filter(x => !m.known || m.has[kinds[x.label]]);
}

// OAuth: the client discovers everything from the URL and opens the consent page.
export function mcpOauth() {
  const url = `${location.origin}/mcp`;
  return `<div class="card">
    <div class="card-head"><h3>Connect with OAuth</h3><span class="pill tone-ok">Recommended</span></div>
    <p>Add this URL as a remote MCP server. Your client opens a ${esc(brandName)} page in the browser, you sign in and approve, and no key is pasted into the client.</p>
    <p>${copyable(url, 'MCP endpoint')}</p>
    <ul class="doc-list">
      <li><strong>Claude</strong>: Settings, Connectors, Add custom connector.</li>
      <li><strong>ChatGPT</strong>: Settings, Connectors, add a custom connector (developer mode).</li>
      <li><strong>Cursor</strong>: Settings, MCP, add a server with this URL.</li>
      <li><strong>VS Code</strong>: run <em>MCP: Add Server</em> and choose HTTP.</li>
    </ul>
    <p class="hint">Disconnect an app any time under Connect in your workspace.</p>
  </div>`;
}

// `cliKey` is what the one-line command shows in place of the secret.
export function mcpPanel(cliKey) {
  const url = `${location.origin}/mcp`;
  return `<div class="docs-split">
    <div class="card">
      <div class="card-head"><h3>Static Bearer key</h3><span class="hint">For clients without OAuth</span></div>
      <p>Send an API key with every request. Endpoint: <code>${esc(url)}</code></p>
      ${codeBlock(`claude mcp add --transport http reseller ${url} \\\n  --header "Authorization: Bearer ${cliKey}"`)}
      <p class="hint">Or add this to <code>.mcp.json</code>. Keep the key in an environment variable.</p>
      ${codeBlock(JSON.stringify({ mcpServers: { reseller: { type: 'http', url, headers: { Authorization: 'Bearer ${RESELLER_KEY}' } } } }, null, 2))}
    </div>
    <div class="card">
      <div class="card-head"><h3>Local bridge</h3><span class="hint">stdio</span></div>
      <p>Runs next to your agent. Secrets and the signup proof of work stay on your machine, and generated media is saved to disk.</p>
      ${codeBlock(`cargo install reseller --locked\nclaude mcp add reseller -- reseller mcp --url ${location.origin}`)}
      <p class="hint">Or run <code>reseller mcp --url ${esc(location.origin)}</code> from any MCP client that launches stdio servers.</p>
    </div>
  </div>`;
}

export const ENDPOINT_DOCS = [
  ['POST', '/v1/chat/completions', 'Chat completions. Set "stream": true for server-sent events.'],
  ['POST', '/v1/responses', 'Responses API.'],
  ['POST', '/v1/completions', 'Legacy text completions.'],
  ['POST', '/v1/embeddings', 'Text embeddings.'],
  ['POST', '/v1/moderations', 'Content moderation.'],
  ['POST', '/v1/audio/speech', 'Text to speech. Returns audio.'],
  ['POST', '/v1/audio/transcriptions', 'Speech to text. Multipart file upload.'],
  ['POST', '/v1/audio/translations', 'Speech to English text. Multipart file upload.'],
  ['POST', '/v1/images/generations', 'Image generation from a prompt.'],
  ['POST', '/v1/images/edits', 'Image edits. Multipart upload.'],
  ['POST', '/v1/images/variations', 'Image variations. Multipart upload.'],
  ['GET', '/v1/realtime', 'Realtime API over WebSocket.'],
  ['GET', '/v1/models', 'Models your key can use, in the OpenAI format.'],
  ['GET', '/v1/models/<id>', 'One model.'],
];
export const ACCOUNT_DOCS = [
  ['GET', '/v1/account', 'Balance, monthly quota left, top-up balance, subscriptions, debt, and top-up instructions.'],
  ['POST', '/v1/signup', 'Create an account (no credential needed). Body {"name", "contact", "accept_terms": true, "altcha"}. Accepting the Terms and Privacy Policy is required.'],
  ['PATCH', '/v1/account', 'Withdraw or grant consent to share consumption data with app stores for refund requests. Body {"consumption_consent": true|false}.'],
  ['GET', '/v1/account/store', 'App account token and store products for in-app purchases.'],
  ['POST', '/v1/account/store/apple', 'Verify an App Store purchase. Body {"signed_transaction"} or {"transaction_id"}.'],
  ['POST', '/v1/account/store/google', 'Verify a Google Play purchase. Body {"product_id", "purchase_token"}.'],
  ['GET', '/v1/account/models', 'Models of the signed-in key. Also works with a dashboard token.'],
  ['GET', '/v1/account/usage?days=30', 'Daily usage per model (1 to 365 days). Add key=<id> for one key.'],
  ['GET', '/v1/account/requests?limit=20', 'Request history. Filters: key, model, kind, status (2xx, 4xx, 5xx).'],
  ['GET', '/v1/keys', 'Your keys with lifetime and 30-day spend.'],
  ['POST', '/v1/keys', 'Create another key on the same balance. Body {"name"}.'],
  ['GET', '/v1/keys/<id>', 'One key with its 30-day usage.'],
  ['PATCH', '/v1/keys/<id>', 'Rename or block a key.'],
  ['POST', '/v1/keys/<id>/rotate', 'Replace the secret. The old key stops working.'],
  ['POST', '/v1/account/redeem', 'Redeem a credit code. Body {"code"}.'],
  ['GET', '/v1/plans', 'Public plan catalog and enabled payment methods. No credential needed.'],
  ['POST', '/v1/account/checkout', 'Buy a plan or top-up by card or crypto. Body {"plan_code","method"}.'],
  ['GET', '/v1/account/payments', 'Your orders. Add /<id> for one order.'],
  ['GET', '/v1/account/apps', 'OAuth apps connected to your account.'],
  ['DELETE', '/v1/account/apps/<id>', 'Disconnect an app. Its access stops at once.'],
];
export const ERROR_DOCS = [
  ['400', 'invalid_request_error', '-', 'The request body or parameters are invalid.'],
  ['400', 'invalid_request_error', 'model_required, unsupported_model', 'The request names no model and none is the default, or the model cannot be used with this endpoint.'],
  ['400', 'invalid_request_error', 'model_must_precede_file', 'In a multipart upload, send the model field before the file, and do not change it later.'],
  ['401', 'invalid_request_error', 'api_key_required', 'The model is a paid model. Send an API key. Free models need no key.'],
  ['401', 'invalid_request_error', 'missing_api_key, invalid_api_key', 'No key was sent and free access is off, or the sk-res- key is unknown.'],
  ['401', 'invalid_request_error', 'key_revoked, key_blocked, key_expired', 'The key exists but cannot be used.'],
  ['401', 'invalid_request_error', 'dashboard_token_not_allowed', 'Dashboard tokens manage the account. Use the API key for API calls.'],
  ['403', 'permission_error', 'account_suspended', 'The operator suspended the account.'],
  ['404', 'invalid_request_error', 'model_not_found', 'The model does not exist or the key may not use it.'],
  ['404', 'invalid_request_error', 'unknown_url', 'The path is not an API route.'],
  ['402', 'insufficient_quota', 'insufficient_quota', 'The monthly quota and top-up balance are used up. The message explains how to add usage.'],
  ['413', 'invalid_request_error', 'request_too_large', 'The body is larger than allowed. Free requests have a smaller limit than keyed ones.'],
  ['429', 'rate_limit_error', 'rate_limit_exceeded, request_limit_exceeded, token_limit_exceeded, spend_limit_exceeded, concurrency_limit_exceeded', 'A key, account, or free-tier limit was reached. Wait for Retry-After seconds. Free-tier answers also carry retry-after-ms.'],
  ['429', 'rate_limit_error', 'free_quota_exceeded', 'The daily free request or token allowance is used up. The answer sends x-should-retry: false, so SDKs do not retry. Wait for Retry-After or use an API key.'],
  ['503', 'server_error', 'capacity_exhausted', 'No route or free slot has room right now. Retry after Retry-After (seconds) or retry-after-ms.'],
  ['502, 504', 'server_error', 'upstream_error', 'The model provider failed or timed out. Nothing is billed for failed requests without usage.'],
];
export const FREE_ERROR_DOCS = [
  ['401', 'api_key_required', 'A paid model was requested without a key.', 'Send an API key, or choose a free model.'],
  ['429', 'rate_limit_exceeded', 'The per-minute request limit was reached.', 'Wait for retry-after-ms. SDKs retry on their own.'],
  ['429', 'concurrency_limit_exceeded', 'Too many free requests are in flight from your network.', 'Wait for one to finish, then retry.'],
  ['429', 'free_quota_exceeded', 'The daily request or token allowance is used up.', 'Do not retry in a loop. Wait for Retry-After or get an API key.'],
  ['503', 'capacity_exhausted', 'All free capacity or every upstream route is busy.', 'Retry after Retry-After. Backing off with jitter helps.'],
];
export const MCP_TOOL_DOCS = [
  ['generate_text', 'API key', 'Generate text with a chat model.'],
  ['generate_speech', 'API key', 'Convert text to speech.'],
  ['transcribe_audio', 'API key', 'Transcribe audio to text.'],
  ['generate_image', 'API key', 'Generate images from a prompt.'],
  ['list_models', 'API key', 'Models the key may use.'],
  ['account_overview', 'API key or token', 'Balance, quota left, top-ups, and subscriptions.'],
  ['usage_summary', 'API key or token', 'Spending and tokens over the last N days.'],
  ['list_requests', 'API key or token', 'Request history with billed cost.'],
  ['list_keys', 'API key or token', 'Key names and prefixes, never secrets.'],
  ['create_key', 'API key or token', 'Create another key on the account.'],
  ['rotate_key', 'API key or token', 'Replace a key with a new secret.'],
  ['block_key', 'API key or token', 'Block a key.'],
  ['redeem_code', 'API key or token', 'Redeem a single-use credit code.'],
  ['start_checkout', 'API key or token', 'Buy a plan or top-up by card or crypto.'],
  ['list_plans', 'None', 'The public plan catalog.'],
  ['signup_challenge', 'None', 'Get a proof-of-work challenge for a new account.'],
  ['create_account', 'None', 'Create an account from a solved challenge.'],
];
// Connected OAuth apps (MCP clients that were approved on the consent page).
export function appsCard(apps) {
  const body = apps.error
    ? `<div class="callout warn"><p>Connected apps could not be loaded: ${esc(apps.error)}</p></div>`
    : table([
      ['App', a => `<strong>${esc(a.client_name || 'Unnamed app')}</strong>`, 'wrap'],
      ['Connected', a => when(a.created_at)],
      ['Last used', a => when(a.last_used_at)],
      ['', a => `<button type="button" class="small danger" data-revoke-app="${esc(a.id)}" data-app-name="${esc(a.client_name || 'this app')}">Disconnect</button>`, 'end'],
    ], apps, { empty: ['No connected apps', 'Apps you approve through the sign-in page in your browser appear here.'] });
  return `<div class="card"><div class="card-head"><h3>Connected apps</h3><span class="hint">${apps.error ? '' : esc(plural(apps.length, 'app'))}</span></div>${body}</div>`;
}
export const methodTag = m => `<span class="verb verb-${esc(String(m).toLowerCase())}">${esc(m)}</span>`;
export const endpointTable = rows => table([
  ['Method', r => methodTag(r[0])],
  ['Path', r => `<code>${esc(r[1])}</code>`, 'wrap'],
  ['Description', r => esc(r[2]), 'wrap'],
], rows);

// What a model does, as reported by the server (`architecture.capability`). When a
// server predates that field, the modalities are used. Anything else is unknown.
const CAPABILITIES = {
  chat: ['Chat', 'POST /v1/chat/completions'],
  speech: ['Text-to-speech', 'POST /v1/audio/speech'],
  transcription: ['Speech-to-text', 'POST /v1/audio/transcriptions'],
  image: ['Image', 'POST /v1/images/generations'],
};
function modelKind(m) {
  const a = m.architecture || {};
  if (CAPABILITIES[a.capability]) return a.capability;
  const input = a.input_modalities || [], output = a.output_modalities || [];
  if (output.includes('image')) return 'image';
  if (output.includes('audio')) return 'speech';
  if (input.includes('audio') && output.includes('text')) return 'transcription';
  return input.includes('text') && output.includes('text') ? 'chat' : null;
}
const modalityText = list => list?.length ? list.map(x => x.charAt(0).toUpperCase() + x.slice(1)).join(', ') : DASH;
// Prices arrive per unit in USD. Show them in the unit people compare.
const perMillion = v => `$${Number((Number(v) * 1e6).toPrecision(4)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
const perUnit = v => `$${Number(Number(v).toPrecision(4)).toLocaleString(undefined, { maximumFractionDigits: 6 })}`;
function modelPrice(m, kind) {
  const p = m.pricing;
  if (!p) return DASH;
  const parts = [];
  if (kind === 'chat' || !kind) {
    if (p.prompt && p.completion) parts.push(`${perMillion(p.prompt)} in / ${perMillion(p.completion)} out per 1M tokens`);
  } else if (kind === 'speech') {
    if (isPositive(p.characters)) parts.push(`${perMillion(p.characters)} per 1M characters`);
    if (isPositive(p.audio_second)) parts.push(`${perUnit(Number(p.audio_second) * 60)} per audio minute`);
  } else if (kind === 'transcription') {
    if (isPositive(p.audio_second)) parts.push(`${perUnit(Number(p.audio_second) * 60)} per audio minute`);
  } else if (kind === 'image' && isPositive(p.image)) {
    parts.push(`${perUnit(p.image)} per image`);
  }
  if (isPositive(p.request)) parts.push(`${perUnit(p.request)} per request`);
  return parts.length ? parts.map(esc).join('<br>') : DASH;
}
export function modelCatalog(models) {
  if (!models.length) return emptyState('No models listed', 'The operator has not published a model catalog.');
  const groups = Object.keys(CAPABILITIES).map(kind => [kind, models.filter(m => modelKind(m) === kind)]);
  const other = models.filter(m => !modelKind(m));
  if (other.length) groups.push(['', other]);
  return `<div class="model-groups">${groups.filter(([, list]) => list.length).map(([kind, list]) => `<section class="model-group" aria-label="${esc(kind ? CAPABILITIES[kind][0] : 'Other')} models">
    <div class="model-group-head"><span class="cap-badge cap-${kind || 'other'}">${esc(kind ? CAPABILITIES[kind][0] : 'Other')}</span>${kind ? `<code>${esc(CAPABILITIES[kind][1])}</code>` : '<span class="hint">Capability not reported</span>'}<span class="hint">${esc(plural(list.length, 'model'))}</span></div>
    ${table([
      ['Model', m => `<div class="model-cell">${m.name && m.name !== m.id ? `<strong>${esc(m.name)}</strong>` : ''}<div>${copyable(m.id, 'Model ID')}</div>${m.description ? `<div class="hint">${esc(m.description)}</div>` : ''}</div>`, 'wrap'],
      ['Input', m => modalityText(m.architecture?.input_modalities)],
      ['Output', m => modalityText(m.architecture?.output_modalities)],
      ['Context', m => m.context_length ? `<span><span class="num">${count(m.context_length)}</span> <span class="hint">tokens</span></span>` : DASH, 'end'],
      ['Price', m => modelPrice(m, kind), 'wrap'],
    ], list)}</section>`).join('')}</div>`;
}
