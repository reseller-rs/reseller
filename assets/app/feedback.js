// Notices, copy buttons and tooltips.
import { esc } from './format.js';
import { ico, withIcon } from './icons.js';

let noticeTimer;
export function notice(message, error = false) {
  const el = document.querySelector('#notice');
  el.textContent = message;
  el.classList.toggle('error', error);
  el.setAttribute('role', error ? 'alert' : 'status');
  // Re-promote into the top layer so the toast always sits above open dialogs.
  if (el.matches(':popover-open')) el.hidePopover();
  el.showPopover();
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => el.hidePopover(), 7000);
}
export const copyText = async (text, label) => {
  try {
    await navigator.clipboard.writeText(text);
    notice(`${label} copied`);
    return true;
  } catch {
    notice('Copy failed. Select the value manually.', true);
    return false;
  }
};
export function flash(el, duration = 1400) {
  if (!el) return;
  el.classList.add('copied');
  clearTimeout(el._flashTimer);
  el._flashTimer = setTimeout(() => el.classList.remove('copied'), duration);
}
// Icon-only action button: a 32px+ hit area, a tooltip (hover, focus, tap) and an aria-label.
export const iconBtn = (name, label, attrs = '', cls = '') => `<button type="button" class="icon-btn${cls.includes('primary') ? '' : ' ghost'}${cls ? ` ${cls}` : ''}" data-tip="${esc(label)}" aria-label="${esc(label)}"${attrs ? ` ${attrs}` : ''}>${ico(name)}</button>`;
export const copyBtn = (value, label, cls = '') => iconBtn('copy', `Copy ${label}`, `data-copy-value="${esc(value)}" data-copy-label="${esc(label)}"`, cls);
export function flashCopied(button) {
  if (!button) return;
  const iconOnly = button.classList.contains('icon-btn');
  if (button._label === undefined) {
    button._label = button.innerHTML;
    button._tip = button.dataset.tip;
  }
  button.classList.add('copied');
  if (iconOnly) {
    button.innerHTML = `${ico('check')}<span class="sr-only" aria-live="polite">Copied</span>`;
    button.dataset.tip = 'Copied';
    button.classList.add('tip-open');
  } else {
    button.innerHTML = withIcon('check', 'Copied');
  }
  clearTimeout(button._flashTimer);
  button._flashTimer = setTimeout(() => {
    button.classList.remove('copied', 'tip-open');
    button.innerHTML = button._label;
    if (button._tip !== undefined) button.dataset.tip = button._tip;
    button._label = undefined;
  }, 1400);
}
// Tooltips on [data-tip] show on hover and keyboard focus. A tap or click toggles
// them for touch screens, and Escape or a tap elsewhere hides them.
document.addEventListener('click', e => {
  const target = e.target.closest?.('[data-tip]');
  document.querySelectorAll('.tip-open').forEach(el => { if (el !== target && !el.classList.contains('copied')) el.classList.remove('tip-open'); });
  if (target && !target.classList.contains('copied') && target.matches('.tip, .icon-btn')) target.classList.toggle('tip-open');
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') document.querySelectorAll('.tip-open').forEach(el => el.classList.remove('tip-open'));
});
