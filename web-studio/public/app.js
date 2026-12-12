(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tone = (n) => (n >= 80 ? 'good' : n >= 55 ? 'ok' : 'bad');
  const toneColor = (n) => (n >= 80 ? 'var(--pass)' : n >= 55 ? 'var(--warn)' : 'var(--fail)');

  $('#year').textContent = new Date().getFullYear();

  const form = $('#auditForm');
  const input = $('#urlInput');
  const btn = $('#auditBtn');
  const errorEl = $('#formError');
  const loading = $('#loading');
  const results = $('#results');

  let report = null;
  let style = 'modern';
  let device = 'desktop';
  let stepTimer = null;

  // ---------------------------------------------------------------- audit flow
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = input.value.trim();
    if (!url) return showError('Enter your website address to get started.');
    errorEl.hidden = true;
    btn.disabled = true;
    btn.firstChild.textContent = 'Analyzing… ';
    results.hidden = true;
    loading.hidden = false;
    startSteps();
    loading.scrollIntoView({ behavior: 'smooth', block: 'center' });

    try {
      const started = Date.now();
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const data = await res.json().catch(() => ({ error: 'Unexpected response from the server.' }));
      if (!res.ok) throw new Error(data.error || 'Something went wrong.');
      // Let the step animation finish so the result feels considered, not abrupt
      const wait = Math.max(0, 2600 - (Date.now() - started));
      await new Promise((r) => setTimeout(r, wait));
      finishSteps();
      await new Promise((r) => setTimeout(r, 350));
      report = data;
      render(data);
      history.replaceState(null, '', '?site=' + encodeURIComponent(data.brand.domain));
    } catch (err) {
      loading.hidden = true;
      showError(err.message || 'We could not analyze that site.');
      document.getElementById('audit').scrollIntoView({ behavior: 'smooth' });
    } finally {
      stopSteps();
      btn.disabled = false;
      btn.firstChild.textContent = 'Analyze my site ';
    }
  });

  function showError(msg) {
    errorEl.textContent = msg;
    errorEl.hidden = false;
  }

  function startSteps() {
    const items = $$('#steps li');
    items.forEach((li) => (li.className = ''));
    let i = 0;
    items[0].className = 'active';
    stepTimer = setInterval(() => {
      if (i < items.length - 1) {
        items[i].className = 'done';
        i++;
        items[i].className = 'active';
      }
    }, 650);
  }
  function finishSteps() {
    $$('#steps li').forEach((li) => (li.className = 'done'));
  }
  function stopSteps() {
    clearInterval(stepTimer);
  }

  // ---------------------------------------------------------------- render
  function render(d) {
    loading.hidden = true;
    results.hidden = false;

    $('#siteName').textContent = d.brand.name || d.brand.domain;
    $('#siteLink').textContent = d.url;
    $('#siteLink').href = d.url;
    $('#verdict').textContent = verdict(d.overall);
    $('#auditScore').value = d.overall;
    $('#contactWebsite').value = d.url;

    // score ring (animated)
    const fg = $('#ringFg');
    const circ = 2 * Math.PI * 52;
    fg.style.stroke = toneColor(d.overall);
    fg.style.strokeDashoffset = circ;
    requestAnimationFrame(() => requestAnimationFrame(() => (fg.style.strokeDashoffset = circ * (1 - d.overall / 100))));
    countUp($('#scoreNum'), d.overall);

    // quick stats
    const s = d.stats;
    const issues = d.checks.filter((c) => c.status !== 'pass').length;
    $('#quickStats').innerHTML = [
      [(s.responseMs / 1000).toFixed(2) + 's', 'Server response'],
      [Math.round(s.htmlBytes / 1024) + ' KB', 'Page HTML size'],
      [issues, issues === 1 ? 'Issue found' : 'Issues found'],
      [s.platform || (s.https ? 'Secure ✓' : 'Not secure'), s.platform ? 'Built with' : 'Connection'],
    ].map(([v, l]) => `<div class="qs"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('');

    // categories
    $('#catGrid').innerHTML = d.categories.map((c) => `
      <a class="cat" href="#cat-${c.key}">
        <div class="cat-top"><h3>${esc(c.label)}</h3><b class="${tone(c.score)}">${c.score}</b></div>
        <div class="bar"><i class="bg-${tone(c.score)}" data-w="${c.score}"></i></div>
        <small>${c.passed} of ${c.total} checks passed</small>
      </a>`).join('');
    requestAnimationFrame(() => requestAnimationFrame(() => $$('#catGrid .bar i').forEach((i) => (i.style.width = i.dataset.w + '%'))));

    // priorities
    const byId = Object.fromEntries(d.checks.map((c) => [c.id, c]));
    $('#priorityList').innerHTML = d.priorities.length
      ? d.priorities.map((id) => byId[id]).map((c) => `<li class="${c.status}"><div><b>${esc(c.title)}</b><span>${esc(c.fix)}</span></div></li>`).join('')
      : '<span class="none">Impressive: no major issues found. A redesign could still lift conversions with fresher design and copy.</span>';

    // details
    $('#detailList').innerHTML = d.categories.map((cat) => {
      const list = d.checks.filter((c) => c.category === cat.key);
      return `<div class="cat-block" id="cat-${cat.key}">
        <h3><span>${esc(cat.label)}</span><span class="${tone(cat.score)}">${cat.score}/100</span></h3>
        ${list.map((c) => `
          <div class="check ${c.status}">
            <span class="st">${c.status === 'pass' ? '✓' : c.status === 'warn' ? '!' : '✕'}</span>
            <div>
              <h4>${esc(c.title)}</h4>
              <p>${esc(c.detail)}</p>
              ${c.fix ? `<div class="fix"><b>How to fix:</b> ${esc(c.fix)}</div>` : ''}
            </div>
          </div>`).join('')}
      </div>`;
    }).join('');

    // preview: only use the site's images that actually load and are big enough
    $('#browserUrl').textContent = d.brand.domain;
    renderMockup();
    verifyImages(d.brand).then((brand) => {
      if (report !== d) return;
      report = { ...d, brand };
      renderMockup();
    });
    setTimeout(() => results.scrollIntoView({ behavior: 'smooth' }), 50);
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
  async function verifyImages(brand) {
    const [logoOk, ...photoOk] = await Promise.all([
      brand.logo ? probe(brand.logo, 40, 16) : Promise.resolve(false),
      ...(brand.photos || []).map((u) => probe(u, 400, 260)),
    ]);
    return { ...brand, logo: logoOk ? brand.logo : null, photos: (brand.photos || []).filter((_, i) => photoOk[i]) };
  }

  function verdict(n) {
    if (n >= 90) return 'Excellent. Your site is in great shape, with a few polish opportunities.';
    if (n >= 80) return 'Good foundation, with some quick wins that could bring in more customers.';
    if (n >= 65) return 'Decent, but several issues are likely costing you visitors and leads.';
    if (n >= 50) return 'Needs work. Visitors and search engines are running into real problems.';
    return 'Your website is likely losing you customers. A rebuild would make a big difference.';
  }

  function countUp(el, to) {
    const start = performance.now();
    const dur = 1100;
    (function tick(now) {
      const p = Math.min(1, (now - start) / dur);
      el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(tick);
    })(start);
  }

  // ---------------------------------------------------------------- mockup preview
  const frame = $('#mockFrame');
  const frameBox = $('#frameBox');
  const browser = $('#browser');

  function renderMockup() {
    if (!report) return;
    frame.srcdoc = window.Mockup.build(report.brand, style);
    fitFrame();
  }

  function fitFrame() {
    if (device === 'desktop') {
      const scale = frameBox.clientWidth / 1280;
      frame.style.width = '1280px';
      frame.style.transform = `scale(${scale})`;
      frame.style.height = frameBox.clientHeight / scale + 'px';
    } else {
      frame.style.width = '100%';
      frame.style.transform = 'none';
      frame.style.height = '100%';
    }
  }
  window.addEventListener('resize', fitFrame);

  $('#styleTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    style = b.dataset.style;
    $$('#styleTabs button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    renderMockup();
  });

  $('#deviceTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    device = b.dataset.device;
    $$('#deviceTabs button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    browser.classList.toggle('mobile', device === 'mobile');
    setTimeout(fitFrame, 20);
    setTimeout(fitFrame, 420);
  });

  $('#openFull').addEventListener('click', () => {
    if (!report) return;
    const blob = new Blob([window.Mockup.build(report.brand, style)], { type: 'text/html' });
    window.open(URL.createObjectURL(blob), '_blank', 'noopener');
  });

  $('#filterTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    $$('#filterTabs button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    $('.details').classList.toggle('issues-only', b.dataset.filter === 'issues');
  });

  $('#againBtn').addEventListener('click', () => {
    input.value = '';
    document.getElementById('audit').scrollIntoView({ behavior: 'smooth' });
    setTimeout(() => input.focus(), 500);
  });

  // Pre-fill the contact message when coming from the report or preview
  ['#ctaFromReport', '#ctaFromPreview'].forEach((sel) =>
    $(sel).addEventListener('click', () => {
      const msg = $('#contactForm textarea');
      if (report && !msg.value) {
        msg.value = `I ran the free audit on ${report.brand.domain} (score ${report.overall}/100) and liked the ${style} redesign preview. I'd like to talk about a new website.`;
      }
    })
  );
  $$('[data-plan]').forEach((a) =>
    a.addEventListener('click', () => {
      const sel = $('#budgetSelect');
      const opt = [...sel.options].find((o) => o.text.startsWith(a.dataset.plan));
      if (opt) sel.value = opt.value || opt.text;
    })
  );

  // ---------------------------------------------------------------- contact form
  $('#contactForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const status = $('#contactStatus');
    const data = Object.fromEntries(new FormData(f));
    if (!data.name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
      status.className = 'form-status err';
      status.textContent = 'Please add your name and a valid email.';
      return;
    }
    const submit = f.querySelector('button[type=submit]');
    submit.disabled = true;
    status.className = 'form-status';
    status.textContent = 'Sending…';
    try {
      const res = await fetch('/api/contact', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || 'Could not send. Please try again.');
      f.reset();
      status.className = 'form-status ok';
      status.textContent = "Thanks! We'll be in touch within one business day.";
    } catch (err) {
      status.className = 'form-status err';
      status.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  });

  // Support shareable links: /?site=example.com runs the audit automatically
  const shared = new URLSearchParams(location.search).get('site');
  if (shared) {
    input.value = shared;
    form.requestSubmit();
  }
})();
