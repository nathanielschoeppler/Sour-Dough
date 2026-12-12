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

// Website builds. Every build is a monthly plan with a one-time starter fee.
export const BUILDS = [
  {
    id: 'Starter', monthly: 99, setup: 299,
    for: 'new businesses that need a professional presence',
    includes: 'up to 5 pages, mobile-first design, contact form and click-to-call, Google-ready SEO basics, 2 rounds of revisions',
  },
  {
    id: 'Growth', monthly: 229, setup: 499,
    for: 'established businesses ready to get more leads',
    includes: 'up to 12 pages, custom design and copywriting, local SEO and structured data, online booking or quote forms, analytics and lead tracking',
  },
  {
    id: 'Premium', monthly: 449, setup: 999,
    for: 'businesses that want a site that does it all',
    includes: 'unlimited pages, online store or custom features, brand refresh (logo and colors), advanced SEO and speed tuning, priority support',
  },
];
export const MONTHLY_TERMS = 'The starter fee is paid before work starts. The monthly plan starts when the site goes live and is billed in advance. 12-month minimum, then month to month. Hosting, security updates, backups and small edits are included.';

// Care plans, for a website someone already has.
export const CARE_PLANS = [
  { id: 'Basic Care', monthly: 49, includes: 'hosting and SSL, security and software updates, daily backups, uptime monitoring, 30 minutes of changes a month' },
  { id: 'Plus Care', monthly: 99, includes: 'everything in Basic Care, 2 hours of changes a month, a monthly visitor report, Google Business Profile updates, priority replies' },
];
export const CARE_TERMS = 'Month to month, billed in advance. Cancel with 30 days notice.';

export const money = (n) => '$' + Number(n).toLocaleString('en-US');

export function offerText() {
  return [
    'Website builds (monthly plans, each with a one-time starter fee; there is no pay-up-front option):',
    ...BUILDS.map((b) => `- ${b.id}: ${money(b.monthly)}/month plus a one-time ${money(b.setup)} starter fee. For ${b.for}. Includes ${b.includes}.`),
    `Build terms: ${MONTHLY_TERMS}`,
    'Care plans (for a website the customer already has and wants us to look after):',
    ...CARE_PLANS.map((c) => `- ${c.id}: ${money(c.monthly)}/month. ${c.includes}.`),
    `Care plan terms: ${CARE_TERMS}`,
  ].join('\n');
}

/** Which package a customer picked on the form, if any (the form's package text starts with the name). */
export function pickedPackage(text = '') {
  return [...BUILDS, ...CARE_PLANS].find((p) => String(text).startsWith(p.id))?.id || null;
}
