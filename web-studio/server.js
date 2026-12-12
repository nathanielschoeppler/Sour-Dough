// Thornapple Web Co. website + private admin with website audits. Zero dependencies.
//   npm start            -> http://localhost:3000        (public site)
//                           http://localhost:3000/admin/ (your private dashboard)
//
// Env:
//   ADMIN_PASSWORD     password for /admin (if unset, a random one is printed at startup)
//   LEAD_WEBHOOK_URL   optional Zapier/Make/Slack webhook, called for every new request
//   RESEND_API_KEY + NOTIFY_EMAIL (+ NOTIFY_FROM)  optional: email you each new request via resend.com
//   TRUST_PROXY=1      when hosted behind Render/Railway/Fly, so rate limits use the visitor's real IP
//   PORT               default 3000

import http from 'node:http';
import crypto from 'node:crypto';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeSite } from './lib/analyze.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');
const AUDITS = path.join(DATA, 'audits');
const LEADS_FILE = path.join(DATA, 'leads.json');
const PORT = Number(process.env.PORT) || 3000;

let ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
if (!ADMIN_PASSWORD) {
  ADMIN_PASSWORD = crypto.randomBytes(6).toString('base64url');
  console.log(`\n  No ADMIN_PASSWORD set. Temporary admin password for this run: ${ADMIN_PASSWORD}\n`);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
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
    ...extra,
  });
  res.end(body);
}
const json = (res, status, obj, extra) => send(res, status, JSON.stringify(obj), 'application/json; charset=utf-8', extra);
const httpError = (status, message) => Object.assign(new Error(message), { status, expose: true });

async function readJson(req, max = 20_000) {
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
    // Audits that were in progress when the server stopped won't finish: mark them for a re-run
    for (const l of leads) {
      if (l.audit && ['queued', 'running'].includes(l.audit.status)) {
        l.audit = { status: 'error', error: 'Interrupted by a server restart. Click "Re-run audit".' };
      }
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
const auditPath = (id) => path.join(AUDITS, id.replace(/[^a-z0-9-]/gi, '') + '.json');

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

async function notify(lead) {
  const lines = [
    `New ${lead.source === 'quote' ? 'quote' : 'website review'} request from ${lead.name}`,
    `Email: ${lead.email}`, lead.phone && `Phone: ${lead.phone}`, lead.business && `Business: ${lead.business}`,
    `Website: ${lead.website || '(none yet)'}`, lead.need && `Looking for: ${lead.need}`,
    lead.budget && `Package: ${lead.budget}`, lead.timeline && `Timeline: ${lead.timeline}`, lead.message && `Message: ${lead.message}`,
  ].filter(Boolean);
  if (process.env.LEAD_WEBHOOK_URL) {
    fetch(process.env.LEAD_WEBHOOK_URL, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: lines.join('\n'), ...lead }),
    }).catch((e) => console.error('[lead webhook]', e.message));
  }
  if (process.env.RESEND_API_KEY && process.env.NOTIFY_EMAIL) {
    fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: process.env.NOTIFY_FROM || 'Website Requests <onboarding@resend.dev>',
        to: [process.env.NOTIFY_EMAIL],
        reply_to: lead.email,
        subject: `New ${lead.source === 'quote' ? 'quote' : 'review'} request: ${lead.website || lead.name}`,
        text: lines.join('\n') + '\n\nOpen your dashboard to see the audit: /admin/',
      }),
    }).then((r) => { if (!r.ok) console.error('[email] Resend responded', r.status); })
      .catch((e) => console.error('[email]', e.message));
  }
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

// ---------------------------------------------------------------- routes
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
    budget: clip(b.budget, 60),
    timeline: clip(b.timeline, 60),
    message: clip(b.message, 4000),
    source: clip(b.source, 30),
    status: 'new',
    notes: '',
    quote: null,
    audit: website ? { status: 'queued' } : null,
  };
  if (!lead.name) return json(res, 400, { error: 'Please include your name.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) return json(res, 400, { error: 'Please include a valid email address.' });
  (await getLeads()).unshift(lead);
  await saveLeads();
  console.log(`[lead] ${lead.name} <${lead.email}> ${lead.website}`);
  json(res, 200, { ok: true });
  notify(lead);
  if (website) runAudit(lead); // in the background, so it's ready when you open the dashboard
}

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

  if (pathname === '/api/admin/leads' && req.method === 'GET') return json(res, 200, await getLeads());

  // Ad-hoc audit of any URL (e.g. a prospect you found yourself)
  if (pathname === '/api/admin/analyze' && req.method === 'POST') {
    const { url } = await readJson(req);
    return json(res, 200, await analyzeSite(url));
  }

  const m = /^\/api\/admin\/leads\/([a-z0-9-]+)(\/audit)?$/i.exec(pathname);
  if (m) {
    const all = await getLeads();
    const lead = all.find((l) => l.id === m[1]);
    if (!lead) return json(res, 404, { error: 'Request not found.' });

    if (m[2] && req.method === 'GET') {
      try {
        return send(res, 200, await readFile(auditPath(lead.id)));
      } catch {
        return json(res, 404, { error: 'No audit yet.' });
      }
    }
    if (m[2] && req.method === 'POST') {
      if (!lead.website) return json(res, 400, { error: 'This request has no website to audit.' });
      if (lead.audit?.status === 'running') return json(res, 409, { error: 'Audit already running.' });
      await runAudit(lead);
      return json(res, 200, lead);
    }
    if (!m[2] && req.method === 'PATCH') {
      const b = await readJson(req);
      if (['new', 'reviewing', 'replied', 'won', 'lost'].includes(b.status)) lead.status = b.status;
      if (typeof b.notes === 'string') lead.notes = b.notes.slice(0, 10_000);
      if (b.quote === null || b.quote === '') lead.quote = null;
      else if (b.quote !== undefined) {
        const q = Math.round(Number(b.quote));
        if (!Number.isFinite(q) || q < 0 || q > 10_000_000) return json(res, 400, { error: 'Enter the price as a number.' });
        lead.quote = q;
      }
      await saveLeads();
      return json(res, 200, lead);
    }
    if (!m[2] && req.method === 'DELETE') {
      all.splice(all.indexOf(lead), 1);
      await saveLeads();
      return json(res, 200, { ok: true });
    }
  }
  json(res, 404, { error: 'Not found' });
}

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/admin') return send(res, 301, '', 'text/plain', { location: '/admin/' });
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    const body = await readFile(file);
    const ext = path.extname(file).toLowerCase();
    const extra = { 'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=300' };
    if (rel.startsWith('/admin/')) Object.assign(extra, { 'x-robots-tag': 'noindex', 'x-frame-options': 'DENY' });
    send(res, 200, req.method === 'HEAD' ? '' : body, MIME[ext] || 'application/octet-stream', extra);
  } catch {
    const notFound = await readFile(path.join(PUBLIC, 'index.html')).catch(() => 'Not found');
    send(res, 404, notFound, 'text/html; charset=utf-8');
  }
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  try {
    if ((pathname === '/api/lead' || pathname === '/api/contact') && req.method === 'POST') return await handleLead(req, res);
    if (pathname.startsWith('/api/admin/')) return await handleAdmin(req, res, pathname);
    if (pathname === '/healthz') return json(res, 200, { ok: true });
    if (pathname.startsWith('/api/')) return json(res, 404, { error: 'Not found' });
    if (req.method === 'GET' || req.method === 'HEAD') return await serveStatic(req, res, pathname);
    json(res, 405, { error: 'Method not allowed' });
  } catch (e) {
    if (!e.expose) console.error(e);
    if (!res.headersSent) json(res, e.status || 500, { error: e.expose ? e.message : 'Something went wrong on our end. Please try again.' });
  }
});

server.listen(PORT, () => console.log(`Thornapple Web Co. running at http://localhost:${PORT}  (admin: /admin/)`));
