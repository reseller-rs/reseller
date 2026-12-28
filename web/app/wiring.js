// Attaches the event handlers of a rendered view.
import { api, apiError, endpoint } from './api.js';
import { showBilling } from './billing.js';
import { wireCharts, wireShares } from './charts.js';
import { checkout } from './checkout.js';
import { wireDocs } from './code.js';
import { notice } from './feedback.js';
import { editKeyForm, keyForm, redeemForm, rotateKey } from './keys.js';
import { LIST_DEFAULTS, listStates, syncHash } from './lists.js';
import { cryptoOrder, paymentDetails, payroofSetup, receiptModal } from './orders.js';
import { codeForm, editCodeForm, planForm } from './plan-forms.js';
import { load } from './shell.js';
import { session, store } from './state.js';
import { wireTopUp } from './top-up.js';
import { bindForm, confirmModal, wireCopies } from './ui.js';

export function wire(root) {
  root.querySelectorAll('[data-refresh]').forEach(b => b.onclick = load);
  root.querySelectorAll('[data-create]').forEach(b => b.onclick = keyForm);
  wireCharts(root);
  wireShares(root);
  wireDocs(root);
  wireCopies(root);
  wireTopUp(root);
  root.querySelectorAll('[data-bsub]').forEach((b, i, all) => {
    b.onclick = () => showBilling(b.dataset.bsub);
    b.onkeydown = e => {
      const target = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
      if (target === undefined) return;
      e.preventDefault();
      showBilling(all[(target + all.length) % all.length].dataset.bsub, true);
    };
  });
  root.querySelectorAll('[data-bsub-go]').forEach(b => b.onclick = () => showBilling(b.dataset.bsubGo));
  root.querySelectorAll('[data-scroll]').forEach(b => b.onclick = () => {
    const target = document.getElementById(b.dataset.scroll);
    if (!target) return;
    target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    target.focus({ preventScroll: true });
  });
  root.querySelectorAll('[data-list-form]').forEach(form => {
    form.addEventListener('submit', e => {
      e.preventDefault();
      Object.assign(listStates[form.dataset.listForm], Object.fromEntries(new FormData(form)), { offset: 0 });
      syncHash();
      load();
    });
  });
  root.querySelectorAll('[data-list-clear]').forEach(button => button.onclick = () => {
    const name = button.dataset.listClear;
    Object.assign(listStates[name], LIST_DEFAULTS[name], { limit: listStates[name].limit });
    syncHash();
    load();
  });
  root.querySelectorAll('[data-chip-remove]').forEach(button => button.onclick = () => {
    const state = listStates[button.dataset.chipRemove];
    state[button.dataset.chipField] = '';
    state.offset = 0;
    syncHash();
    load();
  });
  root.querySelectorAll('[data-list-size]').forEach(select => select.onchange = () => {
    const state = listStates[select.dataset.listSize];
    state.limit = Number(select.value);
    state.offset = 0;
    load();
  });
  root.querySelectorAll('[data-list-prev]').forEach(button => button.onclick = () => {
    const state = listStates[button.dataset.listPrev];
    state.offset = Math.max(0, state.offset - state.limit);
    load();
  });
  root.querySelectorAll('[data-list-next]').forEach(button => button.onclick = () => {
    const state = listStates[button.dataset.listNext];
    state.offset += state.limit;
    load();
  });

  const action = (selector, fn) => root.querySelectorAll(selector).forEach(b => b.onclick = async () => {
    b.disabled = true;
    try {
      await fn(b);
    } catch (e) {
      notice(e.message, true);
    } finally {
      b.disabled = false;
    }
  });

  action('[data-rotate]', async b => {
    if (await rotateKey(b.dataset.rotate)) await load();
  });
  action('[data-edit-key]', async b => editKeyForm(b.dataset.editKey, b.dataset.keyName));
  action('[data-plan]', async () => planForm());
  action('[data-edit-plan]', async b => planForm(session.adminPlans.find(x => x.code === b.dataset.editPlan) || { code: b.dataset.editPlan }));
  action('[data-delete-plan]', async b => {
    const code = b.dataset.deletePlan;
    if (!(await confirmModal('Delete plan?', `Delete "${code}"? This cannot be undone. Plans with subscriptions, payments, or codes can only be deactivated.`, 'Delete plan', true))) return;
    await api(endpoint(`plans/${encodeURIComponent(code)}`), 'DELETE');
    notice('Plan deleted');
    await load();
  });
  action('[data-edit-code]', async b => editCodeForm(b));
  action('[data-delete-code]', async b => {
    if (!(await confirmModal('Delete code?', 'Cancel this redeem code? Anyone holding it will no longer be able to redeem it.', 'Delete code', true))) return;
    await api(endpoint(`codes/${b.dataset.deleteCode}`), 'DELETE');
    notice('Code deleted');
    await load();
  });
  action('[data-code]', async () => codeForm());
  action('[data-checkout]', async b => {
    const plan = session.planCatalog.plans.find(p => p.code === b.dataset.checkout);
    if (plan) checkout(plan, session.planCatalog.methods);
  });
  action('[data-order]', async b => cryptoOrder(await api(`/v1/account/payments/${encodeURIComponent(b.dataset.order)}`)));
  action('[data-payment]', async b => paymentDetails(b.dataset.payment));
  action('[data-receipt]', async b => receiptModal(b.dataset.receipt));
  action('[data-payroof]', async () => payroofSetup());
  action('[data-revoke-app]', async b => {
    if (!(await confirmModal('Disconnect app?', `${b.dataset.appName} will lose access to your account right away. You can connect it again later.`, 'Disconnect', true))) return;
    // The body may be empty, so read the status instead of requiring JSON.
    const r = await fetch(`/v1/account/apps/${encodeURIComponent(b.dataset.revokeApp)}`, { method: 'DELETE', headers: { authorization: `Bearer ${session.token}` } });
    if (!r.ok) throw apiError(r, await r.json().catch(() => null));
    notice('App disconnected');
    await load();
  });

  root.querySelectorAll('[data-redeem]').forEach(b => b.onclick = redeemForm);
  if (root.querySelector('#settings')) bindForm(root.querySelector('#settings'), async b => {
    const updates = JSON.parse(b.json);
    await api(endpoint('settings'), 'PATCH', updates);
    if (updates.admin_token) {
      session.token = updates.admin_token;
      sessionStorage.setItem(store, session.token);
    }
    notice('Settings saved');
  });
}
