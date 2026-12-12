// Brightframe Studio website + free audit API. Zero dependencies.
//   npm start            -> http://localhost:3000
// Env: PORT, LEAD_WEBHOOK_URL (optional: Zapier/Make/Slack webhook for new leads),
//      TRUST_PROXY=1 (behind a host like Render/Railway/Fly so rate limits use the real IP)

import http from 'node:http';
import { readFile, appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeSite } from './lib/analyze.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');
const PORT = Number(process.env.PORT) || 3000;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

// --- small helpers
const cache = new Map(); // normalized url -> { at, data }
const CACHE_MS = 10 * 60 * 1000;
const hits = new Map(); // ip -> timestamps

function clientIp(req) {
  if (process.env.TRUST_PROXY === '1') {
    const fwd = req.headers['x-forwarded-for'];
    if (fwd) return String(fwd).split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function rateLimited(ip, limit, windowMs = 60_000) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(ip, list);
  return list.length > limit;
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, list] of hits) if (!list.some((t) => now - t < 60_000)) hits.delete(ip);
  for (const [k, v] of cache) if (now - v.at > CACHE_MS) cache.delete(k);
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
const json = (res, status, obj) => send(res, status, JSON.stringify(obj));

async function readJson(req, max = 20_000) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > max) throw Object.assign(new Error('Request too large'), { status: 413, expose: true });
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw Object.assign(new Error('Invalid request'), { status: 400, expose: true });
  }
}

const clip = (v, n) => String(v ?? '').trim().slice(0, n);

// --- routes
async function handleAnalyze(req, res) {
  if (rateLimited('a:' + clientIp(req), 8)) {
    return json(res, 429, { error: "You're running audits quickly. Please wait a minute and try again." });
  }
  const { url } = await readJson(req);
  const key = String(url || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return json(res, 200, hit.data);
  const data = await analyzeSite(url);
  cache.set(key, { at: Date.now(), data });
  json(res, 200, data);
}

async function handleContact(req, res) {
  if (rateLimited('c:' + clientIp(req), 5)) return json(res, 429, { error: 'Too many messages. Please try again shortly.' });
  const b = await readJson(req);
  if (b.company_website) return json(res, 200, { ok: true }); // honeypot field: bots fill it, humans never see it
  const lead = {
    at: new Date().toISOString(),
    name: clip(b.name, 120),
    email: clip(b.email, 200),
    phone: clip(b.phone, 40),
    website: clip(b.website, 300),
    budget: clip(b.budget, 60),
    message: clip(b.message, 4000),
    auditScore: b.auditScore == null ? null : Number(b.auditScore) || null,
  };
  if (!lead.name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) {
    return json(res, 400, { error: 'Please include your name and a valid email address.' });
  }
  await mkdir(DATA, { recursive: true });
  await appendFile(path.join(DATA, 'leads.jsonl'), JSON.stringify(lead) + '\n');
  console.log(`[lead] ${lead.name} <${lead.email}> ${lead.website || ''}`);
  if (process.env.LEAD_WEBHOOK_URL) {
    fetch(process.env.LEAD_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: `New lead: ${lead.name} (${lead.email}) ${lead.website}`, ...lead }),
    }).catch((e) => console.error('[lead webhook]', e.message));
  }
  json(res, 200, { ok: true });
}

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    const body = await readFile(file);
    const ext = path.extname(file).toLowerCase();
    send(res, 200, req.method === 'HEAD' ? '' : body, MIME[ext] || 'application/octet-stream', {
      'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
  } catch {
    const notFound = await readFile(path.join(PUBLIC, 'index.html')).catch(() => 'Not found');
    send(res, 404, notFound, 'text/html; charset=utf-8');
  }
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  try {
    if (pathname === '/api/analyze' && req.method === 'POST') return await handleAnalyze(req, res);
    if (pathname === '/api/contact' && req.method === 'POST') return await handleContact(req, res);
    if (pathname === '/healthz') return json(res, 200, { ok: true });
    if (pathname.startsWith('/api/')) return json(res, 404, { error: 'Not found' });
    if (req.method === 'GET' || req.method === 'HEAD') return await serveStatic(req, res, pathname);
    json(res, 405, { error: 'Method not allowed' });
  } catch (e) {
    if (!e.expose) console.error(e);
    if (!res.headersSent) json(res, e.status || 500, { error: e.expose ? e.message : 'Something went wrong on our end. Please try again.' });
  }
});

server.listen(PORT, () => console.log(`Brightframe Studio running at http://localhost:${PORT}`));
