// Your business details and prices in one place. The drafts Claude writes, the
// dashboard and the emails all read from here. The public page (public/index.html)
// shows the same prices: if you change a price here, change it there too.

export const BUSINESS = {
  name: process.env.BUSINESS_NAME || 'Thornapple Web Co.',
  owner: process.env.OWNER_NAME || '',            // your first name, used to sign emails
  email: process.env.BUSINESS_EMAIL || 'nate@thornappleweb.com',
  phone: process.env.BUSINESS_PHONE || '',
  address: process.env.BUSINESS_ADDRESS || '',   // mailing address (a P.O. box is fine), shown in the footer and emails
  siteUrl: (process.env.SITE_URL || '').replace(/\/+$/, ''), // e.g. https://thornappleweb.com
  area: 'West Michigan',
  replyPromise: 'within 1 business day',
};

// Website builds. Every build is a monthly plan with a one-time starter fee.
export const BUILDS = [
  {
    id: 'Starter', monthly: 99, setup: 299,
    for: 'a new or small business that needs a simple, good-looking site',
    includes: 'up to 5 pages, a design that looks great on phones, a contact form and tap-to-call button, setup so Google can find you, and two rounds of changes before launch',
  },
  {
    id: 'Growth', monthly: 229, setup: 499,
    for: 'a business that wants more calls, bookings and quote requests',
    includes: 'up to 12 pages, a custom design with help writing the words, setup to show up in local searches, online booking or quote requests, and a simple report of visits and calls',
  },
  {
    id: 'Premium', monthly: 449, setup: 999,
    for: 'a bigger site, an online store or something custom',
    includes: 'as many pages as you need, an online store or custom features, a refreshed logo and colors, extra work on speed and search, and first place in line when you need something',
  },
];
export const MONTHLY_TERMS = 'The starter fee is paid before work starts. The monthly plan starts when the site goes live and is billed in advance. 12-month minimum, then month to month. Hosting, security updates, backups and small edits are included.';

// Care plans, for a website someone already has.
export const CARE_PLANS = [
  { id: 'Basic Care', monthly: 49, includes: 'hosting and the secure https lock, security and software updates, daily backups, an alert to me if the site goes down, and 30 minutes of changes a month' },
  { id: 'Plus Care', monthly: 99, includes: 'everything in Basic Care, 2 hours of changes a month, a short monthly visitor report, Google Business Profile updates, and quicker replies' },
];
export const CARE_TERMS = 'Month to month, billed in advance. Cancel anytime with 30 days\' notice.';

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
