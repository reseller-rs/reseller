// Theme switching: system, light and dark.
import { esc } from './format.js';
import { ico } from './icons.js';
import { brand } from './state.js';

/* Theme
   Three choices: system (default, follows the OS live), light, and dark. The saved
   choice lives in localStorage "theme". Without one, the operator default
   (branding.color_scheme) applies when it is "light" or "dark". theme.js already
   set html[data-theme] before the first paint. This code keeps it in sync, shows
   the header menu, and saves new choices. */
const colorQuery = matchMedia('(prefers-color-scheme: light)');
const THEMES = { system: 'Match system', light: 'Light', dark: 'Dark' };
const THEME_ICONS = { system: 'monitor', light: 'sun', dark: 'moon' };
const themeMode = () => {
  try {
    const v = localStorage.getItem('theme');
    if (v in THEMES) return v;
  } catch { /* storage blocked: use the default */ }
  return ['light', 'dark'].includes(brand.color_scheme) ? brand.color_scheme : 'system';
};
let chosenTheme = themeMode();
const resolvedTheme = () => chosenTheme === 'system' ? (colorQuery.matches ? 'light' : 'dark') : chosenTheme;
export function applyTheme() {
  const theme = resolvedTheme();
  const root = document.documentElement;
  root.dataset.themeMode = chosenTheme;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  const button = document.querySelector('#theme-button');
  if (button) {
    button.innerHTML = ico(THEME_ICONS[chosenTheme], 20);
    button.setAttribute('aria-label', `Theme: ${THEMES[chosenTheme]}`);
    button.title = `Theme: ${THEMES[chosenTheme]}`;
  }
  document.querySelectorAll('#theme-menu [data-theme-choice]').forEach(item => {
    const on = item.dataset.themeChoice === chosenTheme;
    item.setAttribute('aria-checked', String(on));
    item.tabIndex = on ? 0 : -1;
  });
}
function setTheme(mode) {
  chosenTheme = mode;
  try {
    localStorage.setItem('theme', mode);
  } catch { /* storage blocked: the choice lasts until reload */ }
  applyTheme();
}
colorQuery.addEventListener('change', () => { if (chosenTheme === 'system') applyTheme(); });
applyTheme();
// Header control: an icon button that opens a small menu of the three choices.
export const themeControl = () => `<div class="theme-wrap">
  <button type="button" id="theme-button" class="icon-button ghost" aria-haspopup="menu" aria-expanded="false" aria-controls="theme-menu"></button>
  <div id="theme-menu" class="menu" role="menu" aria-label="Theme" hidden>${Object.entries(THEMES).map(([k, label]) => `<button type="button" role="menuitemradio" class="menu-item" data-theme-choice="${k}" aria-checked="false">${ico(THEME_ICONS[k])}<span>${esc(label)}</span>${ico('check')}</button>`).join('')}</div>
</div>`;
let themeMenuController;
export function wireThemeMenu(root) {
  themeMenuController?.abort();
  themeMenuController = new AbortController();
  const button = root.querySelector('#theme-button');
  const menu = root.querySelector('#theme-menu');
  if (!button || !menu) return;
  const items = [...menu.querySelectorAll('[role=menuitemradio]')];
  const close = (focus = false) => {
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (focus) button.focus();
  };
  const open = () => {
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    (items.find(i => i.getAttribute('aria-checked') === 'true') || items[0]).focus();
  };
  button.onclick = () => menu.hidden ? open() : close();
  button.onkeydown = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      open();
    }
  };
  items.forEach((item, i) => {
    item.onclick = () => {
      setTheme(item.dataset.themeChoice);
      close(true);
    };
    item.onkeydown = e => {
      const target = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
      if (target !== undefined) {
        e.preventDefault();
        items[(target + items.length) % items.length].focus();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(true);
      } else if (e.key === 'Tab') {
        close();
      }
    };
  });
  document.addEventListener('pointerdown', e => {
    if (!menu.hidden && !menu.contains(e.target) && !button.contains(e.target)) close();
  }, { signal: themeMenuController.signal });
}
