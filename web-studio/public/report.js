// Renders a full audit report (score, categories, priorities, redesign
// preview, detailed checks) into a container. Used by the admin dashboard.
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tone = (n) => (n >= 80 ? 'good' : n >= 55 ? 'ok' : 'bad');
  const toneColor = (n) => (n >= 80 ? 'var(--pass)' : n >= 55 ? 'var(--warn)' : 'var(--fail)');

  function verdict(n) {
    if (n >= 90) return 'Excellent. The site is in great shape, with a few polish opportunities.';
    if (n >= 80) return 'Good foundation, with some quick wins that could bring in more customers.';
    if (n >= 65) return 'Decent, but several issues are likely costing visitors and leads.';
    if (n >= 50) return 'Needs work. Visitors and search engines are running into real problems.';
    return 'This website is likely losing customers. A rebuild would make a big difference.';
  }

  // Kinder wording for the customer's own page.
  function verdictForYou(n) {
    if (n >= 90) return 'Your site is in great shape. Just a few small touches left.';
    if (n >= 80) return 'A good foundation, with a few quick fixes that could bring in more customers.';
    if (n >= 65) return 'A decent start. A handful of things are probably costing you visitors.';
    if (n >= 50) return 'There is real room to improve, and most of it is very fixable.';
    return 'Your site is holding you back a bit right now. The good news is that a fresh start fixes most of it.';
  }

  function probe(url, minW, minH) {
    return new Promise((resolve) => {
      const img = new Image();
      const t = setTimeout(() => resolve(false), 5000);
      img.onload = () => { clearTimeout(t); resolve(img.naturalWidth >= minW && img.naturalHeight >= minH); };
      img.onerror = () => { clearTimeout(t); resolve(false); };
      img.referrerPolicy = 'no-referrer';
      img.src = url;
    });
  }
  // Only use the site's images that actually load and are big enough
  async function verifyImages(brand) {
    const [logoOk, ...photoOk] = await Promise.all([
      brand.logo ? probe(brand.logo, 40, 16) : Promise.resolve(false),
      ...(brand.photos || []).map((u) => probe(u, 400, 260)),
    ]);
    return { ...brand, logo: logoOk ? brand.logo : null, photos: (brand.photos || []).filter((_, i) => photoOk[i]) };
  }

  function render(root, d, opts = {}) {
    const you = opts.audience === 'customer'; // wording for the business owner's own review page
    const issues = d.checks.filter((c) => c.status !== 'pass').length;
    const s = d.stats;
    const byId = Object.fromEntries(d.checks.map((c) => [c.id, c]));
    const circ = 2 * Math.PI * 52;
    // Customers see plain wording (report-plain.js); the dashboard keeps the technical version.
    const P = you && window.PLAIN ? window.PLAIN : null;
    const catLabel = (c) => (P && P.cats[c.key]) || c.label;
    const title = (c) => (P && P.checks[c.id] && P.checks[c.id].t) || c.title;
    const explain = (c) => {
      const p = P && P.checks[c.id];
      if (!p) return c.status === 'pass' ? c.detail : `${c.detail} ${c.fix || ''}`;
      return c.status === 'pass' ? p.ok : p.w;
    };
    const quick = P
      ? [
          [s.responseMs < 800 ? 'Quick' : s.responseMs < 1800 ? 'OK' : 'Slow', 'Loading speed'],
          [byId.viewport && byId.viewport.status === 'pass' ? 'Yes' : 'Not yet', 'Fits phone screens'],
          [issues, issues === 1 ? 'Thing to improve' : 'Things to improve'],
          [s.https ? 'Secure' : 'Not secure', 'Connection'],
        ]
      : null;

    root.innerHTML = `
      <div class="report-head">
        <div class="score-card">
          <div class="ring">
            <svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" class="ring-bg"/><circle cx="60" cy="60" r="52" class="ring-fg" style="stroke:${toneColor(d.overall)};stroke-dashoffset:${circ * (1 - d.overall / 100)}"/></svg>
            <div class="ring-text"><span>${d.overall}</span><small>/100</small></div>
          </div>
          <div>
            <span class="eyebrow">${P ? 'Your website checkup' : 'Website report'} · ${esc(new Date(d.analyzedAt).toLocaleDateString())}</span>
            <h2>${esc(d.brand.name || d.brand.domain)}</h2>
            <p class="verdict">${esc(you ? verdictForYou(d.overall) : verdict(d.overall))}</p>
            <a class="site-link" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer">${esc(d.url)} ↗</a>
          </div>
        </div>
        <div class="quick-stats">
          ${(quick || [
            [(s.responseMs / 1000).toFixed(2) + 's', 'Server response'],
            [Math.round(s.htmlBytes / 1024) + ' KB', 'Page HTML size'],
            [issues, issues === 1 ? 'Issue found' : 'Issues found'],
            [s.platform || (s.https ? 'Secure ✓' : 'Not secure'), s.platform ? 'Built with' : 'Connection'],
          ]).map(([v, l]) => `<div class="qs"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('')}
        </div>
      </div>

      <div class="cat-grid">
        ${d.categories.map((c) => `
          <div class="cat">
            <div class="cat-top"><h3>${esc(catLabel(c))}</h3><b class="${tone(c.score)}">${c.score}</b></div>
            <div class="bar"><i class="bg-${tone(c.score)}" style="width:${c.score}%"></i></div>
            <small>${c.passed} of ${c.total} ${P ? 'things look good' : 'checks passed'}</small>
          </div>`).join('')}
      </div>

      <div class="panel priorities">
        <h3>${P ? 'Where I would start' : 'Top things to fix'}</h3>
        <p class="muted">${you ? 'If I were you, I would start with these.' : 'The biggest wins for this business, worst first. Lead with these when you reply.'}</p>
        ${d.priorities.length
          ? `<ol>${d.priorities.map((id) => byId[id]).map((c) => `<li class="${c.status}"><div><b>${esc(title(c))}</b><span>${esc(P ? explain(c) : `${c.detail} ${c.fix}`)}</span></div></li>`).join('')}</ol>`
          : `<span class="none">${you ? 'No major issues found. The biggest gains now would come from a fresher design and sharper wording.' : 'No major issues found. Pitch fresher design and copy instead.'}</span>`}
      </div>

      <div class="preview-block">
        <div class="preview-head">
          <div>
            <span class="eyebrow">Redesign concept</span>
            <h2>${you ? 'What your new site could look like' : 'What their new site could look like'}</h2>
            <p class="muted">${you ? 'A quick concept built from your own name, colors, photos and services: a starting point for ideas, not a finished design.' : 'Built from their own name, colors, photos and services. Open it full-size to screenshot it for your reply.'}</p>
          </div>
          <div class="preview-controls">
            <div class="seg" role="tablist" aria-label="Design style">
              <button role="tab" data-style="modern" aria-selected="true">Modern</button>
              <button role="tab" data-style="bold" aria-selected="false">Bold</button>
              <button role="tab" data-style="classic" aria-selected="false">Classic</button>
            </div>
            <div class="seg" aria-label="Device">
              <button data-device="desktop" aria-pressed="true" title="Desktop view"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg></button>
              <button data-device="mobile" aria-pressed="false" title="Phone view"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/></svg></button>
            </div>
          </div>
        </div>
        <div class="device-stage">
          <div class="browser">
            <div class="browser-bar"><span></span><span></span><span></span><div class="browser-url">${esc(d.brand.domain)}</div></div>
            <div class="frame-box"><iframe title="Redesign concept" sandbox="allow-same-origin"></iframe></div>
          </div>
        </div>
        <div class="preview-foot"><button class="btn btn-ghost open-full">Open full-size concept ↗</button></div>
      </div>

      <div class="details">
        <div class="details-head">
          <h2>${P ? 'Everything I checked' : 'Full breakdown'}</h2>
          <div class="seg small filter">
            <button data-filter="all" aria-pressed="false">All</button>
            <button data-filter="issues" aria-pressed="true">Issues only</button>
          </div>
        </div>
        ${d.categories.map((cat) => `
          <div class="cat-block">
            <h3><span>${esc(catLabel(cat))}</span><span class="${tone(cat.score)}">${cat.score}/100</span></h3>
            ${d.checks.filter((c) => c.category === cat.key).map((c) => `
              <div class="check ${c.status}">
                <span class="st">${c.status === 'pass' ? '✓' : c.status === 'warn' ? '!' : '✕'}</span>
                <div>
                  <h4>${esc(title(c))}</h4>
                  ${P ? `<p>${esc(explain(c))}</p>` : `<p>${esc(c.detail)}</p>
                  ${c.fix ? `<div class="fix"><b>How to fix:</b> ${esc(c.fix)}</div>` : ''}`}
                </div>
              </div>`).join('')}
          </div>`).join('')}
      </div>`;

    const details = root.querySelector('.details');
    details.classList.add('issues-only');
    root.querySelector('.filter').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      root.querySelectorAll('.filter button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      details.classList.toggle('issues-only', b.dataset.filter === 'issues');
    });

    // Redesign preview
    let brand = d.brand;
    let style = 'modern';
    let device = 'desktop';
    const frame = root.querySelector('iframe');
    const box = root.querySelector('.frame-box');
    const browser = root.querySelector('.browser');
    const draw = () => { frame.srcdoc = window.Mockup.build(brand, style); fit(); };
    const fit = () => {
      if (!root.isConnected) return window.removeEventListener('resize', fit);
      if (device === 'desktop') {
        const scale = box.clientWidth / 1280 || 1;
        Object.assign(frame.style, { width: '1280px', transform: `scale(${scale})`, height: box.clientHeight / scale + 'px' });
      } else {
        Object.assign(frame.style, { width: '100%', transform: 'none', height: '100%' });
      }
    };
    root.querySelector('[aria-label="Design style"]').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      style = b.dataset.style;
      root.querySelectorAll('[data-style]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
      draw();
    });
    root.querySelector('[aria-label="Device"]').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      device = b.dataset.device;
      root.querySelectorAll('[data-device]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      browser.classList.toggle('mobile', device === 'mobile');
      setTimeout(fit, 20);
      setTimeout(fit, 420);
    });
    root.querySelector('.open-full').addEventListener('click', () => {
      const blob = new Blob([window.Mockup.build(brand, style)], { type: 'text/html' });
      window.open(URL.createObjectURL(blob), '_blank', 'noopener');
    });
    window.addEventListener('resize', fit);
    draw();
    verifyImages(d.brand).then((b) => {
      if (!root.isConnected) return;
      brand = b;
      draw();
    });
  }

  window.Report = { render, verdict };
})();
