// Placeholders painted before data arrives.
import { esc } from './format.js';
import { admin, docsPage, legalKind, legalPage, oauthPage, session, workspace } from './state.js';

/* Skeletons
   Placeholder shapes that mirror the real layout (same cards, grids, and row
   heights) so content replaces them without layout shift. They are inert for
   assistive tech apart from one polite "Loading" status. The busy region carries
   aria-busy while a request is in flight. */
const skel = (cls = 'skel-line', n = 1) => `<span class="skel ${cls}"></span>`.repeat(n);
export const skeleton = (inner, label = 'Loading', cls = 'skeleton-body') =>
  `<div class="skeleton" role="status"><span class="sr-only">${esc(label)}...</span><div class="${cls}" aria-hidden="true">${inner}</div></div>`;
// Each helper uses the same classes as the real element it stands in for, so
// margins, paddings, and grid columns come from the same rules.
const skHead = (actions = false) => `<div class="page-head"><div>${skel('skel-title')}${skel('skel-line md')}</div>${actions ? skel('skel-btn') : ''}</div>`;
const skStats = (n, hint = true) => `<div class="stats">${Array.from({ length: n }, () => `<div class="card metric-card">${skel('skel-label')}${skel('skel-metric')}${hint ? skel('skel-line md') : ''}</div>`).join('')}</div>`;
const skBanner = () => `<div class="banner"><div>${skel('skel-label')}${skel('skel-metric')}${skel('skel-line md')}</div><div class="actions">${skel('skel-btn', 2)}</div></div>`;
const skCardHead = (button = false) => `<div class="card-head">${skel('skel-h3')}${button ? skel('skel-btn small') : ''}</div>`;
const skChart = () => `<div class="card">${skCardHead(true)}${skel('skel-chart')}</div>`;
const skToolbar = () => `<div class="toolbar">${skel('skel-input wide')}${skel('skel-input', 3)}${skel('skel-btn')}</div>`;
const skPager = () => `<div class="pager">${skel('skel-line sm')}<div class="pager-actions">${skel('skel-btn', 2)}</div></div>`;
export const skTable = (rows = 6, cols = 5, tall = false) => `<div class="skel-table"><div class="skel-row head cols-${cols}">${skel('skel-line sm', cols)}</div>${Array.from({ length: rows }, () => `<div class="skel-row${tall ? ' tall' : ''} cols-${cols}">${skel('skel-line md')}${skel('skel-line sm', cols - 1)}</div>`).join('')}</div>`;
const skFacts = n => `<div class="skel-facts">${Array.from({ length: n }, () => `<div class="skel-fact">${skel('skel-line sm')}${skel('skel-line lg')}</div>`).join('')}</div>`;
// Plan cards, reassurance row, and the FAQ, as on the landing page and the billing catalog.
const skPlans = n => `<div class="plans pricing" data-count="${n}">${Array.from({ length: n }, () => `<div class="card plan-card skel-plan"><div class="plan-top">${skel('skel-line sm')}</div>${skel('skel-price')}${skel('skel-line md')}<div class="skel-feats">${skel('skel-line lg', 3)}</div>${skel('skel-line lg')}${skel('skel-btn wide')}</div>`).join('')}</div><div class="assurance skel-assure">${skel('skel-line md', 3)}</div>${skel('skel-note')}<div class="faq">${skel('skel-faq', 5)}</div>`;
const skHero = () => `<div class="card balance-hero"><div class="balance-main">${skel('skel-label')}${skel('skel-balance')}${skel('skel-line md')}</div><div class="actions">${skel('skel-btn')}</div></div>`;
const skCard = body => `<div class="card">${body}</div>`;
const skSeg = n => `<div class="seg-tabs">${skel('skel-seg', n)}</div>`;
const skCode = () => skel('skel-code');
const skRanks = n => `<div class="skel-ranks">${skel('skel-rank', n)}</div>`;

const SKELETON_VIEWS = {
  overview: () => admin
    ? `${skHead(true)}${skStats(4)}${skChart()}${skStats(3)}<div class="split-even">${skCard(skCardHead(true) + skRanks(5))}${skCard(skCardHead(true) + skRanks(5))}</div>${skCard(`${skCardHead(true)}${skel('skel-line lg', 2)}`)}`
    : `${skBanner()}${skStats(4)}${skChart()}${skCard(`${skCardHead(true)}${skTable(5, 5)}`)}`,
  keys: () => `${skHead(!admin)}${skToolbar()}${skTable(8, admin ? 7 : 6, true)}${skPager()}`,
  accounts: () => `${skHead()}${skToolbar()}${skTable(8, 7, true)}${skPager()}`,
  payments: () => `${skHead(true)}${skToolbar()}${skTable(8, 7, true)}${skPager()}`,
  requests: () => `${skHead(true)}${skToolbar()}${skTable(8, 6, true)}${skPager()}`,
  routing: () => `${skHead(true)}${skStats(4)}${skCard(`${skCardHead()}${skTable(3, 7, true)}`)}${skCard(`${skCardHead()}${skTable(5, 8, true)}`)}`,
  usage: () => `${skHead()}${skStats(3, false)}${skChart()}${skCard(`${skCardHead()}${skTable(4, 4)}`)}${skCard(`${skCardHead()}${skTable(5, 4)}`)}`,
  billing: () => session.billingSub === 'add'
    ? `${skSeg(3)}<div class="bill-body"><div class="bill-section"><div class="section-head">${skel('skel-h3')}</div><div class="plan-tiles">${skel('skel-tile', 3)}</div></div><div class="bill-section"><div class="section-head">${skel('skel-h3')}</div><div class="ways">${skel('skel-way', 2)}</div></div>${skel('skel-more')}</div>`
    : session.billingSub === 'history'
      ? `${skSeg(3)}<div class="bill-body"><div class="bill-section"><div class="section-head">${skel('skel-h3')}</div>${skTable(3, 5, true)}</div>${skel('skel-more', 2)}</div>`
      : `${skSeg(3)}<div class="bill-body">${skHero()}<div class="balance-grid">${skCard(`${skel('skel-label')}${skel('skel-metric')}${skel('skel-line md')}`)}${skCard(`${skel('skel-label')}${skel('skel-metric')}${skel('skel-line md')}`)}${skCard(`${skel('skel-label')}${skel('skel-metric')}${skel('skel-line md')}`)}</div></div>`,
  connect: () => `${skHead(true)}${skCard(`${skCardHead()}${skFacts(3)}`)}${skCard(`${skCardHead()}${skTable(3, 5)}`)}${skCard(`${skCardHead()}${skel('skel-tab-row')}${skCode()}`)}<div class="docs-title">${skel('skel-h3')}</div>${skCard(`${skCardHead()}${skel('skel-line lg', 2)}${skel('skel-btn')}${skel('skel-line md', 4)}`)}<div class="section-gap"></div>${skCard(`${skCardHead()}${skTable(2, 4, true)}`)}<div class="docs-title">${skel('skel-h3')}</div><div class="docs-split">${skCard(skel('skel-code'))}${skCard(skel('skel-code'))}</div>`,
  plans: () => `${skHead(true)}${skTable(5, 7, true)}`,
  codes: () => `${skHead(true)}${skTable(5, 5, true)}`,
  settings: () => `${skHead()}${skel('skel-callout')}${skCard(`${skel('skel-line sm')}${skel('skel-textarea')}`)}`,
};
export const viewSkeleton = name => skeleton((SKELETON_VIEWS[name] || SKELETON_VIEWS.keys)(), 'Loading');
const tabsSkeleton = () => `<div class="tabs" aria-hidden="true">${skel('skel-tab', admin ? 9 : 6)}</div>`;
export const modalSkeleton = () => skeleton(`${skel('skel-title')}${skFacts(4)}${skel('skel-chart')}${skTable(3, 4)}`, 'Loading details', 'skeleton-body stack');
export const plansSkeleton = () => skeleton(skPlans(3), 'Loading plans');
// Docs and legal pages: contents column plus the article column.
const docNavSkeleton = n => `<div class="skel-nav">${skel('skel-eyebrow')}${skel('skel-navlink', n)}<div class="skel-nav-legal">${skel('skel-navlink', 2)}</div></div>`;
const docsSkeleton = () => skeleton(`${docNavSkeleton(9)}<div class="skel-article"><div class="skel-doc-hero"><div>${skel('skel-eyebrow')}${skel('skel-title')}${skel('skel-line lg', 2)}${skel('skel-btn')}</div>${skel('skel-block')}</div>${skel('skel-h2')}<div class="skel-steps">${skel('skel-step', 3)}</div>${skCode()}</div>`, 'Loading documentation', 'skel-docs');
const legalSkeleton = () => skeleton(`${docNavSkeleton(legalKind === 'privacy' ? 12 : 17)}<div class="skel-article">${skel('skel-line sm')}${skel('skel-title')}${skel('skel-line md')}${skel('skel-line lg', 3)}${skel('skel-h2')}${skel('skel-line lg', 5)}${skel('skel-h2')}${skel('skel-line lg', 4)}</div>`, 'Loading document', 'skel-docs');
const landingSkeleton = () => skeleton(`<div class="skel-landing"><div>${skel('skel-eyebrow')}${skel('skel-hero', 2)}${skel('skel-line lg', 3)}<div class="actions start">${skel('skel-btn', 2)}</div></div>${skel('skel-block')}</div><div class="home-section">${skel('skel-eyebrow')}${skel('skel-title')}<div class="skel-steps">${skel('skel-step', 3)}</div></div><div class="home-section">${skel('skel-eyebrow')}${skel('skel-title')}${skCard(`${skCardHead(true)}${skCode()}`)}</div><div class="home-section">${skel('skel-eyebrow')}${skel('skel-title')}${skPlans(3)}</div>`, 'Loading');
export const consentSkeleton = () => skeleton(`<div class="card consent-card"><div class="skel-center">${skel('skel-circle', 2)}</div>${skel('skel-consent-title', 2)}${skel('skel-line lg')}<div class="consent-section">${skel('skel-line sm')}${skel('skel-line lg', 2)}</div><div class="consent-section">${skel('skel-line sm')}${skel('skel-seg-bar')}${skel('skel-input')}</div><div class="skel-buttons">${skel('skel-btn', 2)}</div></div>`, 'Loading authorization request', 'skel-consent');
const shellSkeleton = () => `${tabsSkeleton()}<section id="content" aria-busy="true">${viewSkeleton('overview')}</section>`;
// Painted before any data is known, so every route has a shaped placeholder at once.
export function bootSkeleton() {
  if (docsPage) return docsSkeleton();
  if (legalPage) return legalSkeleton();
  if (oauthPage) return consentSkeleton();
  if (admin || workspace) return session.token ? shellSkeleton() : '';
  return landingSkeleton();
}
