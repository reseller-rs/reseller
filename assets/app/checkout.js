// Choosing a payment method for a plan.
import { api } from './api.js';
import { notice } from './feedback.js';
import { esc } from './format.js';
import { ico, withIcon } from './icons.js';
import { legalLink } from './links.js';
import { runOrder } from './orders.js';
import { ESTIMATE_NOTE, monthsLabel, planFacts, planInfo, planRequests, usdShort } from './plans.js';
import { load } from './shell.js';
import { session } from './state.js';
import { bindForm, modal, setModalTitle, tip } from './ui.js';

const METHOD_INFO = {
  stripe: ['Card', 'Stripe'],
  crypto: ['Crypto', 'USDC, USDT'],
};
export function checkout(plan, methods) {
  if (!methods.length) return notice('Online payments are not enabled. Use a code.', true);
  const i = planInfo(plan);
  const r = planRequests(i);
  const term = i.topup ? 'One-time top-up' : i.price > 0 ? `${usdShort(i.perMonth)} a month for ${monthsLabel(i.months)}` : monthsLabel(i.months);
  modal('Checkout', `<div data-pay>
    <form class="checkout">
      <section class="co-plan" aria-label="Order">
        <div class="co-info"><div class="label">${i.topup ? 'Top-up' : 'Plan'}</div><div class="co-name">${esc(plan.name || plan.code)}</div><div class="hint">${esc(term)}${tip(i.topup ? 'Top-ups never expire. The monthly quota is used first, then your top-up balance.' : 'Prepaid for the whole term, with no auto-renewal. The quota is shared by all your keys.')}</div></div>
        <div class="co-total"><div class="label">Total today</div><div class="co-price">${esc(usdShort(i.price))}</div></div>
      </section>
      <div class="co-credit">${ico('zap', 20)}<div><strong>${esc(r.main)}</strong> <span class="muted">${esc(r.sub)}</span>${tip(ESTIMATE_NOTE)}</div></div>
      <fieldset class="method-choice"><legend>Pay with</legend>
        ${methods.map((m, n) => `<label class="method"><input type="radio" name="method" value="${esc(m)}"${n === 0 ? ' checked' : ''}><span class="method-body"><strong>${esc(METHOD_INFO[m]?.[0] || m)}</strong><span class="hint">${esc(METHOD_INFO[m]?.[1] || '')}</span></span></label>`).join('')}
      </fieldset>
      <details class="more"><summary>Plan details</summary>
        ${planFacts(plan)}
      </details>
      <p class="clickwrap">By continuing, you agree to the ${legalLink('terms', { newTab: true })} and ${legalLink('privacy', { newTab: true })}.</p>
      <div class="actions sticky-actions"><button type="button" class="ghost" data-cancel>Cancel</button><button type="submit" class="primary" data-submit>Continue</button></div>
    </form>
  </div>`, d => {
    const box = d.querySelector('[data-pay]');
    const form = box.querySelector('form');
    const submit = form.querySelector('[data-submit]');
    const label = () => {
      const m = form.elements.method.value;
      submit.innerHTML = m === 'stripe' ? withIcon('card', `Pay ${usdShort(i.price)} by card`) : withIcon('wallet', 'Continue to crypto');
    };
    label();
    form.addEventListener('change', label);
    form.querySelector('[data-cancel]').onclick = () => d.close();
    bindForm(form, async b => {
      const v = await api('/v1/account/checkout', 'POST', { plan_code: plan.code, method: b.method });
      if (v.method === 'crypto') {
        setModalTitle(d, 'Pay with crypto');
        runOrder(d, v);
        if (session.tab === 'billing') load();
        return;
      }
      const url = new URL(v.url);
      if (url.protocol !== 'https:' || url.hostname !== 'checkout.stripe.com') throw new Error('Unexpected checkout URL');
      submit.textContent = 'Redirecting to Stripe...';
      submit.disabled = true;
      location.href = url.href;
      await new Promise(() => {});
    });
  }, 'narrow sheet');
}
