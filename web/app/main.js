// Entry point: boots the page and handles page-wide events.
import { manageAccount } from './accounts.js';
import { oauthConsent } from './consent.js';
import { docs } from './docs.js';
import { notice } from './feedback.js';
import { esc } from './format.js';
import { renderFooter, renderHeader } from './header.js';
import { keyDetails } from './keys.js';
import { landing, login } from './landing.js';
import { legal } from './legal.js';
import { go } from './lists.js';
import { requestDetails, requestIndex } from './requests.js';
import { shell } from './shell.js';
import { bootSkeleton } from './skeletons.js';
import { admin, docsPage, legalPage, main, oauthPage, session, workspace } from './state.js';

// Entity links and cross-page navigation, in views and dialogs alike.
document.addEventListener('click', e => {
  const el = e.target.closest('[data-open-account],[data-open-key],[data-go],[data-request-details]');
  if (!el || el.disabled) return;
  if (el.dataset.openAccount) manageAccount(el.dataset.openAccount);
  else if (el.dataset.openKey) keyDetails(el.dataset.openKey);
  else if (el.dataset.go) go(el.dataset.go, Object.fromEntries(new URLSearchParams(el.dataset.goParams || '')));
  else if (el.dataset.requestDetails) {
    const request = requestIndex.get(el.dataset.requestDetails);
    if (request) requestDetails(request);
    else notice('Request details are no longer available. Refresh the list.', true);
  }
});

// Stripe returns to /workspace/?payment=success|cancelled#billing.
const paymentResult = new URLSearchParams(location.search).get('payment');
if (paymentResult) {
  history.replaceState(null, '', location.pathname + location.hash);
  notice(paymentResult === 'success'
    ? 'Payment received. Credit appears as soon as the provider confirms it.'
    : 'Checkout cancelled. You have not been charged.', paymentResult !== 'success');
}
renderHeader();
renderFooter();
const boot = oauthPage ? oauthConsent
  : legalPage ? legal
  : docsPage ? docs
  : !admin && !workspace ? landing
  : session.token ? shell
  : login;
const first = bootSkeleton();
if (first) main.innerHTML = first;
main.setAttribute('aria-busy', 'true');
Promise.resolve(boot()).catch(e => {
  main.innerHTML = `<div class="card error"><strong>Something went wrong</strong><p>${esc(e.message)}</p></div>`;
}).finally(() => main.removeAttribute('aria-busy'));

// On narrow screens list filters fold behind a "Filters" toggle.
document.addEventListener('click', e => {
  const button = e.target.closest('[data-toolbar-toggle]');
  if (!button) return;
  const expanded = button.closest('.toolbar').classList.toggle('expanded');
  button.setAttribute('aria-expanded', String(expanded));
});
