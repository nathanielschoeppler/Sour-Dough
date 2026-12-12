// Your business details and prices in one place. The drafts Claude writes, the
// dashboard and the emails all read from here. The public page (public/index.html)
// shows the same prices: if you change a price here, change it there too.

export const BUSINESS = {
  name: process.env.BUSINESS_NAME || 'Thornapple Web Co.',
  owner: process.env.OWNER_NAME || '',            // your first name, used to sign emails
  email: process.env.BUSINESS_EMAIL || 'hello@example.com',
  phone: process.env.BUSINESS_PHONE || '',
  siteUrl: (process.env.SITE_URL || '').replace(/\/+$/, ''), // e.g. https://thornappleweb.com
  area: 'West Michigan',
  replyPromise: 'within 1 business day',
};

// One-time builds, each also offered monthly ($0 down, 12-month minimum).
export const BUILDS = [
  {
    id: 'Starter', upfront: 1200, monthly: 99,
    for: 'new businesses that need a professional presence',
    includes: 'up to 5 pages, mobile-first design, contact form and click-to-call, Google-ready SEO basics, 2 rounds of revisions',
    terms: '50% to start and 50% before launch',
  },
  {
    id: 'Growth', upfront: 2800, monthly: 229,
    for: 'established businesses ready to get more leads',
    includes: 'up to 12 pages, custom design and copywriting, local SEO and structured data, online booking or quote forms, analytics and lead tracking, 30 days of free edits',
    terms: '50% to start and 50% before launch',
  },
  {
    id: 'Premium', upfront: 5500, monthly: 449,
    for: 'businesses that want a site that does it all',
    includes: 'unlimited pages, online store or custom features, brand refresh (logo and colors), advanced SEO and speed tuning, priority support',
    terms: '40% to start, 30% when the design is approved, and 30% before launch',
  },
];
export const MONTHLY_TERMS = '$0 down, 12-month minimum, then month to month. Hosting, security updates, backups and small edits are included.';

// Ongoing care for sites you built up front, or sites someone already has.
export const CARE_PLANS = [
  { id: 'Basic Care', monthly: 49, includes: 'hosting and SSL, security and software updates, daily backups, uptime monitoring, 30 minutes of edits a month' },
  { id: 'Plus Care', monthly: 99, includes: 'everything in Basic Care, 2 hours of edits a month, a monthly traffic and leads report, Google Business Profile updates' },
  { id: 'Growth Partner', monthly: 249, includes: 'everything in Plus Care, ongoing design improvements, a new page or section each month, local SEO and content work, a quarterly strategy call' },
];
export const CARE_TERMS = 'Month to month, billed in advance. Cancel with 30 days notice.';

export const money = (n) => '$' + Number(n).toLocaleString('en-US');

export function offerText() {
  return [
    'Website builds (pay up front, or monthly):',
    ...BUILDS.map((b) => `- ${b.id}: from ${money(b.upfront)} up front (${b.terms}), or ${money(b.monthly)}/month. For ${b.for}. Includes ${b.includes}.`),
    `Monthly build terms: ${MONTHLY_TERMS}`,
    'Care plans (for sites paid up front, or a site the customer already has):',
    ...CARE_PLANS.map((c) => `- ${c.id}: ${money(c.monthly)}/month. ${c.includes}.`),
    `Care plan terms: ${CARE_TERMS}`,
  ].join('\n');
}

/** Which package a customer picked on the form, if any (the form's package text starts with the name). */
export function pickedPackage(text = '') {
  return [...BUILDS, ...CARE_PLANS].find((p) => String(text).startsWith(p.id))?.id || null;
}
