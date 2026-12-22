// Workspace and console frame: tabs and view loading.
import { esc } from './format.js';
import { withIcon } from './icons.js';
import { applyRoute, go, hashFor, TAB_ICONS, TAB_LABELS, TABS } from './lists.js';
import { viewSkeleton } from './skeletons.js';
import { admin, main, session } from './state.js';
import { views } from './views.js';
import { wire } from './wiring.js';

export function selectTab() {
  const content = main.querySelector('#content');
  main.querySelectorAll('[data-tab]').forEach(t => {
    const selected = t.dataset.tab === session.tab;
    t.setAttribute('aria-selected', String(selected));
    t.tabIndex = selected ? 0 : -1;
    if (selected) {
      content?.setAttribute('aria-labelledby', t.id);
      t.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  });
}

export async function shell() {
  applyRoute();
  if (location.hash.slice(1).split('?')[0].split('/')[0] !== session.tab) history.replaceState(null, '', hashFor(session.tab));
  main.innerHTML = `
    <div class="tabs" role="tablist" aria-label="${admin ? 'Console sections' : 'Workspace sections'}">
      ${TABS.map(t => `<button type="button" role="tab" id="tab-${t}" data-tab="${t}" aria-controls="content" aria-selected="${t === session.tab}" tabindex="${t === session.tab ? 0 : -1}">${withIcon(TAB_ICONS[t], TAB_LABELS[t])}</button>`).join('')}
    </div>
    <section id="content" role="tabpanel" aria-busy="true" data-view="${session.tab}">${viewSkeleton(session.tab)}</section>`;
  const tabButtons = [...main.querySelectorAll('[data-tab]')];
  selectTab();
  tabButtons.forEach((b, i) => {
    b.onclick = () => {
      if (session.tab !== b.dataset.tab) go(b.dataset.tab);
    };
    // Arrow/Home/End keys move between tabs (roving tabindex pattern).
    b.onkeydown = e => {
      const target = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabButtons.length - 1 }[e.key];
      if (target === undefined) return;
      e.preventDefault();
      const next = tabButtons[(target + tabButtons.length) % tabButtons.length];
      next.focus();
      next.click();
    };
  });
  window.onhashchange = () => {
    applyRoute();
    selectTab();
    load();
  };
  await load();
}
export let loadController;
export async function load() {
  const gen = ++session.generation;
  loadController?.abort();
  const controller = new AbortController();
  loadController = controller;
  const content = document.querySelector('#content');
  if (!content) return; // signed out or navigated away
  content.setAttribute('aria-busy', 'true');
  // Switching views swaps in a skeleton shaped like the next view. Refreshing the
  // same view keeps its content (dimmed) so nothing jumps.
  if (!content.children.length || content.dataset.view !== session.tab) content.innerHTML = viewSkeleton(session.tab);
  content.dataset.view = session.tab;
  try {
    const html = await views[session.tab](controller.signal);
    if (gen !== session.generation) return;
    content.innerHTML = html;
    wire(content);
  } catch (e) {
    if (e.name === 'AbortError' || gen !== session.generation) return;
    delete content.dataset.view;
    content.innerHTML = `<div class="card error"><strong>Something went wrong</strong><p>${esc(e.message)}</p><div class="actions"><button type="button" data-refresh class="ghost">${withIcon('refresh', 'Try again')}</button></div></div>`;
    wire(content);
  } finally {
    if (gen === session.generation) content.removeAttribute('aria-busy');
  }
}
