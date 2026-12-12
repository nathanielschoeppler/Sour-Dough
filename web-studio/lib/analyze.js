// Website audit engine: fetches a public web page, checks it against ~35
// best practices across six categories, and pulls out brand details
// (name, colors, logo, services, contact info) for the redesign concept.
// No dependencies: Node 18+ built-in fetch and a light regex HTML parser.

import dns from 'node:dns/promises';
import net from 'node:net';

export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
    this.expose = true;
  }
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 SiteAudit/1.0';

export const CATEGORIES = {
  performance: 'Speed & Performance',
  seo: 'Search Visibility (SEO)',
  mobile: 'Mobile & Accessibility',
  trust: 'Trust & Security',
  leads: 'Leads & Conversion',
  design: 'Design & Modernity',
};

// ---------------------------------------------------------------- URL safety

export function normalizeUrl(input) {
  let s = String(input || '').trim();
  if (!s) throw new UserError('Please enter a website address.');
  if (s.length > 2000) throw new UserError('That address is too long.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new UserError("That doesn't look like a valid web address.");
  }
  if (!['http:', 'https:'].includes(u.protocol)) throw new UserError('Only http and https addresses can be checked.');
  if (u.username || u.password) throw new UserError('Addresses with a username or password are not supported.');
  if (!u.hostname.includes('.') && !process.env.ALLOW_PRIVATE_HOSTS) {
    throw new UserError("That doesn't look like a full web address (try something like example.com).");
  }
  u.hash = '';
  return u;
}

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  const l = ip.toLowerCase();
  if (l === '::' || l === '::1') return true;
  if (l.startsWith('::ffff:')) return isPrivateIp(l.slice(7));
  return /^(fc|fd|fe8|fe9|fea|feb)/.test(l);
}

// Blocks requests to localhost / internal networks so the tool can't be used
// to probe the server's own network.
async function assertPublicHost(hostname) {
  if (process.env.ALLOW_PRIVATE_HOSTS === '1') return;
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || /\.(localhost|local|internal|lan|home)$/.test(host)) {
    throw new UserError('That address points to a private network.');
  }
  let addrs;
  if (net.isIP(host)) addrs = [{ address: host }];
  else {
    try {
      addrs = await dns.lookup(host, { all: true });
    } catch {
      throw new UserError(`We couldn't find a website at ${host}. Check the spelling and try again.`);
    }
  }
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) {
    throw new UserError('That address points to a private network.');
  }
}

// ---------------------------------------------------------------- fetching

async function fetchResource(url, { maxBytes = 3_000_000, timeout = 15000, accept } = {}) {
  let current = new URL(url);
  const redirects = [];
  const start = performance.now();
  for (let hop = 0; hop < 6; hop++) {
    await assertPublicHost(current.hostname);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      let res;
      try {
        res = await fetch(current, {
          redirect: 'manual',
          signal: ctrl.signal,
          headers: {
            'user-agent': UA,
            accept: accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'accept-language': 'en-US,en;q=0.9',
          },
        });
      } catch (e) {
        if (e.name === 'AbortError') throw new UserError('The site took too long to respond (over 15 seconds).', 504);
        throw new UserError(`We couldn't connect to ${current.hostname}. The site may be down or blocking automated visits.`, 502);
      }
      const loc = res.headers.get('location');
      if ([301, 302, 303, 307, 308].includes(res.status) && loc) {
        res.body?.cancel().catch(() => {});
        const next = new URL(loc, current);
        if (!['http:', 'https:'].includes(next.protocol)) throw new UserError('The site redirected to an unsupported address.');
        redirects.push({ from: current.href, to: next.href, status: res.status });
        current = next;
        continue;
      }
      const ttfb = performance.now() - start;
      const chunks = [];
      let bytes = 0;
      let truncated = false;
      if (res.body) {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > maxBytes) {
            truncated = true;
            reader.cancel().catch(() => {});
            break;
          }
          chunks.push(value);
        }
      }
      return {
        url: current,
        status: res.status,
        headers: res.headers,
        body: Buffer.concat(chunks),
        bytes,
        truncated,
        ttfb: Math.round(ttfb),
        total: Math.round(performance.now() - start),
        redirects,
      };
    } catch (e) {
      if (e.name === 'AbortError') throw new UserError('The site took too long to respond (over 15 seconds).', 504);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new UserError('The site redirects too many times.');
}

async function fetchText(url, maxBytes = 500_000, timeout = 6000) {
  try {
    const r = await fetchResource(url, { maxBytes, timeout, accept: '*/*' });
    return { ok: r.status >= 200 && r.status < 300, status: r.status, text: decodeBody(r.body, r.headers.get('content-type')) };
  } catch {
    return { ok: false, status: 0, text: '' };
  }
}

function decodeBody(buf, contentType = '', html = '') {
  let charset = /charset=["']?([\w-]+)/i.exec(contentType || '')?.[1];
  if (!charset) {
    const head = buf.subarray(0, 4096).toString('latin1');
    charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  }
  try {
    return new TextDecoder(charset || 'utf-8').decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

// ---------------------------------------------------------------- HTML parsing

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…', middot: '·',
  bull: '•', raquo: '»', laquo: '«', eacute: 'é', egrave: 'è', aacute: 'á', ntilde: 'ñ', uuml: 'ü', ouml: 'ö',
};

function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try {
        return String.fromCodePoint(code);
      } catch {
        return m;
      }
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

function parseAttrs(s) {
  const attrs = {};
  const re = /([^\s=\/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g;
  let m;
  while ((m = re.exec(s))) attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  return attrs;
}

function tags(html, name) {
  const re = new RegExp(`<${name}\\b([^>]*)>`, 'gi');
  const out = [];
  let m;
  while ((m = re.exec(html))) out.push({ attrs: parseAttrs(m[1]), index: m.index });
  return out;
}

function elements(html, name) {
  const re = new RegExp(`<${name}\\b([^>]*)>([\\s\\S]*?)<\\/${name}\\s*>`, 'gi');
  const out = [];
  let m;
  while ((m = re.exec(html))) {
    out.push({ attrs: parseAttrs(m[1]), inner: m[2], text: textOf(m[2]), index: m.index, end: m.index + m[0].length });
  }
  return out;
}

function textOf(h) {
  return decodeEntities(String(h).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function abs(href, base) {
  if (!href) return null;
  try {
    const u = new URL(href.trim(), base);
    return ['http:', 'https:'].includes(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- colors

function parseColor(c) {
  c = c.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(c);
  if (m) return m[1].split('').map((x) => parseInt(x + x, 16));
  m = /^#([0-9a-f]{6})$/.exec(c);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(c);
  if (m) return [+m[1], +m[2], +m[3]];
  return null;
}

function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

const toHex = (rgb) => '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');

function brandColors(sources, themeColor) {
  const counts = new Map();
  const re = /#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|rgba?\([^)]*\)/gi;
  for (const src of sources) {
    for (const m of src.match(re) || []) {
      const rgb = parseColor(m);
      if (!rgb) continue;
      const hex = toHex(rgb);
      counts.set(hex, (counts.get(hex) || 0) + 1);
    }
  }
  const scored = [];
  for (const [hex, n] of counts) {
    const [h, s, l] = rgbToHsl(parseColor(hex));
    if (s < 0.28 || l < 0.15 || l > 0.85) continue; // skip greys, near-black, near-white
    scored.push({ hex, h, score: n * (0.5 + s) });
  }
  scored.sort((a, b) => b.score - a.score);
  const picks = [];
  const theme = themeColor && parseColor(themeColor);
  if (theme) {
    const [h, s, l] = rgbToHsl(theme);
    if (s >= 0.2 && l > 0.12 && l < 0.88) picks.push({ hex: toHex(theme), h });
  }
  for (const c of scored) {
    if (picks.length >= 2) break;
    if (picks.some((p) => Math.min(Math.abs(p.h - c.h), 360 - Math.abs(p.h - c.h)) < 25)) continue;
    picks.push(c);
  }
  return picks.map((p) => p.hex);
}

// ---------------------------------------------------------------- main

export async function analyzeSite(input) {
  const requested = normalizeUrl(input);
  const typedScheme = /^\s*https?:\/\//i.test(String(input));
  let page;
  try {
    page = await fetchResource(requested);
  } catch (e) {
    // No scheme typed and HTTPS failed: older sites often only work over plain http
    if (typedScheme || requested.protocol !== 'https:' || !(e instanceof UserError) || e.status !== 502) throw e;
    const plain = new URL(requested.href);
    plain.protocol = 'http:';
    page = await fetchResource(plain);
  }
  if (page.status >= 400) {
    throw new UserError(`The site responded with an error (HTTP ${page.status}), so we couldn't check it.`, 502);
  }
  const ctype = page.headers.get('content-type') || '';
  if (ctype && !/html|xml/i.test(ctype)) throw new UserError("That address doesn't lead to a web page.");

  const raw = decodeBody(page.body, ctype);
  const finalUrl = page.url;
  const base = finalUrl.href;
  const noComments = raw.replace(/<!--[\s\S]*?-->/g, '');
  const scriptEls = elements(noComments, 'script');
  const inlineStyles = elements(noComments, 'style').map((s) => s.inner);
  const clean = noComments
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, ' ')
    .replace(/<(noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const headHtml = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(noComments)?.[1] || '';
  const bodyHtml = /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(clean)?.[1] || clean;
  const bodyText = textOf(bodyHtml);
  const words = bodyText.split(' ').filter((w) => /[a-z0-9]/i.test(w)).length;

  // meta & links
  const metas = {};
  for (const { attrs } of tags(noComments, 'meta')) {
    const key = (attrs.name || attrs.property || attrs['http-equiv'] || '').toLowerCase();
    if (key && attrs.content != null && !(key in metas)) metas[key] = attrs.content.trim();
  }
  const linkTags = tags(noComments, 'link').map((t) => ({ ...t.attrs, rel: (t.attrs.rel || '').toLowerCase() }));
  const title = elements(noComments, 'title')[0]?.text || '';
  const htmlAttrs = tags(noComments, 'html')[0]?.attrs || {};
  const h1s = elements(clean, 'h1').map((e) => e.text).filter(Boolean);
  const h2s = elements(clean, 'h2');
  const h3s = elements(clean, 'h3');
  const imgs = tags(clean, 'img').map((t) => t.attrs);
  const anchors = elements(clean, 'a').map((a) => ({ href: a.attrs.href || '', text: a.text, attrs: a.attrs, index: a.index }));
  const buttons = elements(clean, 'button').map((b) => b.text);
  const forms = elements(clean, 'form');
  const inputs = tags(clean, 'input').map((t) => t.attrs);
  const labels = tags(clean, 'label').map((t) => t.attrs.for).filter(Boolean);
  const stylesheets = linkTags.filter((l) => l.rel.split(/\s+/).includes('stylesheet') && l.href).map((l) => abs(l.href, base)).filter(Boolean);
  const scriptSrcs = scriptEls.map((s) => s.attrs.src).filter(Boolean).map((s) => abs(s, base)).filter(Boolean);
  const headScripts = elements(headHtml, 'script').filter(
    (s) => s.attrs.src && !('async' in s.attrs) && !('defer' in s.attrs) && s.attrs.type !== 'module'
  );
  const allScriptText = scriptEls.map((s) => s.inner).join('\n');
  const everything = raw; // for technology fingerprinting

  // Extra requests: robots.txt, sitemap, first-party CSS (for brand colors and fonts)
  const origin = finalUrl.origin;
  const sameSiteCss = stylesheets.filter((h) => new URL(h).hostname.endsWith(finalUrl.hostname.replace(/^www\./, ''))).slice(0, 3);
  const [robots, sitemap, ...cssFiles] = await Promise.all([
    fetchText(new URL('/robots.txt', origin), 200_000),
    fetchText(new URL('/sitemap.xml', origin), 50_000),
    ...sameSiteCss.map((h) => fetchText(h, 800_000)),
  ]);
  const cssText = [...inlineStyles, ...cssFiles.map((c) => (c.ok ? c.text : ''))].join('\n');
  const styleAttrs = (clean.match(/\sstyle\s*=\s*("[^"]*"|'[^']*')/gi) || []);

  // ------------------------------------------------------------ checks
  const checks = [];
  const add = (category, id, title, status, detail, fix, weight = 2) =>
    checks.push({ category, id, title, status, detail, fix: status === 'pass' ? null : fix, weight });
  const kb = (n) => (n / 1024).toFixed(0) + ' KB';
  const secs = (ms) => (ms / 1000).toFixed(2) + ' s';
  const isHttps = finalUrl.protocol === 'https:';
  const lowerHtml = noComments.toLowerCase();

  // Performance
  add('performance', 'ttfb', 'Server response time',
    page.ttfb < 800 ? 'pass' : page.ttfb < 1800 ? 'warn' : 'fail',
    `Your server took ${secs(page.ttfb)} to start sending the page${page.ttfb < 800 ? ', which is quick.' : '. Visitors start leaving after about 1 second.'}`,
    'Move to faster hosting, turn on page caching, or put the site behind a CDN. Aim for under 0.8 seconds.', 3);

  add('performance', 'html-size', 'Page weight',
    page.bytes < 150_000 ? 'pass' : page.bytes < 400_000 ? 'warn' : 'fail',
    `The page's HTML alone is ${kb(page.bytes)}${page.truncated ? '+' : ''}.`,
    'Remove unused page-builder markup and inline code. A lean page loads much faster on phones.', 2);

  const requests = scriptSrcs.length + stylesheets.length;
  add('performance', 'requests', 'Number of scripts & stylesheets',
    requests <= 20 ? 'pass' : requests <= 40 ? 'warn' : 'fail',
    `The page loads ${scriptSrcs.length} script files and ${stylesheets.length} stylesheets.`,
    'Combine files and remove unused plugins and tracking scripts. Each one adds load time.', 2);

  add('performance', 'render-blocking', 'Render-blocking scripts',
    headScripts.length <= 1 ? 'pass' : headScripts.length <= 4 ? 'warn' : 'fail',
    headScripts.length
      ? `${headScripts.length} script${headScripts.length > 1 ? 's' : ''} in the page head must finish loading before anything shows on screen.`
      : 'No scripts are blocking the page from showing.',
    'Add "defer" or "async" to scripts, or move them to the end of the page, so content appears immediately.', 2);

  if (page.bytes > 5000) {
    const enc = page.headers.get('content-encoding') || '';
    add('performance', 'compression', 'Compression',
      /gzip|br|zstd|deflate/i.test(enc) ? 'pass' : 'warn',
      enc ? `The page is sent compressed (${enc}).` : 'The page is sent uncompressed, so it takes longer to download.',
      'Turn on gzip or Brotli compression on the server; it typically cuts transfer size by 70%.', 1);
  }

  const lazy = imgs.filter((i) => (i.loading || '').toLowerCase() === 'lazy' || i['data-src'] || i['data-lazy-src']).length;
  if (imgs.length > 6) {
    add('performance', 'lazy-images', 'Lazy-loaded images',
      lazy / imgs.length >= 0.3 ? 'pass' : 'warn',
      `${lazy} of ${imgs.length} images load only when scrolled into view.`,
      'Add loading="lazy" to images below the fold so the top of the page loads first.', 1);
  }

  const modernImg = /\.(webp|avif)(\?|$|\s)/i.test(imgs.map((i) => (i.src || '') + ' ' + (i.srcset || '')).join(' ')) ||
    /type=["']image\/(webp|avif)/i.test(clean) || /wixstatic|shopify|squarespace-cdn|cloudinary|imgix/i.test(everything);
  if (imgs.length >= 3) {
    add('performance', 'image-format', 'Modern image formats',
      modernImg ? 'pass' : 'warn',
      modernImg ? 'Images use modern, compressed formats.' : 'Images are served as older JPG/PNG/GIF files.',
      'Convert images to WebP or AVIF; they are typically 30–50% smaller with the same quality.', 1);
  }

  if (page.redirects.length >= 2) {
    add('performance', 'redirects', 'Redirect chain', 'warn',
      `Your address goes through ${page.redirects.length} redirects before the page loads.`,
      'Point visitors straight to the final address (for example https://www.yoursite.com) in one hop.', 1);
  }

  // SEO
  add('seo', 'title', 'Page title',
    !title ? 'fail' : title.length < 15 || title.length > 65 ? 'warn' : 'pass',
    title ? `"${title.slice(0, 90)}" (${title.length} characters)` : 'The page has no title tag.',
    'Write a 30–60 character title with your main service and location, e.g. "Plumber in Grand Rapids | Smith Plumbing".', 3);

  const desc = metas.description || '';
  add('seo', 'meta-description', 'Meta description',
    !desc ? 'fail' : desc.length < 50 || desc.length > 165 ? 'warn' : 'pass',
    desc ? `"${desc.slice(0, 160)}" (${desc.length} characters)` : 'No meta description, so Google picks random text from your page for search results.',
    'Write a 120–155 character summary that sells the click: what you do, where, and why choose you.', 2);

  add('seo', 'h1', 'Main heading (H1)',
    h1s.length === 1 ? 'pass' : h1s.length === 0 ? 'fail' : 'warn',
    h1s.length === 0 ? 'The page has no main H1 heading.' : h1s.length === 1 ? `"${h1s[0].slice(0, 90)}"` : `The page has ${h1s.length} H1 headings; search engines expect one.`,
    'Use exactly one H1 that states clearly what you do. Use H2 and H3 for sections.', 2);

  const robotsMeta = (metas.robots || '') + ' ' + (page.headers.get('x-robots-tag') || '');
  add('seo', 'indexable', 'Visible to search engines',
    /noindex/i.test(robotsMeta) ? 'fail' : 'pass',
    /noindex/i.test(robotsMeta) ? 'This page tells Google NOT to list it in search results.' : 'Search engines are allowed to list this page.',
    'Remove the "noindex" robots tag (often left over from a site still in development).', 4);

  const hasSitemap = sitemap.ok && /<(urlset|sitemapindex)/i.test(sitemap.text) || /^sitemap:/im.test(robots.text || '');
  add('seo', 'sitemap', 'Sitemap & robots.txt',
    hasSitemap && robots.ok ? 'pass' : hasSitemap || robots.ok ? 'warn' : 'fail',
    `robots.txt ${robots.ok ? 'found' : 'missing'}; XML sitemap ${hasSitemap ? 'found' : 'missing'}.`,
    'Add a robots.txt and an XML sitemap, then submit it in Google Search Console so all your pages get found.', 1);

  add('seo', 'canonical', 'Canonical URL',
    linkTags.some((l) => l.rel === 'canonical') ? 'pass' : 'warn',
    linkTags.some((l) => l.rel === 'canonical') ? 'The page declares its preferred address.' : 'No canonical tag, so duplicate versions of the page can compete with each other.',
    'Add a canonical link tag pointing to the preferred version of each page.', 1);

  const hasSchema = /application\/ld\+json/i.test(noComments) || /\sitemscope\b/i.test(noComments);
  add('seo', 'schema', 'Structured data',
    hasSchema ? 'pass' : 'warn',
    hasSchema ? 'Structured data helps Google show rich results for your business.' : 'No structured data, so Google has to guess your business details.',
    'Add LocalBusiness/Organization schema so Google can show your hours, location, and reviews in search.', 2);

  const jsRendered = words < 60 && (scriptSrcs.length >= 5 || /id=["'](root|app|__next|__nuxt)["']/i.test(noComments) || /wixstatic/i.test(everything));
  add('seo', 'content', 'Amount of content',
    words >= 300 ? 'pass' : words >= 100 ? 'warn' : 'fail',
    jsRendered
      ? `Only ${words} words are visible before JavaScript runs. Search engines may see an almost empty page.`
      : `The page has about ${words} words of text${words < 300 ? '. Thin pages rarely rank well.' : '.'}`,
    'Add helpful, specific text about your services, area, and process. Aim for 300+ words on key pages.', 2);

  const hasOgTitle = !!(metas['og:title']), hasOgImage = !!(metas['og:image']);
  add('seo', 'social-preview', 'Social sharing preview',
    hasOgTitle && hasOgImage ? 'pass' : hasOgTitle || hasOgImage ? 'warn' : 'fail',
    hasOgTitle && hasOgImage ? 'Links shared on Facebook, LinkedIn and texts show a title and image.' : 'Links shared on social media and in texts will show up plain or with a random image.',
    'Add Open Graph tags (og:title, og:description, og:image) so shared links look professional.', 1);

  // Mobile & accessibility
  const viewport = metas.viewport || '';
  let vpStatus = 'pass', vpDetail = 'The page is set up to fit phone screens.';
  if (!viewport) { vpStatus = 'fail'; vpDetail = 'No mobile viewport tag: phones will show a tiny zoomed-out desktop page.'; }
  else if (/width\s*=\s*\d/.test(viewport)) { vpStatus = 'fail'; vpDetail = `The viewport is locked to a fixed width (${viewport}), so it won't adapt to phones.`; }
  else if (/user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/i.test(viewport)) { vpStatus = 'warn'; vpDetail = 'The page stops visitors from zooming in, which is hard for people with low vision.'; }
  add('mobile', 'viewport', 'Mobile-friendly setup', vpStatus, vpDetail,
    'Rebuild the layout so it automatically adapts to phone screens (a "responsive" design). Over 60% of website visits come from phones.', 4);

  const noAlt = imgs.filter((i) => !('alt' in i)).length;
  add('mobile', 'alt-text', 'Image descriptions (alt text)',
    !imgs.length || noAlt === 0 ? 'pass' : noAlt / imgs.length <= 0.2 ? 'warn' : 'fail',
    !imgs.length ? 'No images to describe.' : noAlt ? `${noAlt} of ${imgs.length} images have no description for screen readers or Google Images.` : `All ${imgs.length} images have alt text.`,
    'Add short, descriptive alt text to every meaningful image. It helps blind visitors and image search.', 2);

  add('mobile', 'lang', 'Page language',
    htmlAttrs.lang ? 'pass' : 'warn',
    htmlAttrs.lang ? `Language is declared (${htmlAttrs.lang}).` : 'The page does not declare its language.',
    'Declare the page language in the code so screen readers pronounce it correctly. It is a one-line fix.', 1);

  const fieldInputs = inputs.filter((i) => !/^(hidden|submit|button|image|reset)$/i.test(i.type || ''));
  const unlabeled = fieldInputs.filter((i) => !(i.id && labels.includes(i.id)) && !i['aria-label'] && !i['aria-labelledby'] && !i.title).length;
  if (fieldInputs.length) {
    add('mobile', 'form-labels', 'Form field labels',
      unlabeled === 0 ? 'pass' : 'warn',
      unlabeled ? `${unlabeled} of ${fieldInputs.length} form fields have no proper label.` : 'All form fields are labeled.',
      'Give every form field a visible label. Placeholder text alone disappears when people type.', 1);
  }

  const vague = anchors.filter((a) => /^(click here|here|read more|more|learn more|link)$/i.test(a.text)).length;
  add('mobile', 'link-text', 'Descriptive links',
    vague <= 3 ? 'pass' : 'warn',
    vague ? `${vague} links just say things like "click here" or "read more".` : 'Links describe where they go.',
    'Make links say where they go ("See our pricing" instead of "click here"). It helps accessibility and SEO.', 1);

  // Trust & security
  add('trust', 'https', 'Secure connection (HTTPS)',
    isHttps ? 'pass' : 'fail',
    isHttps ? 'The site uses a secure HTTPS connection.' : 'The site is not secure. Browsers show visitors a "Not Secure" warning.',
    'Install a free SSL certificate (e.g. Let\'s Encrypt) and redirect all traffic to https://.', 4);

  if (isHttps) {
    const mixed = [
      ...imgs.map((i) => i.src),
      ...scriptEls.map((s) => s.attrs.src),
      ...linkTags.filter((l) => l.rel.includes('stylesheet')).map((l) => l.href),
      ...tags(clean, 'iframe').map((t) => t.attrs.src),
    ].filter((s) => s && /^http:\/\//i.test(s)).length;
    add('trust', 'mixed-content', 'Mixed content',
      mixed === 0 ? 'pass' : 'fail',
      mixed ? `${mixed} images or files still load over insecure http://, which can trigger browser warnings.` : 'All files load securely.',
      'Update every image, script, and stylesheet link to use https://.', 2);
    add('trust', 'hsts', 'HTTPS enforcement (HSTS)',
      page.headers.get('strict-transport-security') ? 'pass' : 'warn',
      page.headers.get('strict-transport-security') ? 'Browsers are told to always use the secure version.' : 'Browsers are not told to always use the secure version of your site.',
      'Add a Strict-Transport-Security header on the server.', 1);
  }

  const years = [...bodyText.matchAll(/(?:©|\(c\)|copyright)\s*(?:\d{4}\s*[-–]\s*)?((?:19|20)\d{2})/gi)].map((m) => +m[1]);
  const thisYear = new Date().getFullYear();
  if (years.length) {
    const y = Math.max(...years);
    add('trust', 'copyright', 'Up-to-date footer',
      y >= thisYear - 1 ? 'pass' : 'warn',
      y >= thisYear - 1 ? `The footer shows © ${y}.` : `The footer says © ${y}. Visitors may wonder if you're still in business.`,
      'Update the copyright year (or make it update automatically) and refresh any dated content.', 1);
  }

  const telLinks = anchors.filter((a) => /^tel:/i.test(a.href));
  const mailLinks = anchors.filter((a) => /^mailto:/i.test(a.href));
  const phoneText = /(?:\+?1[\s.-]?)?\(?\b[2-9]\d{2}\)?[\s.-]\d{3}[\s.-]\d{4}\b|\+\d{1,3}[\s.-]?\d{2,4}[\s.-]\d{3,4}[\s.-]\d{3,4}/.exec(bodyText)?.[0];
  const emailText = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.exec(bodyText)?.[0];
  const hasContact = telLinks.length || mailLinks.length || phoneText || emailText;
  add('trust', 'contact-info', 'Contact details on the page',
    hasContact ? 'pass' : 'fail',
    hasContact ? 'Visitors can see how to reach you.' : 'No phone number or email address is visible on this page.',
    'Show your phone number and email in the header or footer of every page. It builds trust and gets calls.', 3);

  const hasPrivacy = anchors.some((a) => /privacy/i.test(a.text + ' ' + a.href));
  add('trust', 'privacy', 'Privacy policy',
    hasPrivacy ? 'pass' : 'warn',
    hasPrivacy ? 'A privacy policy is linked.' : 'No privacy policy link found.',
    'Link a privacy policy in the footer, especially if you have forms or analytics. It is often legally required.', 1);

  const hasFavicon = linkTags.some((l) => /\bicon\b/.test(l.rel));
  add('trust', 'favicon', 'Browser tab icon (favicon)',
    hasFavicon ? 'pass' : 'warn',
    hasFavicon ? 'The site has a tab icon.' : 'No favicon declared. Your tab and bookmarks show a generic icon.',
    'Add a favicon made from your logo so your brand shows in browser tabs and bookmarks.', 1);

  // Leads & conversion
  const ctaRe = /\b(contact|call|book|schedule|get (a |your |started|in touch)|quote|estimate|buy|order|shop|start|sign up|subscribe|request|reserve|appointment|consult|donate|join|apply|hire|free)\b/i;
  const ctas = [...anchors.map((a) => a.text), ...buttons, ...inputs.filter((i) => /submit|button/i.test(i.type || '')).map((i) => i.value || '')]
    .filter((t) => t && t.length < 40 && ctaRe.test(t));
  const ctaExamples = [...new Set(ctas.map((t) => t.trim()))].slice(0, 3);
  add('leads', 'cta', 'Clear call to action',
    ctas.length >= 2 ? 'pass' : ctas.length === 1 ? 'warn' : 'fail',
    ctas.length ? `Found ${ctas.length} action buttons/links, e.g. ${ctaExamples.map((c) => `"${c}"`).join(', ')}.` : 'There is no clear button telling visitors what to do next.',
    'Put one bold, specific button at the top of the page ("Get a Free Quote", "Book Now") and repeat it further down.', 4);

  add('leads', 'click-to-call', 'Tap-to-call phone number',
    telLinks.length ? 'pass' : 'warn',
    telLinks.length ? 'Phone visitors can call you with one tap.' : phoneText ? `Your number (${phoneText}) is shown but can't be tapped to call on a phone.` : 'No tap-to-call phone link.',
    'Make your phone number a tel: link so mobile visitors can call you with one tap.', 2);

  const hasForm = forms.some((f) => /type=["']?email|<textarea|name=["']?(email|message|phone)/i.test(f.inner)) ||
    /hsforms|typeform|jotform|wpcf7|gform|formspree|calendly|acuityscheduling|squareup\.com\/appointments/i.test(everything);
  add('leads', 'contact-form', 'Contact or booking form',
    hasForm ? 'pass' : 'warn',
    hasForm ? 'Visitors can reach you through a form on the page.' : 'No contact or booking form on this page.',
    'Add a short contact or booking form (3–4 fields). Many people prefer it to calling.', 2);

  const analytics = /googletagmanager|google-analytics|gtag\(|analytics\.js|plausible|fathom|clarity\.ms|hotjar|fbq\(|matomo|segment\.com|umami/i.test(everything);
  add('leads', 'analytics', 'Visitor analytics',
    analytics ? 'pass' : 'warn',
    analytics ? 'Visitor tracking is installed, so you can measure what works.' : 'No analytics found, so you can\'t see how many people visit or where they drop off.',
    'Install Google Analytics or a privacy-friendly option like Plausible to measure visits and leads.', 1);

  const socialRe = /(facebook\.com|instagram\.com|linkedin\.com|twitter\.com|x\.com|youtube\.com|tiktok\.com|pinterest\.com|yelp\.com|nextdoor\.com)\//i;
  const socials = [...new Set(anchors.map((a) => abs(a.href, base)).filter((h) => h && socialRe.test(h) && !/sharer|share\?|intent\/tweet/i.test(h)))];
  add('leads', 'social', 'Social media links',
    socials.length ? 'pass' : 'warn',
    socials.length ? `Links to ${socials.length} social profile${socials.length > 1 ? 's' : ''}.` : 'No links to your social media profiles.',
    'Link your active social profiles so visitors can see recent work and reviews.', 1);

  const hasProof = /testimonial|reviews?\b|★|⭐|5[- ]star|rated|what (our )?(customers|clients|people) (say|are saying)|trustpilot|google reviews/i.test(bodyText + ' ' + everything.slice(0, 200000).match(/class=["'][^"']*(testimonial|review)[^"']*/i)?.[0]);
  add('leads', 'social-proof', 'Reviews & testimonials',
    hasProof ? 'pass' : 'warn',
    hasProof ? 'The page shows reviews or testimonials.' : 'No reviews or testimonials on the page.',
    'Feature 3–5 real customer reviews (with names and photos if possible). Social proof is one of the strongest drivers of sales.', 2);

  // Design & modernity
  const oldTags = ['font', 'center', 'marquee', 'blink', 'frameset', 'frame'].filter((t) => new RegExp(`<${t}\\b`, 'i').test(clean));
  add('design', 'outdated-html', 'Outdated code',
    oldTags.length ? 'fail' : 'pass',
    oldTags.length ? `The page uses obsolete HTML tags from the 1990s–2000s: ${oldTags.map((t) => `<${t}>`).join(', ')}.` : 'No obsolete HTML tags found.',
    'Rebuild the page with modern HTML and CSS. Old markup breaks on phones and looks dated.', 3);

  const tables = (clean.match(/<table\b/gi) || []).length;
  const nested = /<table\b(?:(?!<\/table>)[\s\S])*<table\b/i.test(clean);
  add('design', 'table-layout', 'Modern page layout',
    nested || (tables > 3 && !/<th\b/i.test(clean)) ? 'fail' : 'pass',
    nested || tables > 3 ? `The page seems to be laid out with ${tables} tables, a technique from the early 2000s.` : 'The layout uses modern techniques.',
    'Replace table layouts with a responsive CSS grid/flexbox design that adapts to any screen.', 3);

  const jq = /jquery[.-]?(\d)\.(\d+)/i.exec(scriptSrcs.join(' ')) || /jquery(?:\.min)?\.js\?ver=(\d)\.(\d+)/i.exec(scriptSrcs.join(' ')) || /jquery\/(\d)\.(\d+)/i.exec(scriptSrcs.join(' '));
  if (jq) {
    const major = +jq[1];
    add('design', 'old-libraries', 'Up-to-date code libraries',
      major >= 3 ? 'pass' : 'warn',
      major >= 3 ? `jQuery ${jq[1]}.${jq[2]} is reasonably current.` : `The site loads jQuery ${jq[1]}.${jq[2]}, which is over 8 years old and has known security issues.`,
      'Update or remove outdated JavaScript libraries.', 2);
  }

  if (/\.swf\b|application\/x-shockwave-flash/i.test(clean)) {
    add('design', 'flash', 'Flash content', 'fail', 'The page still uses Adobe Flash, which no browser supports anymore. That content is invisible to every visitor.', 'Replace Flash with video, images, or modern animation.', 3);
  }

  add('design', 'inline-styles', 'Clean styling',
    styleAttrs.length <= 80 ? 'pass' : 'warn',
    styleAttrs.length <= 80 ? 'Styling is mostly kept in stylesheets.' : `${styleAttrs.length} elements are styled one-by-one inline, a sign of a hard-to-maintain page builder.`,
    'Move styling into a consistent design system so the site looks cohesive and is easy to update.', 1);

  const customFonts = /fonts\.googleapis|use\.typekit|fonts\.bunny|@font-face/i.test(noComments + cssText) || /wixstatic|squarespace|shopify/i.test(everything);
  add('design', 'typography', 'Custom typography',
    customFonts ? 'pass' : 'warn',
    customFonts ? 'The site uses custom fonts for a branded look.' : 'The site uses default system fonts, which can look generic.',
    'Choose a distinctive, readable font pairing that fits your brand.', 1);

  add('design', 'imagery', 'Photos & visuals',
    imgs.length >= 4 ? 'pass' : imgs.length >= 1 ? 'warn' : 'fail',
    imgs.length ? `The page shows ${imgs.length} image${imgs.length > 1 ? 's' : ''}.` : 'The page has no images (at least none visible without JavaScript).',
    'Use real, high-quality photos of your work, team, and location. Stock-free photos build trust fastest.', 2);

  // ------------------------------------------------------------ scoring
  const val = { pass: 1, warn: 0.5, fail: 0 };
  const categories = Object.entries(CATEGORIES).map(([key, label]) => {
    const list = checks.filter((c) => c.category === key);
    const total = list.reduce((s, c) => s + c.weight, 0);
    const got = list.reduce((s, c) => s + c.weight * val[c.status], 0);
    return {
      key, label,
      score: total ? Math.round((got / total) * 100) : 100,
      passed: list.filter((c) => c.status === 'pass').length,
      total: list.length,
    };
  });
  const overall = Math.round(categories.reduce((s, c) => s + c.score, 0) / categories.length);
  const grade = overall >= 90 ? 'A' : overall >= 80 ? 'B' : overall >= 70 ? 'C' : overall >= 60 ? 'D' : 'F';
  const rank = { fail: 0, warn: 1 };
  const priorities = checks
    .filter((c) => c.status !== 'pass')
    .sort((a, b) => rank[a.status] - rank[b.status] || b.weight - a.weight)
    .slice(0, 5)
    .map((c) => c.id);

  // ------------------------------------------------------------ platform
  const platform =
    /wp-content|wp-includes/i.test(everything) ? 'WordPress' :
    /wixstatic|wix\.com/i.test(everything) ? 'Wix' :
    /squarespace/i.test(everything) ? 'Squarespace' :
    /cdn\.shopify|shopify/i.test(everything) ? 'Shopify' :
    /webflow/i.test(everything) ? 'Webflow' :
    /img1\.wsimg\.com|godaddy/i.test(everything) ? 'GoDaddy Website Builder' :
    /weebly/i.test(everything) ? 'Weebly' :
    /__next|_next\/static/i.test(everything) ? 'Next.js' :
    /joomla/i.test(everything) ? 'Joomla' :
    /drupal/i.test(everything) ? 'Drupal' : null;

  // ------------------------------------------------------------ brand (for the redesign concept)
  const brand = extractBrand({
    finalUrl, title, metas, linkTags, h1s, h2s, h3s, clean, imgs, anchors, base, telLinks, mailLinks,
    phoneText, emailText, socials, cssText, styleAttrs, bodyText,
  });

  return {
    url: finalUrl.href,
    requestedUrl: requested.href,
    analyzedAt: new Date().toISOString(),
    overall, grade, categories, checks, priorities,
    stats: {
      responseMs: page.ttfb,
      loadMs: page.total,
      htmlBytes: page.bytes,
      images: imgs.length,
      scripts: scriptSrcs.length,
      stylesheets: stylesheets.length,
      words,
      platform,
      https: isHttps,
    },
    brand,
    // A slice of the page's own words, so the reply can be specific to this business
    content: { excerpt: bodyText.replace(/\s+/g, ' ').trim().slice(0, 3000) },
  };
}

// ---------------------------------------------------------------- brand extraction

const GENERIC_HEADINGS = /^(home|menu|about( us)?|contact( us)?|get in touch|follow us|connect|newsletter|subscribe|search|cart|login|log in|sign in|sign up|account|navigation|quick links|links|useful links|categories|tags|archives|recent posts|share|social|footer|header|main menu|copyright|privacy|terms|sitemap|skip to content|close|open|faq|faqs|hours|location|address|blog|news|resources|support|welcome)$/i;

function extractBrand(d) {
  const { finalUrl, title, metas, linkTags, h1s, h2s, h3s, clean, imgs, anchors, base } = d;
  const domainWord = finalUrl.hostname.replace(/^www\./, '').split('.')[0];
  const squash = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

  // Name
  let name = metas['og:site_name'] || metas['application-name'] || '';
  if (!name && title) {
    const parts = title.split(/\s+[|\-–—:·•»]\s+|\s*[|·•»]\s*/).map((p) => p.trim()).filter(Boolean);
    const dw = squash(domainWord);
    name =
      parts.find((p) => { const s = squash(p); return s && (dw.includes(s) || s.includes(dw)); }) ||
      parts.find((p) => p.length <= 40 && !/^home( page)?$/i.test(p)) || '';
  }
  if (!name || name.length > 45) {
    name = domainWord.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }

  // Tagline & description
  const h1 = h1s.find((h) => h.split(' ').length >= 2 && h.length <= 90 && squash(h) !== squash(name));
  const desc = metas.description || metas['og:description'] || '';
  const firstSentence = desc.split(/(?<=[.!?])\s/)[0];
  let tagline = h1 || (firstSentence && firstSentence.length <= 90 ? firstSentence : '');
  let description = desc && desc !== tagline ? desc : '';
  if (!description) {
    const p = elements(clean, 'p').map((e) => e.text).find((t) => t.length > 60 && t.length < 400);
    description = p || `${name} is here to help. Get in touch today and see why customers keep coming back.`;
  }
  if (description.length > 240) description = description.slice(0, 237).replace(/\s+\S*$/, '') + '…';

  // Services: section headings, with the paragraph that follows each one
  const services = [];
  const seen = new Set();
  for (const h of [...h2s, ...h3s].sort((a, b) => a.index - b.index)) {
    const t = h.text.replace(/[:.]+$/, '').trim();
    const key = squash(t);
    if (!t || t.length < 3 || t.length > 60 || GENERIC_HEADINGS.test(t) || seen.has(key) || key === squash(name)) continue;
    if (/^\W|©|cookie|\d{3}[\s.-]\d{4}/i.test(t)) continue;
    if (/customers? say|testimonial|reviews?\b|what (people|clients)|happy (customers|clients)|ready to|get started|call us|follow us|latest|news|questions|gallery|our team|meet the/i.test(t)) continue;
    seen.add(key);
    const after = clean.slice(h.end, h.end + 2500);
    const p = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(after);
    let text = p ? textOf(p[1]) : '';
    if (text.length > 160) text = text.slice(0, 157).replace(/\s+\S*$/, '') + '…';
    services.push({ title: t, text: text.length > 20 ? text : '' });
    if (services.length >= 6) break;
  }

  if (!tagline) {
    const t = services.slice(0, 3).map((s) => s.title);
    tagline = t.length >= 2 && t.join(', ').length <= 70
      ? t.slice(0, -1).join(', ') + ' & ' + t[t.length - 1]
      : `${name}: quality service you can count on`;
  }

  // Navigation items
  const navHtml = (elements(clean, 'nav')[0] || elements(clean, 'header')[0])?.inner || '';
  const navSource = navHtml ? elements(navHtml, 'a').map((a) => ({ text: a.text, href: a.attrs.href })) : anchors.slice(0, 40);
  const nav = [];
  for (const a of navSource) {
    const t = a.text.trim();
    if (!t || t.length > 22 || /^(home|skip|skip to content|close|search|cart|log ?in|sign ?in|\W+)$/i.test(t) || nav.includes(t)) continue;
    const h = abs(a.href, base);
    if (h && new URL(h).hostname !== finalUrl.hostname) continue;
    nav.push(t);
    if (nav.length >= 5) break;
  }

  // Images: logo + photos
  const imgUrl = (i) => abs(i.src && !/^data:/i.test(i.src) ? i.src : i['data-src'] || i['data-lazy-src'] || (i.srcset || '').split(/\s+/)[0], base);
  let logo = null;
  for (const i of imgs) {
    if (/logo/i.test([i.src, i.alt, i.class, i.id, i['data-src']].join(' '))) { logo = imgUrl(i); if (logo) break; }
  }
  const photos = [];
  for (const i of imgs) {
    const u = imgUrl(i);
    if (!u || u === logo || photos.includes(u)) continue;
    if (/logo|icon|sprite|pixel|spacer|badge|avatar|gravatar|emoji|\.svg(\?|$)|\.gif(\?|$)|facebook\.com\/tr/i.test(u + ' ' + (i.class || ''))) continue;
    const w = parseInt(i.width, 10), h = parseInt(i.height, 10);
    if ((w && w < 200) || (h && h < 150)) continue;
    photos.push(u);
    if (photos.length >= 8) break;
  }
  const ogImage = abs(metas['og:image'] || metas['twitter:image'], base);
  if (ogImage && !photos.includes(ogImage) && !/logo/i.test(ogImage)) photos.unshift(ogImage);
  const colors = brandColors([d.cssText, d.styleAttrs.join(' '), clean.slice(0, 300000)], metas['theme-color']);

  const phone = d.telLinks[0] ? decodeURIComponent(d.telLinks[0].href.replace(/^tel:/i, '')).trim() : d.phoneText || null;
  const phoneDisplay = d.telLinks[0]?.text && /\d{3}/.test(d.telLinks[0].text) ? d.telLinks[0].text : phone;
  const email = d.mailLinks[0] ? d.mailLinks[0].href.replace(/^mailto:/i, '').split('?')[0] : d.emailText || null;

  return {
    name,
    tagline,
    description,
    services,
    nav,
    logo,
    photos: photos.slice(0, 6),
    colors,
    phone: phone ? { display: phoneDisplay, href: 'tel:' + phone.replace(/[^\d+]/g, '') } : null,
    email,
    socials: d.socials.slice(0, 5),
    domain: finalUrl.hostname.replace(/^www\./, ''),
  };
}
