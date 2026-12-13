(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  $('#year').textContent = new Date().getFullYear();

  const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e || '');
  const looksLikeUrl = (u) => /^(https?:\/\/)?([^\s/]+\.[a-z]{2,}|localhost|[\d.]+)(:\d+)?([/?#]\S*)?$/i.test(u.trim());

  async function postLead(data) {
    const res = await fetch('/api/lead', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'Something went wrong. Please try again.');
  }

  // ---------------------------------------------------------------- hero: 2-step review request
  const form = $('#reviewForm');
  const url = $('#urlInput');
  const step1 = $('#step1'), step2 = $('#step2'), step3 = $('#step3');
  const errorEl = $('#formError');
  let hasSite = true;

  function showError(msg) {
    errorEl.textContent = msg;
    errorEl.hidden = false;
  }
  function goStep2() {
    errorEl.hidden = true;
    step1.hidden = true;
    step2.hidden = false;
    $('#step2Title').textContent = hasSite ? 'Where should I send your ideas?' : "Tell me about your business and I'll be in touch";
    $('#step2Site').textContent = hasSite ? 'Free review of ' + url.value.trim().replace(/^https?:\/\//i, '').replace(/\/$/, '') : '';
    if (!hasSite) form.querySelector('input[value="Brand-new website"]').checked = true;
    setTimeout(() => form.elements.name.focus(), 50);
  }

  $('#nextBtn').addEventListener('click', () => {
    const v = url.value.trim();
    if (!v || !looksLikeUrl(v)) {
      $('#urlError').hidden = false;
      step1.querySelector('.audit-form').classList.add('invalid');
      url.focus();
      return shake();
    }
    hasSite = true;
    goStep2();
  });
  url.addEventListener('input', () => {
    step1.querySelector('.audit-form').classList.remove('invalid');
    $('#urlError').hidden = true;
  });
  url.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('#nextBtn').click();
    }
  });
  $('#noSiteBtn').addEventListener('click', () => {
    hasSite = false;
    url.value = '';
    goStep2();
  });
  $('#backBtn').addEventListener('click', () => {
    step2.hidden = true;
    step1.hidden = false;
    url.focus();
  });
  function shake() {
    const card = $('#requestCard');
    card.classList.remove('shake');
    void card.offsetWidth;
    card.classList.add('shake');
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (step2.hidden) return $('#nextBtn').click();
    const data = Object.fromEntries(new FormData(form));
    if (!hasSite) data.website = '';
    if (!data.name.trim()) return showError('Please add your name.');
    if (!emailOk(data.email)) return showError('Please add a valid email so I can send you your review.');
    data.source = 'review';
    const btn = form.querySelector('.submit');
    btn.disabled = true;
    btn.textContent = 'Sending…';
    errorEl.hidden = true;
    try {
      await postLead(data);
      const first = data.name.trim().split(/\s+/)[0];
      $('#doneTitle').textContent = `Thanks, ${first}! Your request is in.`;
      $('#doneText').textContent = hasSite
        ? `I'll personally go through ${data.website.replace(/^https?:\/\//i, '').replace(/\/$/, '')} and email you ideas and a redesign concept at ${data.email} within 1 business day.`
        : `I'll email you at ${data.email} within 1 business day to talk about your new website.`;
      step2.hidden = true;
      step3.hidden = false;
      $('#requestCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (err) {
      showError(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Send my free review request';
    }
  });

  // Links like /?site=example.com pre-fill the website box
  const shared = new URLSearchParams(location.search).get('site');
  if (shared) {
    url.value = shared;
    $('#contactWebsite').value = shared;
  }

  // ---------------------------------------------------------------- pricing buttons pre-select a budget
  $$('[data-plan]').forEach((a) =>
    a.addEventListener('click', () => {
      const sel = $('#budgetSelect');
      const want = a.dataset.plan + ' (';
      const opt = [...sel.options].find((o) => o.text.startsWith(want));
      if (opt) sel.value = opt.value || opt.text;
    })
  );

  // ---------------------------------------------------------------- corner "Start here" button: hide it while the quote form is on screen
  const bubble = $('#chatBubble');
  if (bubble && 'IntersectionObserver' in window) {
    // Hide the corner button while the free review box (or the quote form) is already on screen
    const seen = new Set();
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => (e.isIntersecting ? seen.add(e.target) : seen.delete(e.target)));
      bubble.classList.toggle('is-hidden', seen.size > 0);
    }, { threshold: 0.25 });
    [$('#requestCard'), $('#contact')].forEach((el) => el && io.observe(el));
  }
  // "Free website review" buttons: scroll up and put the cursor in the address box
  document.querySelectorAll('[data-review-cta]').forEach((a) => a.addEventListener('click', (ev) => {
    const input = $('#urlInput');
    if (!input || $('#step1').hidden) return;
    ev.preventDefault();
    $('#review').scrollIntoView({ behavior: 'smooth' });
    setTimeout(() => input.focus({ preventScroll: true }), 450);
  }));

  // ---------------------------------------------------------------- client reviews (added and published from the dashboard)
  fetch('/api/reviews').then((r) => (r.ok ? r.json() : [])).then((list) => {
    if (!Array.isArray(list) || !list.length) return;
    const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
    $('#reviewGrid').append(...list.map((r) => {
      const card = el('figure', 'review-card');
      if (r.rating) card.append(el('div', 'stars', '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating)));
      card.append(el('blockquote', '', r.text));
      const cite = el('figcaption', '');
      cite.append(el('b', '', r.name));
      if (r.business) cite.append(el('span', '', r.business));
      card.append(cite);
      const meta = [];
      if (r.discounted) meta.push(el('span', 'review-note', 'Received a discounted website'));
      if (r.link && /^https?:\/\//i.test(r.link)) {
        const a = el('a', 'review-src', 'See it on ' + (r.source || 'the original site') + ' ↗');
        a.href = r.link; a.target = '_blank'; a.rel = 'noopener nofollow';
        meta.push(a);
      } else if (['Google', 'Facebook'].includes(r.source)) meta.push(el('span', 'review-src', r.source + ' review'));
      if (meta.length) { const m = el('div', 'review-meta'); m.append(...meta); card.append(m); }
      return card;
    }));
    $('#reviews').hidden = false;
  }).catch(() => {});

  // ---------------------------------------------------------------- about photo: shows public/about-photo.jpg once it exists
  const photo = $('#aboutPhoto');
  if (photo) {
    const img = new Image();
    img.onload = () => { photo.style.backgroundImage = `url(${img.src})`; photo.classList.add('has-photo'); };
    img.src = 'about-photo.jpg';
  }

  // ---------------------------------------------------------------- bottom contact form
  $('#contactForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const status = $('#contactStatus');
    const data = Object.fromEntries(new FormData(f));
    if (!data.name || !emailOk(data.email)) {
      status.className = 'form-status err';
      status.textContent = 'Please add your name and a valid email.';
      return;
    }
    const submit = f.querySelector('button[type=submit]');
    submit.disabled = true;
    status.className = 'form-status';
    status.textContent = 'Sending…';
    try {
      await postLead(data);
      f.reset();
      status.className = 'form-status ok';
      status.textContent = "Thanks! I'll be in touch within one business day to talk about your quote.";
    } catch (err) {
      status.className = 'form-status err';
      status.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  });
})();
