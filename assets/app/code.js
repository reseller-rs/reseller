// Code blocks: highlighting, language tabs and copying.
import { copyText, flashCopied, iconBtn } from './feedback.js';
import { esc } from './format.js';
import { withIcon } from './icons.js';

/* Code blocks
   One component for every snippet on every page: a bar with the language (or a
   tab per language), a wrap toggle and a copy button above highlighted source.
   The highlighter splits plain text into tokens and escapes each one, so snippet
   text is never interpreted as markup. Line numbers come from CSS counters and
   stay out of the copied text. */
const CODE_LANGS = { bash: 'Shell', python: 'Python', js: 'JavaScript', json: 'JSON', http: 'HTTP', text: 'Text' };
const STR_DQ = String.raw`"(?:\\.|[^"\\\n])*"`;
const STR_SQ = String.raw`'(?:\\.|[^'\\\n])*'`;
const NUM = String.raw`-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b`;
// Each rule is [token class, sticky regex]. Rules are tried in order at the start
// of every word or symbol, so keywords never match inside longer identifiers.
const HL_RULES = {
  bash: [
    ['comment', /(?<=^|\s)#[^\n]*/y],
    ['string', /'[^']*'|"(?:\\.|[^"\\])*"/y],
    ['var', /\$\{?[A-Za-z_]\w*\}?/y],
    ['cmd', /(?<=(?:^|\n|&&|\|)[ \t]*)[a-z][\w.-]*(?=[ \t\n]|$)/y],
    ['flag', /(?<=\s)--?[A-Za-z][\w-]*/y],
    ['op', /\\(?=\n)|&&|\|/y],
  ],
  python: [
    ['comment', /#[^\n]*/y],
    ['string', new RegExp(`[fbr]?(?:"""[\\s\\S]*?"""|${STR_DQ}|${STR_SQ})`, 'y')],
    ['keyword', /\b(?:and|as|async|await|class|def|elif|else|for|from|if|import|in|is|lambda|not|or|pass|return|with|yield)\b/y],
    ['literal', /\b(?:None|True|False)\b/y],
    ['number', new RegExp(NUM, 'y')],
    ['fn', /[A-Za-z_]\w*(?=\()/y],
  ],
  js: [
    ['comment', /\/\/[^\n]*|\/\*[\s\S]*?\*\//y],
    ['string', new RegExp(`\`(?:\\\\.|[^\`\\\\])*\`|${STR_DQ}|${STR_SQ}`, 'y')],
    ['keyword', /\b(?:async|await|const|default|else|export|for|from|function|if|import|let|new|of|return|var)\b/y],
    ['literal', /\b(?:null|undefined|true|false)\b/y],
    ['number', new RegExp(NUM, 'y')],
    ['fn', /[A-Za-z_$][\w$]*(?=\()/y],
  ],
  json: [
    ['key', new RegExp(`${STR_DQ}(?=\\s*:)`, 'y')],
    ['string', new RegExp(STR_DQ, 'y')],
    ['literal', /\b(?:true|false|null)\b/y],
    ['number', new RegExp(NUM, 'y')],
  ],
  http: [
    ['comment', /#[^\n]*/y],
    ['key', /(?<=^|\n)[A-Za-z][\w-]*(?=:)/y],
    ['keyword', /(?<=^|\n)(?:GET|POST|PUT|PATCH|DELETE|HTTP\/[\d.]+)\b/y],
    ['number', /\b\d{3}\b/y],
  ],
};
const WORD = /[\w$]+|[\s\S]/y;

// Returns [[class, text], ...] covering the whole input. Shell strings that hold
// a JSON body ('{...}') are highlighted as JSON inside their quotes.
function tokenize(text, lang) {
  const rules = HL_RULES[lang];
  if (!rules) return [['', text]];
  const out = [];
  let plain = '';
  const flush = () => { if (plain) out.push(['', plain]); plain = ''; };
  for (let i = 0; i < text.length;) {
    let hit;
    for (const [cls, re] of rules) {
      re.lastIndex = i;
      const m = re.exec(text);
      if (m && m[0]) { hit = [cls, m[0]]; break; }
    }
    if (hit) {
      flush();
      const [cls, value] = hit;
      if (lang === 'bash' && cls === 'string' && /^'\s*[[{]/.test(value)) {
        out.push(['string', "'"], ...tokenize(value.slice(1, -1), 'json'), ['string', "'"]);
      } else out.push(hit);
      i += value.length;
      continue;
    }
    WORD.lastIndex = i;
    const word = WORD.exec(text)[0];
    plain += word;
    i += word.length;
  }
  flush();
  return out;
}

// Highlighted HTML, one .line span per source line so CSS can number the lines.
function highlight(text, lang) {
  const lines = [''];
  for (const [cls, value] of tokenize(text, lang)) {
    value.split('\n').forEach((part, i) => {
      if (i) lines.push('');
      if (part) lines[lines.length - 1] += cls ? `<span class="tok-${cls}">${esc(part)}</span>` : esc(part);
    });
  }
  return lines.map(l => `<span class="line">${l}</span>`).join('\n');
}

function detectLang(text) {
  const t = text.trimStart();
  if (/^[[{]/.test(t)) return 'json';
  if (/^(?:import|from) \S/m.test(t) && !/;\s*$/m.test(t)) return 'python';
  if (/^(?:#|\$ |curl |export |cargo |claude |npm |pip |reseller )/.test(t)) return 'bash';
  if (/^(?:import |from |const |\/\/)/.test(t)) return /^\/\/|;\s*$/m.test(t) ? 'js' : 'python';
  return 'text';
}

const SNIPPET_LANG_KEY = 'reseller.snippet';
const savedSnippet = () => { try { return localStorage.getItem(SNIPPET_LANG_KEY) || ''; } catch { return ''; } };
const saveSnippet = label => { try { localStorage.setItem(SNIPPET_LANG_KEY, label); } catch { /* private mode */ } };
let codeSeq = 0;

const codeDots = '<span class="code-dots" aria-hidden="true"><i></i><i></i><i></i></span>';
const codeActions = () => `<div class="code-actions">
    ${iconBtn('wrap', 'Wrap lines', 'data-code-wrap aria-pressed="false"')}
    <button type="button" class="code-copy small" data-copy-code>${withIcon('copy', 'Copy')}</button>
  </div>`;
const codePre = (text, lang) => {
  const lines = text.split('\n').length;
  return `<pre class="code-pre${lines > 2 ? ' numbered' : ''}" data-lang="${esc(lang)}" tabindex="0"><code>${highlight(text, lang)}</code></pre>`;
};

// A single snippet. `opts` may be a label string (older call sites) or
// { label, lang, cls }. Without a label the bar names the language.
export function codeBlock(text, opts = {}) {
  const { label = '', lang = detectLang(text), cls = '' } = typeof opts === 'string' ? { label: opts } : opts;
  return `<div class="code-block${cls ? ` ${cls}` : ''}">
    <div class="code-bar">${codeDots}<span class="code-label">${esc(label || CODE_LANGS[lang] || lang)}</span>${codeActions()}</div>
    ${codePre(text, lang)}
  </div>`;
}

// The same snippet in several languages: tabs in the bar, one panel each. The
// last tab a reader chose is remembered and preselected everywhere.
export function snippetTabs(items) {
  const id = `snip-${++codeSeq}`;
  const wanted = savedSnippet();
  const active = Math.max(0, items.findIndex(s => s.label === wanted));
  return `<div class="code-block snippets">
    <div class="code-bar">${codeDots}
      <div class="snippet-tabs" role="tablist" aria-label="Language">${items.map((s, i) => `<button type="button" role="tab" id="${id}-t${i}" aria-controls="${id}-p${i}" data-snippet-tab="${i}" data-snippet-label="${esc(s.label)}" aria-selected="${i === active}" tabindex="${i === active ? 0 : -1}">${esc(s.label)}</button>`).join('')}</div>
      ${codeActions()}
    </div>
    ${items.map((s, i) => `<div role="tabpanel" id="${id}-p${i}" aria-labelledby="${id}-t${i}" data-snippet-panel="${i}"${i === active ? '' : ' hidden'}>${codePre(s.code, s.lang || detectLang(s.code))}</div>`).join('')}
  </div>`;
}

function selectSnippet(box, tab) {
  box.querySelectorAll('[data-snippet-tab]').forEach(t => {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
  });
  box.querySelectorAll('[data-snippet-panel]').forEach(p => { p.hidden = p.dataset.snippetPanel !== tab.dataset.snippetTab; });
}

export function wireDocs(root) {
  root.querySelectorAll('[data-copy-code]').forEach(button => {
    button.onclick = () => {
      const block = button.closest('.code-block');
      const pre = block.querySelector('[data-snippet-panel]:not([hidden]) pre, :scope > pre');
      copyText(pre.textContent, 'Snippet').then(ok => ok && flashCopied(button));
    };
  });
  root.querySelectorAll('[data-code-wrap]').forEach(button => {
    button.onclick = () => {
      const on = button.closest('.code-block').classList.toggle('wrap');
      button.setAttribute('aria-pressed', String(on));
      button.dataset.tip = on ? 'Scroll long lines' : 'Wrap lines';
      button.setAttribute('aria-label', button.dataset.tip);
    };
  });
  root.querySelectorAll('.snippets').forEach(box => {
    const tabs = [...box.querySelectorAll('[data-snippet-tab]')];
    tabs.forEach((t, i) => {
      t.onclick = () => {
        selectSnippet(box, t);
        // Keep every snippet group on the page in the same language.
        saveSnippet(t.dataset.snippetLabel);
        document.querySelectorAll('.snippets').forEach(other => {
          if (other === box) return;
          const match = [...other.querySelectorAll('[data-snippet-tab]')].find(o => o.dataset.snippetLabel === t.dataset.snippetLabel);
          if (match) selectSnippet(other, match);
        });
      };
      t.onkeydown = e => {
        const target = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
        if (target === undefined) return;
        e.preventDefault();
        const next = tabs[(target + tabs.length) % tabs.length];
        next.focus();
        next.click();
      };
    });
  });
}
