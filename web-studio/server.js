// Thornapple Web Co. website + private dashboard. Every request is audited and a reply is
// drafted automatically; you review it and click send.
//   npm start            -> http://localhost:3000        (public site)
//                           http://localhost:3000/admin/ (your private dashboard)
//
// Env (see README for the full list):
//   ADMIN_PASSWORD     password for /admin (if unset, a random one is printed at startup)
//   ANTHROPIC_API_KEY  lets Claude write each reply (otherwise a template is used)
//   RESEND_API_KEY + MAIL_FROM   send emails (replies, request alerts, confirmations) via resend.com
//   BUSINESS_EMAIL, BUSINESS_PHONE, BUSINESS_ADDRESS, OWNER_NAME, SITE_URL   your details, shown on the site and in emails
//   NOTIFY_EMAIL       where new-request alerts go (default: BUSINESS_EMAIL)
//   LEAD_WEBHOOK_URL   optional Zapier/Make/Slack webhook, called when a request is ready to review
//   DATA_DIR           where requests are saved (default ./data). Point it at a persistent disk.
//   TRUST_PROXY=1      when hosted behind Render/Railway/Fly, so rate limits use the visitor's real IP
//   PORT               default 3000

import http from 'node:http';
import crypto from 'node:crypto';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeSite } from './lib/analyze.js';
import { makeDraft, aiReady, REVIEW_LINK } from './lib/draft.js';
import { BUSINESS, BUILDS, CARE_PLANS, MONTHLY_TERMS, CARE_TERMS } from './lib/offer.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const AUDITS = path.join(DATA, 'audits');
const LEADS_FILE = path.join(DATA, 'leads.json');
const REVIEWS_FILE = path.join(DATA, 'reviews.json');
const PORT = Number(process.env.PORT) || 3000;

let ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
if (!ADMIN_PASSWORD) {
  ADMIN_PASSWORD = crypto.randomBytes(6).toString('base64url');
  console.log(`\n  No ADMIN_PASSWORD set. Temporary admin password for this run: ${ADMIN_PASSWORD}\n`);
}

const MAIL_FROM = process.env.MAIL_FROM || process.env.NOTIFY_FROM || '';
const emailReady = () => Boolean(process.env.RESEND_API_KEY && MAIL_FROM);
const NOTIFY_TO = process.env.NOTIFY_EMAIL || process.env.BUSINESS_EMAIL || '';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8', '.woff2': 'font/woff2',
};

// ---------------------------------------------------------------- helpers
const hits = new Map(); // key -> timestamps
function clientIp(req) {
  if (process.env.TRUST_PROXY === '1') {
    const fwd = req.headers['x-forwarded-for'];
    if (fwd) return String(fwd).split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}
function rateLimited(key, limit, windowMs = 60_000) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(key, list);
  return list.length > limit;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, list] of hits) if (!list.some((t) => now - t < 15 * 60_000)) hits.delete(k);
  for (const [t, exp] of sessions) if (exp < now) sessions.delete(t);
}, 60_000).unref();

function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(status, {
    'content-type': type,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    ...extra,
  });
  res.end(body);
}
const json = (res, status, obj, extra) => send(res, status, JSON.stringify(obj), 'application/json; charset=utf-8', extra);
const httpError = (status, message) => Object.assign(new Error(message), { status, expose: true });

async function readJson(req, max = 40_000) {
  if (!/application\/json/i.test(req.headers['content-type'] || '')) throw httpError(415, 'Expected JSON');
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > max) throw httpError(413, 'Request too large');
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw httpError(400, 'Invalid request');
  }
}
const clip = (v, n) => String(v ?? '').trim().slice(0, n);
const domainOf = (u = '') => u.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/[/?#].*$/, '');

/** The site's public address: SITE_URL if set, otherwise worked out from the request. */
function origin(req) {
  if (BUSINESS.siteUrl) return BUSINESS.siteUrl;
  if (!req?.headers.host) return `http://localhost:${PORT}`;
  const https = req.socket.encrypted || (process.env.TRUST_PROXY === '1' && req.headers['x-forwarded-proto'] === 'https');
  return `${https ? 'https' : 'http'}://${req.headers.host}`;
}
const newToken = () => crypto.randomBytes(18).toString('base64url');

// ---------------------------------------------------------------- lead storage (JSON file)
let leads = null;
let writeChain = Promise.resolve();
async function getLeads() {
  if (!leads) {
    try {
      leads = JSON.parse(await readFile(LEADS_FILE, 'utf8'));
    } catch {
      leads = [];
    }
    for (const l of leads) {
      // Work that was in progress when the server stopped won't finish: mark it for a re-run
      if (l.audit && ['queued', 'running'].includes(l.audit.status)) {
        l.audit = { status: 'error', error: 'Interrupted by a server restart. Click "Re-run audit".' };
      }
      if (l.draft && ['queued', 'running'].includes(l.draft.status)) {
        l.draft = { status: 'error', error: 'Interrupted by a server restart. Click "Write a new draft".' };
      }
      l.reviewToken ||= newToken();
    }
  }
  return leads;
}
function saveLeads() {
  writeChain = writeChain.then(async () => {
    await mkdir(DATA, { recursive: true });
    const tmp = LEADS_FILE + '.tmp';
    await writeFile(tmp, JSON.stringify(leads, null, 1));
    await rename(tmp, LEADS_FILE);
  }).catch((e) => console.error('[save leads]', e));
  return writeChain;
}
// ---------------------------------------------------------------- client reviews (JSON file)
let reviews = null;
let reviewChain = Promise.resolve();
async function getReviews() {
  if (!reviews) {
    try { reviews = JSON.parse(await readFile(REVIEWS_FILE, 'utf8')); } catch { reviews = []; }
  }
  return reviews;
}
function saveReviews() {
  reviewChain = reviewChain.then(async () => {
    await mkdir(DATA, { recursive: true });
    await writeFile(REVIEWS_FILE + '.tmp', JSON.stringify(reviews, null, 1));
    await rename(REVIEWS_FILE + '.tmp', REVIEWS_FILE);
  }).catch((e) => console.error('[save reviews]', e));
  return reviewChain;
}
const publicReview = (r) => ({ name: r.name, business: r.business, text: r.text, rating: r.rating, source: r.source, link: r.link, discounted: r.discounted });
/** Check and tidy a review from the dashboard form. Returns an error message, or the cleaned fields. */
function cleanReview(b, existing = {}) {
  const out = {};
  const str = (k, max) => { if (b[k] !== undefined) out[k] = String(b[k] ?? '').trim().slice(0, max); };
  str('name', 80); str('business', 100); str('text', 1500); str('source', 40); str('link', 300);
  if (b.rating !== undefined) {
    const n = Number(b.rating);
    out.rating = Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
  }
  for (const k of ['discounted', 'permission', 'published']) if (b[k] !== undefined) out[k] = !!b[k];
  const merged = { ...existing, ...out };
  if (!merged.name) return 'Add the name of the person who wrote it.';
  if (!merged.text) return 'Paste in what they wrote.';
  if (merged.link && !/^https?:\/\/\S+$/i.test(merged.link)) return 'The link should start with https://';
  if (merged.published && !merged.permission) return 'Only show a review once they have said you can.';
  return out;
}

const auditPath = (id) => path.join(AUDITS, id.replace(/[^a-z0-9-]/gi, '') + '.json');
const readAudit = (lead) => readFile(auditPath(lead.id), 'utf8').then(JSON.parse).catch(() => null);

// ---------------------------------------------------------------- the automatic work
async function runAudit(lead) {
  lead.audit = { status: 'running', at: new Date().toISOString() };
  await saveLeads();
  try {
    const report = await analyzeSite(lead.website);
    await mkdir(AUDITS, { recursive: true });
    await writeFile(auditPath(lead.id), JSON.stringify(report));
    lead.audit = {
      status: 'done', at: report.analyzedAt, score: report.overall, grade: report.grade,
      issues: report.checks.filter((c) => c.status !== 'pass').length, platform: report.stats.platform,
    };
  } catch (e) {
    lead.audit = { status: 'error', at: new Date().toISOString(), error: e.expose ? e.message : 'The audit failed unexpectedly.' };
    if (!e.expose) console.error('[audit]', e);
  }
  await saveLeads();
  return lead;
}

async function runDraft(lead) {
  lead.draft = { status: 'running', at: new Date().toISOString(), by: aiReady() ? 'claude' : 'template' };
  await saveLeads();
  const report = lead.audit?.status === 'done' ? await readAudit(lead) : null;
  lead.draft = await makeDraft(lead, report, lead.audit?.status === 'error' ? lead.audit.error : null);
  await saveLeads();
  return lead;
}

/** Audit the site, write the reply, then tell you it's ready. Runs in the background. */
async function processLead(lead) {
  try {
    if (lead.website) await runAudit(lead);
    await runDraft(lead);
  } catch (e) {
    console.error('[process lead]', e);
  }
  notifyOwner(lead);
}

// ---------------------------------------------------------------- email + notifications
async function sendEmail({ to, subject, text, replyTo }) {
  if (!emailReady()) return { ok: false, error: 'Email sending is not set up yet (RESEND_API_KEY and MAIL_FROM).' };
  try {
    const r = await fetch(process.env.RESEND_API_URL || 'https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: MAIL_FROM, to: [to], subject, text, ...(replyTo ? { reply_to: replyTo } : {}) }),
    });
    if (r.ok) return { ok: true };
    const detail = await r.text().catch(() => '');
    console.error('[email] Resend responded', r.status, detail.slice(0, 300));
    return { ok: false, error: `The email service refused it (${r.status}). ${detail.slice(0, 160)}` };
  } catch (e) {
    console.error('[email]', e.message);
    return { ok: false, error: "Couldn't reach the email service." };
  }
}

function notifyOwner(lead) {
  const kind = lead.source === 'quote' ? 'quote' : 'website review';
  const adminLink = `${origin()}/admin/#${lead.id}`;
  const lines = [
    `New ${kind} request from ${lead.name}.${lead.draft?.status === 'done' ? ' Your reply is drafted and ready to review.' : ''}`,
    '',
    `Email: ${lead.email}`, lead.phone && `Phone: ${lead.phone}`, lead.business && `Business: ${lead.business}`,
    `Website: ${lead.website || '(none yet)'}`, lead.audit?.score != null && `Audit score: ${lead.audit.score}/100`,
    lead.need && `Looking for: ${lead.need}`, lead.budget && `Package: ${lead.budget}`,
    lead.timeline && `Timeline: ${lead.timeline}`, lead.message && `Message: ${lead.message}`,
    '', `Review and send: ${adminLink}`,
    lead.draft?.subject && `\n--- Draft reply ---\nSubject: ${lead.draft.subject}\n\n${lead.draft.body.split(REVIEW_LINK).join('[link to their review page]')}`,
  ].filter((l) => l || l === '');
  const text = lines.join('\n');
  if (process.env.LEAD_WEBHOOK_URL) {
    const { reviewToken, ...safe } = lead;
    fetch(process.env.LEAD_WEBHOOK_URL, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, adminLink, ...safe }),
    }).catch((e) => console.error('[lead webhook]', e.message));
  }
  if (NOTIFY_TO) {
    sendEmail({ to: NOTIFY_TO, replyTo: lead.email, subject: `Ready to review: ${lead.business || domainOf(lead.website) || lead.name}`, text });
  }
}

function confirmToVisitor(lead) {
  if (!emailReady()) return;
  const first = lead.name.split(/\s+/)[0];
  const what = lead.website ? `your website (${domainOf(lead.website)})` : 'your new website';
  const promise = lead.source === 'quote'
    ? `I'll look over ${what} and get back to you ${BUSINESS.replyPromise} with a few ideas and a written price.`
    : `I'll personally go through ${what} and email you a few specific ideas ${BUSINESS.replyPromise}, along with a rough look at what a fresh homepage could be.`;
  sendEmail({
    to: lead.email,
    replyTo: process.env.BUSINESS_EMAIL || undefined,
    subject: `Thanks, ${first}. I got your note`,
    text: `Hi ${first},\n\nThanks for reaching out. ${promise}\n\nIf anything else comes to mind in the meantime, just reply to this email. It comes straight to me.\n\nTalk soon,\n${BUSINESS.owner ? BUSINESS.owner + '\n' : ''}${BUSINESS.name}${BUSINESS.phone ? '\n' + BUSINESS.phone : ''}${BUSINESS.address ? '\n' + BUSINESS.address : ''}`,
  });
}

// ---------------------------------------------------------------- admin sessions
const sessions = new Map(); // token -> expiry
const SESSION_MS = 7 * 24 * 3600 * 1000;
function getCookie(req, name) {
  const m = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.cookie || '');
  return m ? m[1] : null;
}
function isAdmin(req) {
  const t = getCookie(req, 'bf_admin');
  const exp = t && sessions.get(t);
  return !!exp && exp > Date.now();
}
function passwordMatches(input) {
  const a = crypto.createHash('sha256').update(String(input || '')).digest();
  const b = crypto.createHash('sha256').update(ADMIN_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}
function cookieFlags(req) {
  const https = req.socket.encrypted || (process.env.TRUST_PROXY === '1' && req.headers['x-forwarded-proto'] === 'https');
  return `HttpOnly; SameSite=Strict; Path=/${https ? '; Secure' : ''}`;
}

// ---------------------------------------------------------------- public routes
async function handleLead(req, res) {
  if (rateLimited('lead:' + clientIp(req), 5)) return json(res, 429, { error: 'Too many requests. Please try again in a minute.' });
  const b = await readJson(req);
  if (b.company_website) return json(res, 200, { ok: true }); // honeypot: bots fill it, people never see it
  let website = clip(b.website, 300);
  if (website && !/^https?:\/\//i.test(website)) website = website.replace(/^\/+/, '');
  const lead = {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    name: clip(b.name, 120),
    email: clip(b.email, 200),
    phone: clip(b.phone, 40),
    business: clip(b.business, 120),
    website,
    need: clip(b.need, 60),
    budget: clip(b.budget, 80),
    timeline: clip(b.timeline, 60),
    message: clip(b.message, 4000),
    source: clip(b.source, 30),
    status: 'new',
    notes: '',
    quote: null,
    monthly: null,
    reviewToken: newToken(),
    shared: false,
    audit: website ? { status: 'queued' } : null,
    draft: { status: 'queued' },
  };
  if (!lead.name) return json(res, 400, { error: 'Please include your name.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) return json(res, 400, { error: 'Please include a valid email address.' });
  (await getLeads()).unshift(lead);
  await saveLeads();
  console.log(`[lead] ${lead.name} <${lead.email}> ${lead.website}`);
  json(res, 200, { ok: true });
  confirmToVisitor(lead);
  processLead(lead);
}

/** A customer's personal review page. Only works once you've sent it (or for you, logged in). */
async function handleReview(req, res, token) {
  const lead = (await getLeads()).find((l) => l.reviewToken && l.reviewToken === token);
  const admin = isAdmin(req);
  if (!lead || (!lead.shared && !admin)) return json(res, 404, { error: 'This review link is not active.' });
  const report = lead.audit?.status === 'done' ? await readAudit(lead) : null;
  const d = lead.draft?.status === 'done' ? lead.draft : null;
  const pkg = BUILDS.find((x) => x.id === d?.package);
  json(res, 200, {
    preview: !lead.shared,
    name: lead.name.split(/\s+/)[0],
    business: lead.business || report?.brand?.name || domainOf(lead.website),
    website: lead.website,
    at: lead.draft?.at || lead.at,
    summary: d?.summary || '',
    ideas: d?.ideas || [],
    recommended: pkg ? { id: pkg.id, monthly: pkg.monthly, setup: pkg.setup, includes: pkg.includes } : null,
    studio: { name: BUSINESS.name, owner: BUSINESS.owner, email: process.env.BUSINESS_EMAIL || '', phone: BUSINESS.phone },
    report,
  }, { 'x-robots-tag': 'noindex', 'cache-control': 'no-store' });
}

// ---------------------------------------------------------------- admin routes
async function handleAdmin(req, res, pathname) {
  if (pathname === '/api/admin/login' && req.method === 'POST') {
    if (rateLimited('login:' + clientIp(req), 6, 15 * 60_000)) {
      return json(res, 429, { error: 'Too many attempts. Try again in 15 minutes.' });
    }
    const { password } = await readJson(req);
    if (!passwordMatches(password)) return json(res, 401, { error: 'Wrong password.' });
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, Date.now() + SESSION_MS);
    return json(res, 200, { ok: true }, { 'set-cookie': `bf_admin=${token}; Max-Age=${SESSION_MS / 1000}; ${cookieFlags(req)}` });
  }
  if (pathname === '/api/admin/logout' && req.method === 'POST') {
    sessions.delete(getCookie(req, 'bf_admin'));
    return json(res, 200, { ok: true }, { 'set-cookie': `bf_admin=; Max-Age=0; ${cookieFlags(req)}` });
  }
  if (!isAdmin(req)) return json(res, 401, { error: 'Please log in.' });

  if (pathname === '/api/admin/me') return json(res, 200, { ok: true });

  if (pathname === '/api/admin/config') {
    return json(res, 200, {
      aiReady: aiReady(), emailReady: emailReady(), notifyTo: NOTIFY_TO, siteUrl: origin(req),
      business: BUSINESS, builds: BUILDS, carePlans: CARE_PLANS, monthlyTerms: MONTHLY_TERMS, careTerms: CARE_TERMS,
    });
  }

  if (pathname === '/api/admin/leads' && req.method === 'GET') return json(res, 200, await getLeads());

  // Client reviews you add yourself (shown on the homepage once published)
  if (pathname === '/api/admin/reviews') {
    const list = await getReviews();
    if (req.method === 'GET') return json(res, 200, list);
    if (req.method === 'POST') {
      const fields = cleanReview(await readJson(req));
      if (typeof fields === 'string') return json(res, 400, { error: fields });
      const review = { id: crypto.randomUUID(), at: new Date().toISOString(), business: '', source: '', link: '', rating: null,
        discounted: false, permission: false, ...fields };
      review.published = !!(fields.published ?? review.permission);
      list.unshift(review);
      await saveReviews();
      return json(res, 200, review);
    }
  }
  const rm = /^\/api\/admin\/reviews\/([\w-]+)$/.exec(pathname);
  if (rm) {
    const list = await getReviews();
    const review = list.find((r) => r.id === rm[1]);
    if (!review) return json(res, 404, { error: 'Review not found' });
    if (req.method === 'PATCH') {
      const fields = cleanReview(await readJson(req), review);
      if (typeof fields === 'string') return json(res, 400, { error: fields });
      Object.assign(review, fields);
      await saveReviews();
      return json(res, 200, review);
    }
    if (req.method === 'DELETE') {
      list.splice(list.indexOf(review), 1);
      await saveReviews();
      return json(res, 200, { ok: true });
    }
  }

  // Ad-hoc audit of any URL (e.g. a prospect you found yourself)
  if (pathname === '/api/admin/analyze' && req.method === 'POST') {
    const { url } = await readJson(req);
    return json(res, 200, await analyzeSite(url));
  }

  const m = /^\/api\/admin\/leads\/([a-z0-9-]+)(?:\/(audit|draft|send))?$/i.exec(pathname);
  if (!m) return json(res, 404, { error: 'Not found' });
  const all = await getLeads();
  const lead = all.find((l) => l.id === m[1]);
  if (!lead) return json(res, 404, { error: 'Request not found.' });
  const action = m[2];

  if (action === 'audit' && req.method === 'GET') {
    try {
      return send(res, 200, await readFile(auditPath(lead.id)));
    } catch {
      return json(res, 404, { error: 'No audit yet.' });
    }
  }
  if (action === 'audit' && req.method === 'POST') {
    if (!lead.website) return json(res, 400, { error: 'This request has no website to audit.' });
    if (lead.audit?.status === 'running') return json(res, 409, { error: 'Audit already running.' });
    await runAudit(lead);
    return json(res, 200, lead);
  }
  if (action === 'draft' && req.method === 'POST') {
    if (lead.draft?.status === 'running') return json(res, 409, { error: 'A draft is already being written.' });
    runDraft(lead);
    return json(res, 202, lead);
  }
  if (action === 'send' && req.method === 'POST') {
    const b = await readJson(req);
    const subject = clip(b.subject, 300);
    const body = String(b.body ?? '').trim().slice(0, 20_000);
    if (!subject || !body) return json(res, 400, { error: 'Add a subject and a message first.' });
    if (body.includes(REVIEW_LINK)) return json(res, 400, { error: 'The review link placeholder is still in the message.' });
    const wasShared = lead.shared;
    if (body.includes(`/r/${lead.reviewToken}`)) lead.shared = true; // the link has to work when they click it
    const r = await sendEmail({ to: lead.email, subject, text: body, replyTo: process.env.BUSINESS_EMAIL || undefined });
    if (!r.ok) {
      lead.shared = wasShared;
      return json(res, 502, { error: r.error });
    }
    lead.sent = { at: new Date().toISOString(), subject, body };
    if (['new', 'reviewing'].includes(lead.status)) lead.status = 'replied';
    await saveLeads();
    return json(res, 200, lead);
  }
  if (!action && req.method === 'PATCH') {
    const b = await readJson(req);
    if (['new', 'reviewing', 'replied', 'won', 'lost'].includes(b.status)) lead.status = b.status;
    if (typeof b.notes === 'string') lead.notes = b.notes.slice(0, 10_000);
    if (typeof b.shared === 'boolean') lead.shared = b.shared;
    for (const key of ['quote', 'monthly']) {
      if (b[key] === null || b[key] === '') lead[key] = null;
      else if (b[key] !== undefined) {
        const q = Math.round(Number(b[key]));
        if (!Number.isFinite(q) || q < 0 || q > 10_000_000) return json(res, 400, { error: 'Enter the price as a number.' });
        lead[key] = q;
      }
    }
    if (b.draft && lead.draft?.status === 'done') {
      if (typeof b.draft.subject === 'string') lead.draft.subject = b.draft.subject.slice(0, 300);
      if (typeof b.draft.body === 'string') lead.draft.body = b.draft.body.slice(0, 20_000);
      lead.draft.edited = true;
    }
    await saveLeads();
    return json(res, 200, lead);
  }
  if (!action && req.method === 'DELETE') {
    all.splice(all.indexOf(lead), 1);
    await saveLeads();
    return json(res, 200, { ok: true });
  }
  json(res, 404, { error: 'Not found' });
}

// ---------------------------------------------------------------- pages
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Fill your details into the public pages, so you set them once (in env vars) instead of in the HTML. */
function fillPage(html, req) {
  const phone = BUSINESS.phone;
  return html
    .replace(/<!--if:phone-->([\s\S]*?)<!--\/if:phone-->/g, phone ? '$1' : '')
    .replace(/<!--if:address-->([\s\S]*?)<!--\/if:address-->/g, BUSINESS.address ? '$1' : '')
    .replaceAll('{{BUSINESS_ADDRESS}}', esc(BUSINESS.address))
    .replaceAll('{{BUSINESS_EMAIL}}', esc(BUSINESS.email))
    .replaceAll('{{BUSINESS_PHONE}}', esc(phone))
    .replaceAll('{{PHONE_HREF}}', esc('tel:' + phone.replace(/[^\d+]/g, '')))
    .replaceAll('{{SITE_URL}}', esc(origin(req)));
}

async function serveFile(req, res, rel, status = 200, extra = {}) {
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden', 'text/plain');
  const ext = path.extname(file).toLowerCase();
  let body = await readFile(file);
  if (ext === '.html' && !rel.startsWith('/admin/')) body = fillPage(body.toString('utf8'), req);
  const headers = { 'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=300', ...extra };
  if (ext === '.html' && !headers['x-frame-options']) headers['x-frame-options'] = 'SAMEORIGIN';
  send(res, status, req.method === 'HEAD' ? '' : body, MIME[ext] || 'application/octet-stream', headers);
}

async function serveStatic(req, res, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return send(res, 400, 'Bad request', 'text/plain');
  }
  if (rel === '/admin') return send(res, 301, '', 'text/plain', { location: '/admin/' });
  if (rel.endsWith('/')) rel += 'index.html';
  else if (!path.extname(rel)) rel += '.html'; // /privacy -> privacy.html
  const extra = rel.startsWith('/admin/') ? { 'x-robots-tag': 'noindex', 'x-frame-options': 'DENY' } : {};
  try {
    await serveFile(req, res, rel, 200, extra);
  } catch {
    await serveFile(req, res, '/404.html', 404).catch(() => send(res, 404, 'Not found', 'text/plain'));
  }
}

function robots(req) {
  return `User-agent: *\nDisallow: /admin/\nDisallow: /api/\nDisallow: /r/\n\nSitemap: ${origin(req)}/sitemap.xml\n`;
}
function sitemap(req) {
  const o = origin(req);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${o}/</loc></url>\n  <url><loc>${o}/privacy</loc></url>\n  <url><loc>${o}/terms</loc></url>\n</urlset>\n`;
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  try {
    if ((pathname === '/api/lead' || pathname === '/api/contact') && req.method === 'POST') return await handleLead(req, res);
    if (pathname.startsWith('/api/admin/')) return await handleAdmin(req, res, pathname);
    const rv = /^\/api\/review\/([A-Za-z0-9_-]{10,64})$/.exec(pathname);
    if (rv && req.method === 'GET') return await handleReview(req, res, rv[1]);
    if (pathname === '/api/reviews' && req.method === 'GET') return json(res, 200, (await getReviews()).filter((r) => r.published && r.permission).map(publicReview), { 'cache-control': 'no-cache' });
    if (pathname === '/healthz') return json(res, 200, { ok: true });
    if (pathname.startsWith('/api/')) return json(res, 404, { error: 'Not found' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Method not allowed' });
    if (pathname === '/robots.txt') return send(res, 200, robots(req), MIME['.txt']);
    if (pathname === '/sitemap.xml') return send(res, 200, sitemap(req), MIME['.xml']);
    if (/^\/r\/[A-Za-z0-9_-]{10,64}$/.test(pathname)) {
      return await serveFile(req, res, '/review.html', 200, { 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' });
    }
    return await serveStatic(req, res, pathname);
  } catch (e) {
    if (!e.expose) console.error(e);
    if (!res.headersSent) json(res, e.status || 500, { error: e.expose ? e.message : 'Something went wrong on our end. Please try again.' });
  }
});

server.listen(PORT, () => {
  console.log(`${BUSINESS.name} running at http://localhost:${PORT}  (admin: /admin/)`);
  console.log(`  Replies written by: ${aiReady() ? 'Claude' : 'template (set ANTHROPIC_API_KEY to have Claude write them)'}`);
  console.log(`  Email sending: ${emailReady() ? 'on' : 'off (set RESEND_API_KEY and MAIL_FROM)'}`);
});
