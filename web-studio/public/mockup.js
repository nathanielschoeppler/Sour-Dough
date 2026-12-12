// Builds a "what your new site could look like" homepage concept from the
// brand details the audit pulled out of the visitor's current site.
// Returns a full HTML document string, rendered in a sandboxed iframe.

(function () {
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? esc(u) : '');

  // ---- color helpers
  function hexToHsl(hex) {
    const n = hex.replace('#', '');
    const r = parseInt(n.slice(0, 2), 16) / 255, g = parseInt(n.slice(2, 4), 16) / 255, b = parseInt(n.slice(4, 6), 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h *= 60;
    }
    return [h, s * 100, l * 100];
  }
  function hsl(h, s, l) {
    s = Math.max(0, Math.min(100, s)) / 100;
    l = Math.max(0, Math.min(100, l)) / 100;
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
    return '#' + [f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('');
  }
  function luminance(hex) {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  const onColor = (hex) => (luminance(hex) > 0.45 ? '#0b1220' : '#ffffff');

  function palette(brand) {
    let base = brand.colors && brand.colors[0];
    if (!base) {
      // No brand color found: pick a pleasant hue from the name so it's stable per business
      let h = 0;
      for (const ch of brand.name || 'x') h = (h * 31 + ch.charCodeAt(0)) % 360;
      base = hsl(h, 62, 45);
    }
    const [h, s] = hexToHsl(base);
    const sat = Math.max(s, 45);
    const primary = hsl(h, sat, 44);
    const second = brand.colors && brand.colors[1] ? brand.colors[1] : hsl((h + 38) % 360, sat, 52);
    return {
      h, primary, second,
      primaryDark: hsl(h, sat, 26),
      primarySoft: hsl(h, Math.min(sat, 70), 95),
      primaryInk: hsl(h, 40, 12),
      onPrimary: onColor(primary),
    };
  }

  const ICONS = [
    '<path d="M12 2l3 6.5 7 .9-5.1 4.9 1.3 7-6.2-3.4L5.8 21.3l1.3-7L2 9.4l7-.9z"/>',
    '<path d="M20 6L9 17l-5-5"/>',
    '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    '<path d="M12 21s-7-4.4-9.3-9A5.5 5.5 0 0112 5.6 5.5 5.5 0 0121.3 12C19 16.6 12 21 12 21z"/>',
    '<path d="M12 3l8 4v5c0 5-3.4 8.3-8 9-4.6-.7-8-4-8-9V7z"/>',
    '<path d="M4 20h16M6 16l4-8 4 5 3-3 3 6"/>',
  ];
  const icon = (i, color) =>
    `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[i % ICONS.length]}</svg>`;

  const DEFAULT_SERVICES = [
    { title: 'Quality you can see', text: 'Every job is done with care and attention to detail, start to finish.' },
    { title: 'Friendly, local service', text: 'Real people who answer the phone, show up on time, and treat you right.' },
    { title: 'Fair, upfront pricing', text: 'Clear quotes with no surprises, so you always know what to expect.' },
  ];

  const THEMES = {
    modern: {
      label: 'Modern',
      fonts: 'family=Inter:wght@400;500;600;700;800',
      body: "'Inter', system-ui, sans-serif",
      head: "'Inter', system-ui, sans-serif",
    },
    bold: {
      label: 'Bold',
      fonts: 'family=Space+Grotesk:wght@500;600;700&family=Inter:wght@400;500;600',
      body: "'Inter', system-ui, sans-serif",
      head: "'Space Grotesk', 'Inter', sans-serif",
    },
    classic: {
      label: 'Classic',
      fonts: 'family=Playfair+Display:wght@500;600;700&family=Lato:wght@400;700',
      body: "'Lato', system-ui, sans-serif",
      head: "'Playfair Display', Georgia, serif",
    },
  };

  function buildMockup(brand, themeKey) {
    const t = THEMES[themeKey] || THEMES.modern;
    const p = palette(brand);
    const dark = themeKey === 'bold';
    const classic = themeKey === 'classic';

    const c = {
      bg: dark ? '#0a0b10' : classic ? '#faf6ef' : '#ffffff',
      surface: dark ? '#13151d' : classic ? '#ffffff' : '#f6f7fb',
      text: dark ? '#eef0f6' : classic ? '#2a2420' : '#0f172a',
      muted: dark ? '#9aa1b2' : classic ? '#6f655c' : '#5b6477',
      border: dark ? '#23262f' : classic ? '#e8dfd2' : '#e6e8ef',
      accent: dark ? hsl(p.h, 85, 62) : classic ? p.primaryDark : p.primary,
    };
    c.onAccent = onColor(c.accent);
    const radius = classic ? '2px' : dark ? '14px' : '12px';
    const btnRadius = classic ? '2px' : '999px';

    const services = (brand.services && brand.services.length >= 2 ? brand.services : DEFAULT_SERVICES).slice(0, 6);
    const photos = (brand.photos || []).filter((u) => /^https?:\/\//i.test(u));
    const hero = photos[0];
    const gallery = photos.slice(1, 5);
    const nav = (brand.nav && brand.nav.length >= 2 ? brand.nav : ['Services', 'About', 'Reviews', 'Contact']).slice(0, 4);
    const phone = brand.phone;
    const ctaLabel = phone ? 'Call ' + phone.display : 'Get in touch';
    const name = esc(brand.name);
    const logo = brand.logo && /^https?:\/\//i.test(brand.logo)
      ? `<img src="${safeUrl(brand.logo)}" alt="${name}" class="logo-img">`
      : name;

    const heroArt = hero
      ? `<div class="hero-img" style="background-image:url('${safeUrl(hero).replace(/'/g, '%27')}')"></div>`
      : `<div class="hero-img art"><div class="blob b1"></div><div class="blob b2"></div><div class="art-card"><div class="art-line w60"></div><div class="art-line w90"></div><div class="art-line w40"></div><div class="art-btn"></div></div></div>`;

    const heroSection = dark
      ? `<section class="hero dark-hero">
          <div class="glow"></div>
          <div class="wrap hero-center">
            <span class="eyebrow">${esc(brand.domain)}</span>
            <h1>${esc(brand.tagline)}</h1>
            <p class="lead">${esc(brand.description)}</p>
            <div class="actions"><a class="btn">${esc(ctaLabel)}</a><a class="btn ghost">See our work →</a></div>
          </div>
          ${hero ? `<div class="wrap"><div class="hero-wide" style="background-image:url('${safeUrl(hero).replace(/'/g, '%27')}')"></div></div>` : ''}
        </section>`
      : `<section class="hero">
          <div class="wrap hero-grid">
            <div>
              <span class="eyebrow">${classic ? 'Est. &amp; trusted locally' : 'Welcome to ' + name}</span>
              <h1>${esc(brand.tagline)}</h1>
              <p class="lead">${esc(brand.description)}</p>
              <div class="actions"><a class="btn">${esc(ctaLabel)}</a><a class="btn ghost">Our services</a></div>
              <div class="trust"><span class="stars">★★★★★</span> Loved by local customers</div>
            </div>
            ${heroArt}
          </div>
        </section>`;

    const serviceCards = services
      .map(
        (s, i) => `<div class="card">
          <div class="icon">${icon(i, c.accent)}</div>
          <h3>${esc(s.title)}</h3>
          <p>${esc(s.text || 'Tell visitors exactly how this helps them, in a sentence or two.')}</p>
        </div>`
      )
      .join('');

    const gallerySection = gallery.length >= 2
      ? `<section class="section alt"><div class="wrap">
          <div class="sec-head"><span class="eyebrow">Our work</span><h2>See what we do</h2></div>
          <div class="gallery g${gallery.length}">${gallery.map((u) => `<div class="g-item" style="background-image:url('${safeUrl(u).replace(/'/g, '%27')}')"></div>`).join('')}</div>
        </div></section>`
      : '';

    const contactLines = [
      phone ? `<a>${esc(phone.display)}</a>` : '',
      brand.email ? `<a>${esc(brand.email)}</a>` : '',
      `<a>${esc(brand.domain)}</a>`,
    ].join('');

    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?${t.fonts}&display=swap">
<style>
*{box-sizing:border-box;margin:0;padding:0}
html{scroll-behavior:smooth}
body{font-family:${t.body};background:${c.bg};color:${c.text};line-height:1.6;-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration:none;cursor:pointer}
h1,h2,h3{font-family:${t.head};line-height:1.12;letter-spacing:${classic ? '0' : '-0.025em'};font-weight:${classic ? 600 : 700}}
.wrap{max-width:1160px;margin:0 auto;padding:0 28px}
.topbar{background:${dark ? '#000' : classic ? p.primaryInk : p.primaryInk};color:#fff;font-size:13px;padding:8px 0;opacity:.95}
.topbar .wrap{display:flex;justify-content:space-between;gap:16px}
header{position:sticky;top:0;z-index:5;background:${dark ? 'rgba(10,11,16,.8)' : classic ? 'rgba(250,246,239,.92)' : 'rgba(255,255,255,.9)'};backdrop-filter:blur(10px);border-bottom:1px solid ${c.border}}
header .wrap{display:flex;align-items:center;justify-content:space-between;height:72px}
.brand{font-family:${t.head};font-weight:700;font-size:21px;display:flex;align-items:center;gap:10px;letter-spacing:-.01em}
.brand .dot{width:12px;height:12px;border-radius:${classic ? '0' : '50%'};background:${c.accent};display:inline-block;${classic ? 'transform:rotate(45deg)' : ''}}
.logo-img{max-height:42px;max-width:180px;object-fit:contain}
nav{display:flex;gap:30px;font-size:15px;color:${c.muted};font-weight:500}
.btn{display:inline-flex;align-items:center;gap:8px;background:${c.accent};color:${c.onAccent};padding:14px 26px;border-radius:${btnRadius};font-weight:600;font-size:15px;box-shadow:${dark ? '0 0 0 1px rgba(255,255,255,.08),0 10px 30px -8px ' + c.accent : classic ? 'none' : '0 8px 20px -8px ' + c.accent};${classic ? 'text-transform:uppercase;letter-spacing:.12em;font-size:13px;' : ''}}
.btn.ghost{background:transparent;color:${c.text};box-shadow:inset 0 0 0 1.5px ${c.border}}
.btn.sm{padding:10px 18px;font-size:14px}
.eyebrow{display:inline-block;font-size:13px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:${c.accent};margin-bottom:18px}
.hero{padding:84px 0 96px;${classic ? '' : dark ? '' : `background:radial-gradient(1000px 500px at 85% -10%, ${p.primarySoft}, transparent 70%)`}}
.hero-grid{display:grid;grid-template-columns:1.05fr .95fr;gap:56px;align-items:center}
.hero h1{font-size:clamp(38px,5vw,60px);margin-bottom:22px}
.lead{font-size:19px;color:${c.muted};max-width:560px;margin-bottom:34px}
.actions{display:flex;gap:14px;flex-wrap:wrap}
.trust{margin-top:30px;font-size:14px;color:${c.muted};display:flex;align-items:center;gap:10px}
.stars{color:#f5a524;letter-spacing:2px}
.hero-img{aspect-ratio:4/4.2;border-radius:${classic ? '2px' : '24px'};background-size:cover;background-position:center;box-shadow:0 30px 60px -20px rgba(15,23,42,.35);${classic ? `outline:1px solid ${c.border};outline-offset:14px;` : ''}position:relative;overflow:hidden}
.hero-img.art{background:linear-gradient(135deg, ${p.primarySoft}, ${hsl(p.h, 60, 88)});display:grid;place-items:center}
.blob{position:absolute;border-radius:50%;filter:blur(2px)}
.b1{width:60%;aspect-ratio:1;background:${c.accent};opacity:.85;top:-12%;right:-10%}
.b2{width:45%;aspect-ratio:1;background:${p.second};opacity:.6;bottom:-10%;left:-8%}
.art-card{position:relative;background:#fff;border-radius:16px;padding:28px;width:62%;box-shadow:0 20px 40px -12px rgba(0,0,0,.25)}
.art-line{height:12px;border-radius:6px;background:#e7e9f0;margin-bottom:12px}.w60{width:60%}.w90{width:90%}.w40{width:40%}
.art-btn{height:34px;width:46%;border-radius:999px;background:${c.accent};margin-top:18px}
.dark-hero{position:relative;overflow:hidden;padding:110px 0 80px;text-align:center}
.glow{position:absolute;inset:-30% -10% auto;height:700px;background:radial-gradient(closest-side, ${hsl(p.h, 85, 45)}55, transparent),radial-gradient(closest-side at 70% 60%, ${p.second}44, transparent);pointer-events:none}
.hero-center{position:relative;max-width:900px}
.dark-hero h1{font-size:clamp(42px,6vw,76px);background:linear-gradient(180deg,#fff 30%,${hsl(p.h, 70, 78)});-webkit-background-clip:text;background-clip:text;color:transparent}
.dark-hero .lead{margin:0 auto 36px}
.dark-hero .actions{justify-content:center}
.dark-hero .eyebrow{border:1px solid ${c.border};padding:6px 14px;border-radius:999px;letter-spacing:.08em;font-size:12px;color:${hsl(p.h, 85, 75)}}
.hero-wide{margin-top:64px;height:440px;border-radius:20px;background-size:cover;background-position:center;border:1px solid ${c.border};box-shadow:0 40px 80px -30px ${hsl(p.h, 80, 40)}88}
.strip{border-top:1px solid ${c.border};border-bottom:1px solid ${c.border};background:${c.surface}}
.strip .wrap{display:grid;grid-template-columns:repeat(4,1fr);text-align:center}
.stat{padding:30px 10px}.stat b{display:block;font-family:${t.head};font-size:30px;color:${c.accent}}.stat span{font-size:14px;color:${c.muted}}
.section{padding:96px 0}.section.alt{background:${c.surface}}
.sec-head{text-align:center;max-width:640px;margin:0 auto 56px}
.sec-head h2{font-size:clamp(30px,3.6vw,44px);margin-bottom:14px}
.sec-head p{color:${c.muted};font-size:18px}
.cards{display:grid;grid-template-columns:repeat(${services.length === 4 ? 2 : 3},1fr);gap:24px}
.card{background:${dark ? c.surface : classic ? '#fff' : '#fff'};border:1px solid ${c.border};border-radius:${radius};padding:32px;transition:transform .2s}
.card:hover{transform:translateY(-4px)}
.icon{width:52px;height:52px;border-radius:${classic ? '50%' : '14px'};display:grid;place-items:center;background:${dark ? 'rgba(255,255,255,.05)' : p.primarySoft};margin-bottom:22px}
.card h3{font-size:${classic ? '22px' : '20px'};margin-bottom:10px}
.card p{color:${c.muted};font-size:15.5px}
.gallery{display:grid;gap:18px;grid-template-columns:repeat(${Math.min(gallery.length, 4)},1fr)}
.g-item{aspect-ratio:1;border-radius:${radius};background-size:cover;background-position:center}
.quote{max-width:780px;margin:0 auto;text-align:center}
.quote blockquote{font-family:${t.head};font-size:clamp(22px,2.6vw,30px);line-height:1.4;margin:18px 0 22px;${classic ? 'font-style:italic' : ''}}
.quote cite{color:${c.muted};font-style:normal;font-size:15px}
.cta{padding:0 0 96px}
.cta-box{border-radius:${classic ? '2px' : '28px'};padding:64px;display:flex;align-items:center;justify-content:space-between;gap:30px;background:${dark ? `linear-gradient(135deg, ${hsl(p.h, 80, 35)}, ${p.second})` : classic ? p.primaryInk : `linear-gradient(135deg, ${p.primary}, ${p.primaryDark})`};color:#fff}
.cta-box h2{font-size:clamp(28px,3.4vw,40px);max-width:560px}
.cta-box p{opacity:.85;margin-top:10px}
.cta-box .btn{background:#fff;color:${p.primaryInk};box-shadow:none}
footer{border-top:1px solid ${c.border};padding:56px 0 40px;font-size:14px;color:${c.muted}}
.foot{display:grid;grid-template-columns:2fr 1fr 1fr;gap:40px}
.foot h4{color:${c.text};font-size:14px;margin-bottom:14px;font-family:${t.body}}
.foot a{display:block;margin-bottom:8px}
.copy{margin-top:40px;padding-top:24px;border-top:1px solid ${c.border};display:flex;justify-content:space-between}
@media (max-width:760px){
  .wrap{padding:0 20px}
  nav,.topbar .hide-m{display:none}
  .hero{padding:48px 0 64px}.dark-hero{padding:72px 0 56px}
  .hero-grid,.foot{grid-template-columns:1fr;gap:36px}
  .hero-img{aspect-ratio:4/3}
  .lead{font-size:17px}
  .cards{grid-template-columns:1fr}
  .strip .wrap{grid-template-columns:repeat(2,1fr)}
  .gallery{grid-template-columns:repeat(2,1fr)}
  .hero-wide{height:240px;margin-top:40px}
  .section{padding:64px 0}
  .cta-box{flex-direction:column;align-items:flex-start;padding:40px 28px}
  header .btn{display:none}
  .copy{flex-direction:column;gap:8px}
}
</style></head><body>
<div class="topbar"><div class="wrap"><span>${phone ? '☎ ' + esc(phone.display) : esc(brand.domain)}</span><span class="hide-m">${brand.email ? esc(brand.email) : 'Fast, friendly service'}</span></div></div>
<header><div class="wrap">
  <a class="brand">${brand.logo ? logo : `<span class="dot"></span>${name}`}</a>
  <nav>${nav.map((n) => `<a>${esc(n)}</a>`).join('')}</nav>
  <a class="btn sm">${phone ? 'Call now' : 'Get started'}</a>
</div></header>
${heroSection}
<div class="strip"><div class="wrap">
  <div class="stat"><b>Free</b><span>Estimates</span></div>
  <div class="stat"><b>100%</b><span>Satisfaction focus</span></div>
  <div class="stat"><b>Fast</b><span>Response times</span></div>
  <div class="stat"><b>Local</b><span>Owned &amp; operated</span></div>
</div></div>
<section class="section"><div class="wrap">
  <div class="sec-head"><span class="eyebrow">What we offer</span><h2>How ${name} can help</h2><p>Everything you need, explained clearly, with one obvious next step.</p></div>
  <div class="cards">${serviceCards}</div>
</div></section>
${gallerySection}
<section class="section"><div class="wrap quote">
  <span class="stars">★★★★★</span>
  <blockquote>“Your best customer review goes here, front and center, where every visitor sees it.”</blockquote>
  <cite>Happy customer · Google review</cite>
</div></section>
<section class="cta"><div class="wrap"><div class="cta-box">
  <div><h2>Ready to get started with ${name}?</h2><p>Reach out today. We usually reply within a few hours.</p></div>
  <a class="btn">${esc(ctaLabel)}</a>
</div></div></section>
<footer><div class="wrap">
  <div class="foot">
    <div><div class="brand" style="margin-bottom:14px"><span class="dot"></span>${name}</div><p style="max-width:340px">${esc(brand.tagline)}</p></div>
    <div><h4>Explore</h4>${nav.map((n) => `<a>${esc(n)}</a>`).join('')}</div>
    <div><h4>Contact</h4>${contactLines}</div>
  </div>
  <div class="copy"><span>© ${new Date().getFullYear()} ${name}. All rights reserved.</span><span>Privacy · Terms</span></div>
</div></footer>
</body></html>`;
  }

  window.Mockup = { build: buildMockup, themes: THEMES };
})();
