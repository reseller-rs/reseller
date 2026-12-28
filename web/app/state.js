// Page, branding, and the state shared between modules.

export const main = document.querySelector('#main');
// Operator branding rendered into the page as inert JSON (see theme.rs).
export const brand = (() => {
  try {
    return JSON.parse(document.querySelector('#branding')?.textContent || '{}');
  } catch {
    return {};
  }
})();
export const brandName = brand.name || 'Reseller';
export const legalName = brand.legal_name || brandName;
export const contactEmail = brand.contact_email || '';
export const admin = location.pathname.startsWith('/admin');
export const workspace = location.pathname.startsWith('/workspace');
export const docsPage = location.pathname.startsWith('/docs');
export const legalPage = /^\/(terms|privacy)(\/|$)/.test(location.pathname);
export const legalKind = location.pathname.startsWith('/privacy') ? 'privacy' : 'terms';
export const oauthPage = location.pathname.startsWith('/oauth/authorize');
export const CUSTOMER_STORE = 'reseller.customer';
export const store = admin ? 'reseller.admin' : CUSTOMER_STORE;

/** State that several modules read and change. */
export const session = {
  // The docs page reads the workspace session (same tab) to list the caller's models.
  token: docsPage || oauthPage || legalPage ? '' : sessionStorage.getItem(store) || '',
  tab: 'overview',
  billingSub: 'overview',
  planCatalog: { plans: [], methods: [] },
  generation: 0,
  billingData: null,
  adminPlans: [],
};

// The operator-issued workspace link carries the dashboard token as `#token=...`.
// Move it into sessionStorage and strip it from the URL right away so it does not
// linger in history, screenshots or referrers.
if (workspace) {
  const fragment = new URLSearchParams(location.hash.slice(1));
  if (fragment.has('token')) {
    const fromLink = fragment.get('token').trim();
    if (fromLink) {
      session.token = fromLink;
      sessionStorage.setItem(store, session.token);
    }
    history.replaceState(null, '', location.pathname + location.search);
  }
}
