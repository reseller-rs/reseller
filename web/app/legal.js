// Terms and privacy pages.
import { wireToc } from './docs.js';
import { esc } from './format.js';
import { ico, withIcon } from './icons.js';
import { LEGAL_LABELS, legalUrl } from './links.js';
import { brandName, contactEmail, legalKind, legalName, main } from './state.js';

/* Legal pages
   /terms and /privacy render from the data below. Operator values (legal name,
   contact address) are escaped once here and interpolated into trusted markup.
   Bump LEGAL_UPDATED whenever the wording changes. */
const LEGAL_UPDATED = '2026-11-28';
const legalDate = () => new Date(`${LEGAL_UPDATED}T00:00:00Z`).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });

function legalContent(kind) {
  const co = esc(legalName);
  const svc = esc(brandName);
  const mail = contactEmail ? `<a href="mailto:${esc(contactEmail)}">${esc(contactEmail)}</a>` : '';
  // Contact wording that disappears cleanly when no address is configured.
  const atMail = mail ? ` at ${mail}` : '';
  const terms = `<a href="${esc(legalUrl('terms') || '/terms')}">Terms of Service</a>`;
  const privacy = `<a href="${esc(legalUrl('privacy') || '/privacy')}">Privacy Policy</a>`;
  if (kind === 'privacy') {
    return {
      title: 'Privacy Policy',
      intro: `This policy explains what personal data ${co} ("we", "us") collects when you use ${svc}, why we collect it, who receives it, and the choices you have.`,
      sections: [
        { id: 'who-we-are', title: 'Who we are', body: [
          `${co} operates ${svc}, an OpenAI-compatible API and workspace that forwards your requests to third-party AI model providers. We are the controller of the personal data described in this policy.`,
          mail ? `You can reach us at ${mail} with any question about your data.` : '',
        ] },
        { id: 'data-we-collect', title: 'Data we collect', body: [
          { ul: [
            '<strong>Account data</strong>: an account ID, the names you give your API keys, hashed key secrets and short key prefixes, and an optional contact such as an email address if you provide one.',
            '<strong>Technical data</strong>: the IP address of your requests and sign-ups, including requests to free models without a key, where it identifies your free-tier allowance, and anti-abuse signals such as proof-of-work results and rate-limit counters.',
            '<strong>API request metadata and usage</strong>: for each request we keep request metadata such as the route, model, token counts, characters, audio seconds or images, status, duration, timestamps and the amount billed. This data powers your usage history and billing.',
            '<strong>Payment records</strong>: the plan or top-up you bought, price, payment method, status, provider and transaction identifiers (including blockchain transaction hashes and your deposit addresses), and App Store or Google Play transaction identifiers. We do not receive or store full card numbers.',
            '<strong>Messages you send us</strong>, if you contact support.',
          ] },
          `<strong>Prompts and outputs.</strong> The content of your requests and the model responses are forwarded to the upstream AI providers that serve the model you chose. We do not store prompts or outputs beyond the request metadata listed above. Free models are often served by providers whose free plans may keep requests or use them to improve their own products, so do not send sensitive data to a free model.`,
        ] },
        { id: 'how-we-use-data', title: 'How and why we use data', body: [
          'We use personal data only for the purposes below, each with its legal basis where data protection law requires one.',
          { ul: [
            '<strong>Providing the Service</strong> (creating accounts and keys, routing requests, showing usage and billing). Legal basis: performance of our contract with you.',
            '<strong>Processing payments and keeping financial records</strong>. Legal basis: contract, and compliance with legal obligations.',
            '<strong>Security, fraud prevention and abuse control</strong>, including rate limits, new-account limits and refund-abuse checks. Legal basis: our legitimate interests in protecting the Service and other customers.',
            '<strong>Sharing consumption data with app stores</strong> when you request a refund (see the dedicated section below). Legal basis: legitimate interests in preventing fraud and refund abuse, and your agreement given at sign-up.',
            '<strong>Support and service messages</strong>. Legal basis: contract and legitimate interests.',
            '<strong>Operating and improving the Service</strong> using aggregated usage statistics. Legal basis: legitimate interests.',
            '<strong>Legal claims and compliance</strong>. Legal basis: legal obligation and legitimate interests.',
          ] },
          'We do not sell personal data and we do not use it for advertising.',
        ] },
        { id: 'app-store-sharing', title: 'Sharing consumption data with app stores', body: [
          `When you request a refund from Apple for an App Store purchase, or a refund or chargeback through Google Play, the store may ask us for information about how the purchase was used. In that case we may send the store:`,
          { ul: [
            'how much of the purchase was used (for example the share of the plan quota or credit that was consumed), and',
            'the delivery status of the purchase (whether the plan or credit was delivered to your account).',
          ] },
          'We do not send your prompts, outputs, API keys or dashboard tokens. The store uses this information only to decide the refund request.',
          '<strong>Legal basis.</strong> Our legitimate interests in preventing fraud and refund abuse, and your agreement, which you give by accepting the Terms and this Privacy Policy when you create your account.',
          `<strong>How to withdraw.</strong> You can withdraw your agreement at any time by contacting us${atMail}, or by calling <code>PATCH /v1/account</code> with the body <code>{"consumption_consent": false}</code> using your API key or dashboard token. Withdrawal does not affect sharing that already took place. After you withdraw, the store decides your refund request without this information, which can affect the outcome.`,
          '<strong>Retention.</strong> We keep a record of what was shared with the store together with the related payment record, for as long as we keep that record.',
        ] },
        { id: 'sharing', title: 'Who receives your data', body: [
          'We share personal data only with service providers that process it on our behalf or as needed to deliver what you asked for:',
          { ul: [
            '<strong>Upstream AI providers</strong> receive the prompts, files and parameters of the requests you send, so that they can produce a response.',
            '<strong>Payment providers</strong>: Stripe for card payments, Payroof for crypto payments, and Apple and Google for App Store and Google Play purchases.',
            '<strong>Infrastructure providers</strong> that host and secure the Service.',
            '<strong>Authorities and advisers</strong> when the law requires it or to establish or defend legal claims.',
          ] },
          'These providers have their own privacy policies and, where they act as our processors, are bound by data processing terms.',
        ] },
        { id: 'transfers', title: 'International transfers', body: [
          'Our providers may process data in countries other than your own, including countries outside the European Economic Area and the United Kingdom. Where required, we rely on safeguards such as standard contractual clauses.',
        ] },
        { id: 'retention', title: 'Retention', body: [
          'We keep account data and request metadata while your account is active, and afterwards only as long as needed for billing, tax, security and legal purposes. Payment records are kept for the period required by financial regulations. When data is no longer needed, we delete or anonymise it.',
        ] },
        { id: 'cookies', title: 'Cookies and local storage', body: [
          'We do not use advertising or tracking cookies. The web pages store a small amount of data in your browser:',
          { ul: [
            '<strong>Theme preference</strong> (light or dark) in local storage, so the site looks the way you chose.',
            '<strong>Session token</strong>: when you sign in to the workspace, your dashboard token or API key is kept in session storage for that browser tab and is removed when you sign out or close the tab.',
          ] },
          'You can clear this data at any time in your browser settings.',
        ] },
        { id: 'security', title: 'Security', body: [
          'We protect data with encryption in transit, hashed key secrets, access controls and rate limits. No system is perfectly secure, so keep your API keys and dashboard token private and rotate them if you suspect misuse.',
        ] },
        { id: 'your-rights', title: 'Your rights', body: [
          `Depending on where you live, you may have the right to access, correct or delete your personal data, to restrict or object to its processing, to receive it in a portable format, and to withdraw consent you have given. To exercise a right, contact us${atMail}. You also have the right to complain to your local data protection authority.`,
        ] },
        { id: 'children', title: 'Children', body: [
          `${svc} is not directed to children under 16, and we do not knowingly collect their personal data. If you believe a child has created an account, contact us so that we can delete it.`,
        ] },
        { id: 'changes', title: 'Changes to this policy', body: [
          `We may update this policy. The date above shows the latest version, and we will give notice of material changes, for example in the workspace or by email if you gave us an address. The current ${terms} apply together with this policy.`,
        ] },
        { id: 'contact', title: 'Contact', body: [
          mail ? `Questions or requests about this policy can be sent to ${co} at ${mail}.` : `Questions or requests about this policy can be sent to ${co} through the support channel the operator of this service provides.`,
        ] },
      ],
    };
  }
  return {
    title: 'Terms of Service',
    intro: `These terms govern your use of ${svc}, provided by ${co} ("we", "us"). Please read them together with our ${privacy}.`,
    sections: [
      { id: 'agreement', title: 'Agreement', body: [
        `By creating an account, creating or using an API key, or buying a plan, you agree to these Terms of Service and to our ${privacy}. If you do not agree, do not use the Service. You must be at least 16 years old and able to enter a binding contract, and if you use the Service for an organisation you confirm that you may bind it.`,
      ] },
      { id: 'service', title: 'The Service', body: [
        `${svc} provides an OpenAI-compatible API, a Model Context Protocol (MCP) endpoint and a web workspace. Your requests are forwarded to third-party AI model providers for text, speech, transcription and image generation, and the responses are returned to you. The workspace lets you manage keys, see usage and request history, and pay for plans.`,
        'Models, features, prices and availability can change, and we do not promise that a particular model remains available.',
      ] },
      { id: 'accounts', title: 'Accounts and API keys', body: [
        'You can create an account without a password. Sign-up gives you an API key, which calls the API, and a dashboard token, which manages the account. Both are shown only once, so store them securely.',
        { ul: [
          'Provide accurate information and keep your credentials private. You are responsible for all activity under your keys and tokens.',
          'Tell us promptly if a key is lost or abused. You can rotate or block keys in the workspace.',
          'All keys of an account share one balance and one usage quota.',
          'Do not resell, sublicense or share access to the Service without our written agreement.',
        ] },
      ] },
      { id: 'acceptable-use', title: 'Acceptable use', body: [
        'You agree not to use the Service to:',
        { ul: [
          'break the law or infringe the rights of others, or generate content that is illegal, such as child sexual abuse material,',
          'violate the usage policies of the upstream model providers, which also apply to you,',
          'create malware, run fraud or phishing, or harass, threaten or deceive people,',
          'bypass rate limits, spend limits, the sign-up proof of work, or other protections, or use several accounts or addresses to get around free-tier limits,',
          'probe, overload or disrupt the Service, or attempt to access data that is not yours.',
        ] },
        'We may block keys or suspend accounts that break these rules, with or without notice when the risk is serious.',
      ] },
      { id: 'subscriptions', title: 'Subscriptions and monthly quota', body: [
        'A subscription gives your account a usage quota for each month of its term (for example 1, 6 or 12 months). The quota resets at the start of each billing period, and unused quota does not carry over.',
        'Each request is priced from its measured usage (tokens, characters, audio seconds or images) and counted against your quota. Numbers of requests shown in the Service are estimates for typical requests. Long prompts and outputs use more.',
        'Plans paid by card or crypto are prepaid for the chosen term and do not renew automatically. Plans bought through the App Store or Google Play renew according to the rules of that store, and you manage them in your store account.',
      ] },
      { id: 'top-ups', title: 'Top-ups', body: [
        'Where offered, top-ups add usage to your account. Top-ups never expire, and they are used after your monthly quota is used up.',
      ] },
      { id: 'free-models', title: 'Free models', body: [
        'Where offered, some models can be used without an account or API key. Free models are never billed and have no cash value. They are rate limited per client, with limits on requests per minute and per day, tokens per day, requests in flight at once, output length and request size. A client is identified by its network address, so people on one network share one allowance. Accounts that have paid, or that we trust, get their own allowance.',
        'Free models are provided as is, may be slower or less capable than paid models, and may change or disappear at any time. We may lower or end free access, for example to prevent abuse. When you reach a limit the API answers with 429 or 503 and a Retry-After header, and you must wait before trying again.',
      ] },
      { id: 'payments', title: 'Payments', body: [
        'Prices are shown in US dollars and may exclude taxes, which are added where required. You can pay by card, by cryptocurrency, or through the App Store or Google Play where available.',
        { ul: [
          '<strong>Card</strong> payments are processed by Stripe, and <strong>crypto</strong> payments are detected by Payroof. Send only the tokens and networks the payment screen lists, because other transfers may be lost and we cannot recover them. Network fees are yours.',
          '<strong>App Store and Google Play</strong> purchases are governed by the terms of Apple or Google. Those companies handle billing, and they decide refunds for store purchases, not us.',
          'Except where the law or the payment screen says otherwise, payments are non-refundable once the purchased usage has been delivered.',
        ] },
      ] },
      { id: 'refund-abuse', title: 'Refunds, chargebacks and refund abuse', body: [
        'If a store refunds a purchase, or a card payment is reversed, we remove the usage that purchase provided. Usage you already consumed may be recorded as a debt on your account.',
        'To protect the Service from people who consume usage and then reverse the payment, we may suspend an account after a refund or chargeback, block it from buying again, limit or review purchases from new accounts (for example with a daily cap), and refuse service in cases of repeated abuse.',
        `When you ask Apple or Google for a refund, we may share consumption data with that store as described in the ${privacy}. Please contact us first if something is wrong with a purchase.`,
      ] },
      { id: 'limits', title: 'Usage limits and fair use', body: [
        'We apply rate limits, concurrency limits, spend limits, free-tier limits and daily limits on creating keys and new accounts. When you reach a limit the API answers with an error, such as 429 or 503 with a Retry-After header, or 402 when your quota and top-ups are used up.',
        'We may change limits to keep the Service reliable and fair for everyone. Do not use the Service in ways that place an unreasonable load on it.',
      ] },
      { id: 'providers', title: 'Third-party model providers', body: [
        'The AI models are operated by third parties. Your requests, including prompts and files, are sent to the provider that serves the model you chose, and that provider processes them under its own terms. We do not control those providers and are not responsible for their availability or conduct.',
        'You are responsible for the content you send and for having the rights to use it. Do not send data you are not allowed to share. AI output can be inaccurate or inappropriate, so review it before relying on it.',
      ] },
      { id: 'your-content', title: 'Your content', body: [
        'You keep your rights in the content you send and receive. You give us the permission needed to process it to provide the Service, which includes forwarding it to the providers you choose. We keep request metadata and not the content, as described in the ' + privacy + '.',
      ] },
      { id: 'disclaimers', title: 'Disclaimers', body: [
        'The Service is provided "as is" and "as available". To the fullest extent the law allows, we disclaim all warranties, express or implied, including fitness for a particular purpose, accuracy of AI output, and uninterrupted or error-free operation.',
      ] },
      { id: 'liability', title: 'Limitation of liability', body: [
        'To the fullest extent the law allows, we are not liable for indirect, incidental, special or consequential damages, or for lost profits, data or goodwill. Our total liability for any claim relating to the Service is limited to the greater of the amount you paid us in the 12 months before the claim and 100 US dollars.',
        'Nothing in these Terms limits liability that cannot be limited by law. You agree to compensate us for claims and losses caused by your breach of these Terms or your misuse of the Service.',
      ] },
      { id: 'termination', title: 'Suspension and termination', body: [
        'You can stop using the Service at any time. We may suspend or end your access if you break these Terms, if we suspect fraud or abuse, if a payment is reversed, or if the law requires it. Unused prepaid usage is not refunded when we end access because of your breach, except where the law says otherwise. Sections that by their nature should continue, such as payments, disclaimers and liability, survive termination.',
      ] },
      { id: 'changes', title: 'Changes to these Terms', body: [
        'We may update these Terms. The date above shows the latest version. We will give notice of material changes, for example in the workspace, and the new Terms apply to your use after that notice. If you do not agree, stop using the Service.',
      ] },
      { id: 'law', title: 'Governing law', body: [
        `These Terms are governed by the laws of the place where ${co} is established, without regard to conflict-of-law rules. Mandatory consumer protections in your country of residence still apply.`,
      ] },
      { id: 'contact', title: 'Contact', body: [
        mail ? `Questions about these Terms can be sent to ${co} at ${mail}.` : `Questions about these Terms can be sent to ${co} through the support channel the operator of this service provides.`,
      ] },
    ],
  };
}

const legalBody = items => items.filter(Boolean).map(item => typeof item === 'string' ? `<p>${item}</p>` : `<ul class="doc-list">${item.ul.map(li => `<li>${li}</li>`).join('')}</ul>`).join('');

export function legal() {
  const kind = legalKind;
  const doc = legalContent(kind);
  const other = kind === 'terms' ? 'privacy' : 'terms';
  document.title = `${doc.title} - ${brandName}`;
  main.innerHTML = `
    <div class="docs-layout legal">
      <nav class="docs-nav" aria-label="Contents">
        <button type="button" class="docs-nav-toggle" aria-expanded="false" aria-controls="docs-toc"><span>Contents</span><strong data-toc-current>${esc(doc.sections[0].title)}</strong></button>
        <div class="eyebrow">Contents</div>
        <ol id="docs-toc" class="legal-toc">${doc.sections.map(sec => `<li><a href="#${sec.id}" data-doc-link="${sec.id}">${esc(sec.title)}</a></li>`).join('')}</ol>
        <div class="docs-nav-legal"><a href="/">${ico('back')}Back to ${esc(brandName)}</a></div>
      </nav>
      <article class="docs-body legal-doc">
        <div class="legal-head">
          <div class="eyebrow">Legal</div>
          <h1>${esc(doc.title)}</h1>
          <p class="lead">${doc.intro}</p>
          <p class="legal-meta">${ico('clock')}<span>Last updated <time datetime="${LEGAL_UPDATED}">${esc(legalDate())}</time></span></p>
        </div>
        ${doc.sections.map((sec, n) => `<section id="${sec.id}" class="doc-section legal-section"><h2><span class="sec-num">${n + 1}.</span>${esc(sec.title)}</h2>${legalBody(sec.body)}</section>`).join('')}
        <div class="legal-foot">
          <a class="button ghost" href="/">${withIcon('back', `Back to ${brandName}`)}</a>
          <a class="button ghost" href="/${other}">${withIcon(other === 'terms' ? 'file' : 'lock', LEGAL_LABELS[other])}</a>
        </div>
      </article>
    </div>`;
  wireToc(main);
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}
