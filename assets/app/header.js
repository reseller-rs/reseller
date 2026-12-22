// Site header and footer, and signing out.
import { esc } from './format.js';
import { ico, withIcon } from './icons.js';
import { login } from './landing.js';
import { legalLink } from './links.js';
import { LIST_DEFAULTS, listStates } from './lists.js';
import { requestIndex } from './requests.js';
import { loadController } from './shell.js';
import { admin, brand, contactEmail, docsPage, oauthPage, session, store, workspace } from './state.js';
import { applyTheme, themeControl, wireThemeMenu } from './theme.js';

function signOut() {
  // Stop in-flight work and drop cached data so nothing from this session leaks
  // into the next one or renders into a view that no longer exists.
  loadController?.abort();
  session.generation++;
  window.onhashchange = null;
  document.querySelectorAll('dialog').forEach(d => d.close());
  sessionStorage.removeItem(store);
  session.token = '';
  session.tab = 'overview';
  requestIndex.clear();
  for (const [name, state] of Object.entries(listStates)) Object.assign(state, LIST_DEFAULTS[name]);
  history.replaceState(null, '', location.pathname);
  renderHeader();
  if (workspace || admin) login();
}

export function renderHeader() {
  const el = document.querySelector('#header-actions');
  if (!el) return;
  const docs = `<a class="nav-link${docsPage ? ' current' : ''}" href="/docs/"${docsPage ? ' aria-current="page"' : ''}>${withIcon('book', 'Docs')}</a>`;
  const toggle = brand.theme_toggle === false ? '' : themeControl();
  if (oauthPage) {
    el.innerHTML = `${docs}${toggle}`;
  } else if (session.token && (workspace || admin)) {
    el.innerHTML = `${docs}${toggle}<button type="button" id="header-logout" class="ghost">${withIcon('logout', 'Sign out')}</button>`;
    el.querySelector('#header-logout').onclick = signOut;
  } else {
    el.innerHTML = `${docs}${toggle}<a class="button" href="/workspace/">${withIcon('grid', 'Workspace')}</a>`;
  }
  wireThemeMenu(el);
  applyTheme();
}
// Terms and Privacy links in the footer (operator URLs may point elsewhere).
export function renderFooter() {
  const el = document.querySelector('#footer-legal');
  if (!el) return;
  el.innerHTML = `${legalLink('terms', { label: 'Terms', icon: 'file' })}${legalLink('privacy', { label: 'Privacy', icon: 'lock' })}${contactEmail ? `<a href="mailto:${esc(contactEmail)}">${ico('link')}Contact</a>` : ''}`;
}
