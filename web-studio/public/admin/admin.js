(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tone = (n) => (n >= 80 ? 'good' : n >= 55 ? 'ok' : 'bad');
  const domainOf = (u) => String(u || '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/.*$/, '');
  const money = (n) => '$' + Number(n).toLocaleString('en-US');
  const STATUSES = [['new', 'New'], ['reviewing', 'Reviewing'], ['replied', 'Replied'], ['won', 'Won'], ['lost', 'Lost']];
  const LINK = '{{REVIEW_LINK}}';

  let config = { builds: [], aiReady: false, emailReady: false, siteUrl: location.origin };
  let leads = [];
  let filter = 'all';
  let selected = null;
  let pollTimer = null;

  // ---------------------------------------------------------------- api
  async function api(path, opts = {}) {
    const res = await fetch('/api/admin' + path, {
      ...opts,
      headers: opts.body ? { 'content-type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== '/login') {
      showLogin();
      throw new Error('Please log in.');
    }
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  // ---------------------------------------------------------------- auth
  function showLogin() {
    $('#app').hidden = true;
    $('#login').hidden = false;
    $('#loginForm').password.focus();
  }
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#loginError').textContent = '';
    try {
      await api('/login', { method: 'POST', body: { password: e.target.password.value } });
      e.target.reset();
      start();
    } catch (err) {
      $('#loginError').textContent = err.message;
    }
  });
  $('#logoutBtn').addEventListener('click', async () => {
    await api('/logout', { method: 'POST' }).catch(() => {});
    showLogin();
  });

  let started = false;
  async function start() {
    $('#login').hidden = true;
    $('#app').hidden = false;
    config = await api('/config').catch(() => config);
    renderSetup();
    await loadLeads();
    const id = location.hash.slice(1);
    if (id && leads.some((l) => l.id === id)) select(id);
    else if (id === 'reviews') showReviews();
    if (!started) setInterval(() => loadLeads().catch(() => {}), 30_000); // pick up new requests
    started = true;
  }

  function renderSetup() {
    const row = (ok, on, off) => `<li class="${ok ? 'ok' : 'off'}"><span>${ok ? '✓' : '!'}</span>${ok ? on : off}</li>`;
    const box = $('#setup');
    if (!box) return;
    box.innerHTML = `<h3>How your dashboard is set up</h3><ul>
      ${row(config.aiReady, 'Claude writes each reply for you', 'Replies use the built-in template. Add <code>ANTHROPIC_API_KEY</code> to have Claude write them.')}
      ${row(config.emailReady, 'You can send replies straight from here', 'Sending from here is off. Add <code>RESEND_API_KEY</code> and <code>MAIL_FROM</code>, or use "Open in my email app".')}
      ${row(config.notifyTo, `New-request alerts go to ${esc(config.notifyTo)}`, 'No request alerts yet. Add <code>BUSINESS_EMAIL</code> (or <code>NOTIFY_EMAIL</code>).')}
    </ul>`;
  }

  // ---------------------------------------------------------------- list
  async function loadLeads() {
    const fresh = await api('/leads');
    // keep the same objects for leads already on screen
    const byId = Object.fromEntries(leads.map((l) => [l.id, l]));
    leads = fresh.map((f) => (byId[f.id] ? Object.assign(byId[f.id], f) : f));
    renderList();
  }

  function draftPill(l) {
    if (l.sent) return '<span class="flow-pill sent">Sent</span>';
    const d = l.draft || {};
    if (d.status === 'done') return '<span class="flow-pill ready">Ready to send</span>';
    if (d.status === 'running' || d.status === 'queued') return '<span class="flow-pill working">Writing…</span>';
    if (d.status === 'error') return '<span class="flow-pill none">Needs a draft</span>';
    return '';
  }

  function renderList() {
    const counts = Object.fromEntries(STATUSES.map(([k]) => [k, leads.filter((l) => l.status === k).length]));
    $('#filters').innerHTML = [['all', 'All', leads.length], ...STATUSES.map(([k, l]) => [k, l, counts[k]])]
      .map(([k, label, n]) => `<button data-f="${k}" aria-pressed="${filter === k}">${label}<i>${n}</i></button>`).join('');
    const won = leads.filter((l) => l.status === 'won');
    const open = leads.filter((l) => !['won', 'lost'].includes(l.status) && (l.quote || l.monthly));
    const sum = (a, k) => a.reduce((t, l) => t + (l[k] || 0), 0);
    $('#pipeline').innerHTML =
      `<div><span>Monthly income</span><b>${money(sum(won, 'monthly'))}</b><small>per month</small></div>` +
      `<div><span>Starter fees</span><b>${money(sum(won, 'quote'))}</b><small>won so far</small></div>` +
      `<div><span>Waiting</span><b>${money(sum(open, 'monthly'))}/mo</b><small>${open.length} quote${open.length === 1 ? '' : 's'}${sum(open, 'quote') ? ' + ' + money(sum(open, 'quote')) + ' in fees' : ''}</small></div>`;
    const shown = filter === 'all' ? leads : leads.filter((l) => l.status === filter);
    $('#leadList').innerHTML = shown.length
      ? shown.map((l) => {
          const a = l.audit;
          const badge = !l.website ? '<span class="score-badge none">No site</span>'
            : a?.status === 'done' ? `<span class="score-badge ${tone(a.score)}">${a.score}</span>`
            : a?.status === 'error' ? '<span class="score-badge none">Audit failed</span>'
            : '<span class="score-badge none">Auditing…</span>';
          const price = [l.monthly && money(l.monthly) + '/mo', l.quote && money(l.quote) + ' fee'].filter(Boolean).join(' + ');
          return `<button class="lead ${l.id === selected ? 'active' : ''}" data-id="${l.id}">
            <b>${l.status === 'new' ? '<span class="dot"></span>' : ''}${esc(l.business || l.name)}</b>
            <span class="when">${timeAgo(l.at)}</span>
            <span class="site">${esc(l.website ? domainOf(l.website) : l.email)}</span>
            <span class="meta">${badge}${draftPill(l)}${l.source === 'quote' ? '<span class="src-pill">Quote</span>' : ''}${price ? `<span class="price-pill">${price}</span>` : ''}<span class="status-pill ${l.status}">${esc(l.status)}</span></span>
          </button>`;
        }).join('')
      : `<div class="list-empty">${leads.length ? 'Nothing here.' : 'No requests yet. When someone fills out a form on your website, it shows up here with the audit done and your reply already written.'}</div>`;
  }

  $('#filters').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    filter = b.dataset.f;
    renderList();
  });
  $('#leadList').addEventListener('click', (e) => {
    const b = e.target.closest('.lead');
    if (b) select(b.dataset.id);
  });

  $('#exportBtn').addEventListener('click', () => {
    const cols = ['at', 'name', 'email', 'phone', 'business', 'website', 'score', 'need', 'budget', 'timeline', 'status', 'quote', 'monthly', 'notes'];
    const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = leads.map((l) => cols.map((c) => cell(c === 'score' ? l.audit?.score : l[c])).join(','));
    const blob = new Blob([[cols.join(','), ...rows].join('\n')], { type: 'text/csv' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `requests-${new Date().toLocaleDateString('en-CA')}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  function timeAgo(iso) {
    const s = (Date.now() - new Date(iso)) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    if (s < 7 * 86400) return Math.floor(s / 86400) + 'd ago';
    return new Date(iso).toLocaleDateString();
  }

  // ---------------------------------------------------------------- detail
  async function select(id) {
    selected = id;
    clearTimeout(pollTimer);
    history.replaceState(null, '', '#' + id);
    renderList();
    const lead = leads.find((l) => l.id === id);
    if (!lead) return;
    if (lead.status === 'new') {
      lead.status = 'reviewing'; // opening a request marks it as being reviewed
      updateLead(lead, { status: 'reviewing' }).catch(() => {});
    }
    const detail = $('#detail');
    detail.innerHTML = leadHtml(lead);
    detail.scrollTop = 0;
    window.scrollTo(0, 0);
    wireLead(lead);
    renderReply(lead);
    loadAudit(lead);
  }

  const reviewLink = (l) => `${config.siteUrl}/r/${l.reviewToken}`;

  function leadHtml(l) {
    const phoneHref = l.phone ? 'tel:' + l.phone.replace(/[^\d+]/g, '') : '';
    const siteHref = l.website ? (/^https?:\/\//i.test(l.website) ? l.website : 'https://' + l.website) : '';
    return `
      <div class="lead-head">
        <div>
          <h1>${esc(l.name)}</h1>
          <p class="sub">${l.business ? esc(l.business) + ' · ' : ''}Requested ${esc(new Date(l.at).toLocaleString())}${l.source === 'quote' ? ' · via the quote form' : l.source === 'contact' ? ' · via contact form' : ''}</p>
        </div>
        <div class="lead-actions">
          <select id="statusSel" aria-label="Status">${STATUSES.map(([k, t]) => `<option value="${k}" ${l.status === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
          <button class="btn btn-danger btn-sm" id="deleteBtn">Delete</button>
        </div>
      </div>

      <div class="info reply" id="replyCard"></div>

      <div class="info-grid">
        <div class="info">
          <h3>Contact</h3>
          <dl>
            <dt>Email</dt><dd><a href="mailto:${esc(l.email)}">${esc(l.email)}</a></dd>
            ${l.phone ? `<dt>Phone</dt><dd><a href="${esc(phoneHref)}">${esc(l.phone)}</a></dd>` : ''}
            <dt>Website</dt><dd>${l.website ? `<a href="${esc(siteHref)}" target="_blank" rel="noopener noreferrer">${esc(domainOf(l.website))} ↗</a>` : "Doesn't have one yet"}</dd>
            ${l.need ? `<dt>Looking for</dt><dd>${esc(l.need)}</dd>` : ''}
            ${l.budget ? `<dt>Package</dt><dd>${esc(l.budget)}</dd>` : ''}
            ${l.timeline ? `<dt>Timeline</dt><dd>${esc(l.timeline)}</dd>` : ''}
          </dl>
          ${l.message ? `<div class="message">${esc(l.message)}</div>` : ''}
        </div>
        <div class="info">
          <h3>The deal <span class="saved" id="priceSaved">Saved ✓</span></h3>
          <div class="deal-fields">
            <label>Monthly<span class="price-field"><span>$</span><input id="monthlyInput" type="number" min="0" step="1" inputmode="numeric" placeholder="0" value="${l.monthly ?? ''}"><span>/mo</span></span></label>
            <label>Starter fee<span class="price-field"><span>$</span><input id="quoteInput" type="number" min="0" step="1" inputmode="numeric" placeholder="0" value="${l.quote ?? ''}"></span></label>
          </div>
          <p class="hint">Fill in what you quoted. Set the status to <b>Won</b> when they say yes, and it counts toward your totals.</p>
          <h3>Your notes <span class="saved" id="savedMark">Saved ✓</span></h3>
          <textarea id="notes" rows="5" placeholder="Private notes: call outcome, follow-up date…">${esc(l.notes)}</textarea>
        </div>
      </div>

      <div id="auditArea"></div>`;
  }

  function wireLead(lead) {
    $('#statusSel').addEventListener('change', (e) => updateLead(lead, { status: e.target.value }));
    let t;
    $('#notes').addEventListener('input', (e) => {
      clearTimeout(t);
      t = setTimeout(() => updateLead(lead, { notes: e.target.value }).then(() => flashSaved()), 600);
    });
    for (const [sel, key] of [['#quoteInput', 'quote'], ['#monthlyInput', 'monthly']]) {
      let tq;
      $(sel).addEventListener('input', (e) => {
        clearTimeout(tq);
        tq = setTimeout(() => updateLead(lead, { [key]: e.target.value === '' ? null : Number(e.target.value) })
          .then(() => { renderList(); flashSaved('#priceSaved'); }).catch((err) => alert(err.message)), 600);
      });
    }
    $('#deleteBtn').addEventListener('click', async () => {
      if (!confirm(`Delete the request from ${lead.name}? This can't be undone.`)) return;
      await api('/leads/' + lead.id, { method: 'DELETE' });
      selected = null;
      history.replaceState(null, '', '#');
      $('#detail').innerHTML = '<div class="empty"><div class="empty-icon">🗑️</div><h2>Request deleted</h2></div>';
      leads = leads.filter((l) => l.id !== lead.id);
      renderList();
    });
  }

  function flashSaved(sel = '#savedMark') {
    const m = $(sel);
    if (!m) return;
    m.classList.add('show');
    setTimeout(() => m.classList.remove('show'), 1200);
  }

  async function updateLead(lead, patch) {
    const updated = await api('/leads/' + lead.id, { method: 'PATCH', body: patch });
    Object.assign(lead, updated);
    if (patch.status) renderList();
  }

  // ---------------------------------------------------------------- the reply (drafted automatically)
  function poll(lead) {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(async () => {
      if (selected !== lead.id) return;
      const before = `${lead.draft?.status}|${lead.audit?.status}`;
      await loadLeads().catch(() => {});
      if (selected !== lead.id) return;
      if (`${lead.draft?.status}|${lead.audit?.status}` !== before) {
        renderReply(lead);
        loadAudit(lead);
      } else {
        poll(lead);
      }
    }, 3000);
  }

  function renderReply(lead) {
    const card = $('#replyCard');
    if (!card) return;
    const d = lead.draft || {};
    if (!d.status || d.status === 'queued' || d.status === 'running') {
      const what = lead.audit && lead.audit.status !== 'done' && lead.audit.status !== 'error' ? `Auditing ${esc(domainOf(lead.website))}` : (d.by === 'claude' || config.aiReady ? 'Claude is writing your reply' : 'Writing your reply');
      card.innerHTML = `<div class="audit-state slim"><div class="spinner"></div><h3>${what}…</h3><p>Usually under a minute. You can leave this page; it'll be ready when you come back.</p></div>`;
      poll(lead);
      return;
    }
    if (d.status === 'error') {
      card.innerHTML = `<div class="audit-state slim"><h3>No draft yet</h3><p>${esc(d.error || 'Something went wrong.')}</p><button class="btn btn-primary" id="redraftBtn">Write a new draft</button></div>`;
      $('#redraftBtn').addEventListener('click', () => redraft(lead));
      return;
    }
    const hasReview = lead.audit?.status === 'done';
    const body = (d.body || '').split(LINK).join(reviewLink(lead));
    const pkg = config.builds.find((b) => b.id === d.package);
    const sent = lead.sent ? `<div class="sent-banner">✓ Sent ${esc(new Date(lead.sent.at).toLocaleString())}${lead.shared ? '. Their review page is live.' : ''}</div>` : '';
    card.innerHTML = `
      ${sent}
      <div class="reply-head">
        <div>
          <h2 class="reply-title">Your reply <span class="by-pill ${d.by}">${d.by === 'claude' ? 'Written by Claude' : 'Template'}</span>${d.edited ? ' <span class="by-pill edited">Edited</span>' : ''}<span class="saved" id="draftSaved">Saved ✓</span></h2>
          <p class="hint">To: ${esc(lead.name)} &lt;${esc(lead.email)}&gt;. Read it over, change anything you like, then send.</p>
        </div>
      </div>
      ${d.note ? `<p class="draft-note">${esc(d.note)}</p>` : ''}
      <div class="reply-grid">
        <div class="reply-main">
          <input id="replySubject" aria-label="Subject" value="${esc(d.subject)}">
          <textarea id="replyBody" aria-label="Email">${esc(body)}</textarea>
          <div class="reply-actions">
            ${config.emailReady ? `<button class="btn btn-primary" id="sendBtn">${lead.sent ? 'Send again' : 'Approve &amp; send'}</button>` : ''}
            <button class="btn ${config.emailReady ? 'btn-ghost' : 'btn-primary'}" id="emailBtn">Open in my email app</button>
            <button class="btn btn-ghost" id="copyBtn">Copy</button>
            <button class="btn btn-ghost" id="redraftBtn">${config.aiReady ? 'Rewrite with Claude' : 'Write a new draft'}</button>
          </div>
          <p class="form-status" id="sendStatus" role="status"></p>
        </div>
        <aside class="reply-side" aria-label="Plan and price">
          ${pkg ? `<div class="side-block"><h4>Recommended</h4>
            <p><b>${esc(pkg.id)}</b>, ${money(pkg.monthly)}/mo + ${money(pkg.setup)} starter fee</p>
            ${d.reason ? `<p class="muted small">${esc(d.reason)}</p>` : ''}
            <button class="btn btn-ghost btn-sm" id="usePriceBtn">Use as my quote</button></div>` : ''}
          ${d.checks?.length ? `<div class="side-block"><h4>Double-check before sending</h4><ul class="checklist">${d.checks.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></div>` : ''}
          ${hasReview ? `<div class="side-block"><h4>Their review page</h4>
            <p class="muted small">${lead.shared ? 'Live. They can open it from your email.' : 'Private until you send. The link in your email turns it on.'}</p>
            <a class="btn btn-ghost btn-sm" href="${esc(reviewLink(lead))}" target="_blank" rel="noopener">Preview it ↗</a></div>` : ''}
        </aside>
      </div>`;

    const subj = $('#replySubject'), area = $('#replyBody');
    let t;
    const save = () => {
      clearTimeout(t);
      t = setTimeout(() => updateLead(lead, { draft: { subject: subj.value, body: area.value } }).then(() => flashSaved('#draftSaved')).catch(() => {}), 700);
    };
    subj.addEventListener('input', save);
    area.addEventListener('input', save);

    $('#copyBtn').addEventListener('click', async () => {
      await navigator.clipboard.writeText(`Subject: ${subj.value}\n\n${area.value}`).catch(() => {});
      $('#copyBtn').textContent = 'Copied ✓';
      setTimeout(() => ($('#copyBtn') && ($('#copyBtn').textContent = 'Copy')), 1500);
    });
    $('#emailBtn').addEventListener('click', async () => {
      const patch = {};
      if (area.value.includes(`/r/${lead.reviewToken}`)) patch.shared = true; // their link needs to work
      if (['new', 'reviewing'].includes(lead.status)) patch.status = 'replied';
      if (Object.keys(patch).length) await updateLead(lead, patch).catch(() => {});
      $('#statusSel').value = lead.status;
      location.href = `mailto:${encodeURIComponent(lead.email)}?subject=${encodeURIComponent(subj.value)}&body=${encodeURIComponent(area.value)}`;
    });
    $('#redraftBtn').addEventListener('click', () => {
      if (d.edited && !confirm('Write a new draft? Your edits to this one will be replaced.')) return;
      redraft(lead);
    });
    $('#usePriceBtn')?.addEventListener('click', async () => {
      const patch = { monthly: pkg.monthly, quote: pkg.setup };
      await updateLead(lead, patch);
      $('#quoteInput').value = lead.quote ?? '';
      $('#monthlyInput').value = lead.monthly ?? '';
      renderList();
      flashSaved('#priceSaved');
    });
    $('#sendBtn')?.addEventListener('click', async () => {
      const status = $('#sendStatus');
      if (!confirm(`Send this email to ${lead.email} now?`)) return;
      const btn = $('#sendBtn');
      btn.disabled = true;
      status.className = 'form-status';
      status.textContent = 'Sending…';
      try {
        Object.assign(lead, await api('/leads/' + lead.id + '/send', { method: 'POST', body: { subject: subj.value, body: area.value } }));
        $('#statusSel').value = lead.status;
        renderList();
        renderReply(lead);
        $('#sendStatus').className = 'form-status ok';
        $('#sendStatus').textContent = `Sent to ${lead.email}.`;
      } catch (err) {
        status.className = 'form-status err';
        status.textContent = err.message;
        btn.disabled = false;
      }
    });
  }

  async function redraft(lead) {
    try {
      Object.assign(lead, await api('/leads/' + lead.id + '/draft', { method: 'POST' }));
    } catch (err) {
      alert(err.message);
    }
    lead.draft = { status: 'running', by: config.aiReady ? 'claude' : 'template' };
    renderList();
    renderReply(lead);
  }

  // ---------------------------------------------------------------- audit
  async function loadAudit(lead) {
    const area = $('#auditArea');
    if (!area || selected !== lead.id) return;
    if (!lead.website) {
      area.innerHTML = `<div class="audit-state"><h3>No website to audit</h3><p>${esc(lead.name)} doesn't have a website yet. This one's a brand-new build.</p></div>`;
      return;
    }
    const a = lead.audit || {};
    if (a.status === 'queued' || a.status === 'running') {
      area.innerHTML = `<div class="audit-state"><div class="spinner"></div><h3>Auditing ${esc(domainOf(lead.website))}…</h3><p>This usually takes 5–15 seconds.</p></div>`;
      poll(lead);
      return;
    }
    if (a.status === 'error' || !a.status) {
      area.innerHTML = `<div class="audit-state"><h3>The audit couldn't run</h3><p>${esc(a.error || 'No audit yet.')}</p>
        <button class="btn btn-primary" id="rerunBtn">Re-run audit</button></div>`;
      $('#rerunBtn').addEventListener('click', () => rerun(lead));
      return;
    }
    try {
      const report = await api('/leads/' + lead.id + '/audit');
      if (selected !== lead.id) return;
      area.innerHTML = `<div class="section-title"><h2>Website audit</h2><button class="btn btn-ghost btn-sm" id="rerunBtn">↻ Re-run audit</button></div><div id="reportRoot"></div>`;
      $('#rerunBtn').addEventListener('click', () => rerun(lead));
      window.Report.render($('#reportRoot'), report);
    } catch (err) {
      area.innerHTML = `<div class="audit-state"><h3>Couldn't load the audit</h3><p>${esc(err.message)}</p><button class="btn btn-primary" id="rerunBtn">Re-run audit</button></div>`;
      $('#rerunBtn').addEventListener('click', () => rerun(lead));
    }
  }

  async function rerun(lead) {
    lead.audit = { status: 'running' };
    loadAudit(lead);
    clearTimeout(pollTimer);
    try {
      Object.assign(lead, await api('/leads/' + lead.id + '/audit', { method: 'POST' }));
    } catch (err) {
      lead.audit = { status: 'error', error: err.message };
    }
    renderList();
    if (selected === lead.id) loadAudit(lead);
  }

  // ---------------------------------------------------------------- ad-hoc audit
  $('#quickAudit').addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = e.target.url.value.trim();
    if (!url) return;
    selected = null;
    clearTimeout(pollTimer);
    renderList();
    history.replaceState(null, '', '#');
    const detail = $('#detail');
    detail.innerHTML = `<div class="audit-state"><div class="spinner"></div><h3>Auditing ${esc(domainOf(url))}…</h3><p>This usually takes 5–15 seconds.</p></div>`;
    try {
      const report = await api('/analyze', { method: 'POST', body: { url } });
      detail.innerHTML = `<div class="lead-head"><div><h1>${esc(domainOf(report.url))}</h1><p class="sub">Quick audit (not saved). Useful for prospects you find yourself.</p></div></div><div id="reportRoot"></div>`;
      window.Report.render($('#reportRoot'), report);
    } catch (err) {
      detail.innerHTML = `<div class="audit-state"><h3>The audit couldn't run</h3><p>${esc(err.message)}</p></div>`;
    }
  });

  // ---------------------------------------------------------------- client reviews
  const SOURCES = ['Google', 'Facebook', 'Email', 'Text message', 'In person', 'Other'];
  async function showReviews(msg = '') {
    selected = null;
    clearTimeout(pollTimer);
    renderList();
    history.replaceState(null, '', '#reviews');
    const detail = $('#detail');
    let list = [];
    try { list = await api('/reviews'); } catch (err) { detail.innerHTML = `<div class="audit-state"><h3>${esc(err.message)}</h3></div>`; return; }
    detail.innerHTML = `
      <div class="lead-head"><div><h1>Reviews</h1><p class="sub">Reviews you publish show up on your homepage under "What clients say". The section stays hidden until there's at least one.</p></div></div>
      <div class="info-grid reviews-admin">
        <form class="info review-form" id="reviewForm">
          <h3>Add a review</h3>
          <p class="hint">Copy their words exactly as they wrote them. Only add real reviews from real clients.</p>
          <label>Their name<input name="name" required maxlength="80" placeholder="e.g. Sarah K."></label>
          <label>Their business <span class="opt">(optional)</span><input name="business" maxlength="100" placeholder="e.g. Middleville Bakery"></label>
          <label>What they wrote<textarea name="text" required rows="5" maxlength="1500"></textarea></label>
          <div class="deal-fields">
            <label>Stars <span class="opt">(optional)</span><select name="rating"><option value="">No stars</option>${[5, 4, 3, 2, 1].map((n) => `<option value="${n}">${n} star${n > 1 ? 's' : ''}</option>`).join('')}</select></label>
            <label>Where it came from<select name="source">${SOURCES.map((s) => `<option>${s}</option>`).join('')}</select></label>
          </div>
          <label>Link to the original <span class="opt">(optional, e.g. the Google review)</span><input name="link" type="url" maxlength="300" placeholder="https://"></label>
          <label class="check"><input type="checkbox" name="permission"><span>They said I can show this on my website</span></label>
          <label class="check"><input type="checkbox" name="discounted"><span>They got a discount or free work from me <span class="opt">(adds a short note, which the FTC requires)</span></span></label>
          <button class="btn btn-primary" type="submit">Add review</button>
          <p class="form-status" id="reviewStatus" role="status">${esc(msg)}</p>
        </form>
        <div class="info">
          <h3>Your reviews (${list.length})</h3>
          ${list.length ? `<div class="review-admin-list">${list.map((r) => `
            <div class="review-admin" data-id="${esc(r.id)}">
              <div class="review-admin-top">
                <b>${esc(r.name)}${r.business ? ` · <span>${esc(r.business)}</span>` : ''}</b>
                <span class="pill-state ${r.published ? 'on' : ''}">${r.published ? 'On your site' : r.permission ? 'Hidden' : 'Needs permission'}</span>
              </div>
              ${r.rating ? `<div class="stars">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</div>` : ''}
              <p>${esc(r.text)}</p>
              <p class="muted small">${esc(r.source || '')}${r.discounted ? ' · Discounted work' : ''}${r.link ? ` · <a href="${esc(r.link)}" target="_blank" rel="noopener">original ↗</a>` : ''}</p>
              <div class="review-admin-actions">
                ${r.permission ? `<button class="btn btn-ghost btn-sm" data-act="toggle">${r.published ? 'Hide from site' : 'Show on site'}</button>`
                  : `<button class="btn btn-ghost btn-sm" data-act="permit">They gave permission</button>`}
                <button class="link danger" data-act="delete">Delete</button>
              </div>
            </div>`).join('')}</div>`
          : '<p class="muted">No reviews yet. When a client sends you one, paste it in here.</p>'}
        </div>
      </div>`;

    $('#reviewForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const body = { name: f.name.value, business: f.business.value, text: f.text.value, rating: f.rating.value || null,
        source: f.source.value, link: f.link.value, permission: f.permission.checked, discounted: f.discounted.checked };
      try {
        const r = await api('/reviews', { method: 'POST', body });
        showReviews(r.published ? "Added. It's on your homepage now." : 'Saved. It will stay hidden until they say you can show it.');
      } catch (err) {
        $('#reviewStatus').textContent = err.message;
        $('#reviewStatus').className = 'form-status err';
      }
    });
    detail.querySelectorAll('.review-admin [data-act]').forEach((btn) => btn.addEventListener('click', async () => {
      const id = btn.closest('.review-admin').dataset.id;
      const r = list.find((x) => x.id === id);
      try {
        if (btn.dataset.act === 'delete') {
          if (!confirm(`Delete the review from ${r.name}?`)) return;
          await api('/reviews/' + id, { method: 'DELETE' });
        } else if (btn.dataset.act === 'permit') {
          await api('/reviews/' + id, { method: 'PATCH', body: { permission: true, published: true } });
        } else {
          await api('/reviews/' + id, { method: 'PATCH', body: { published: !r.published } });
        }
        showReviews();
      } catch (err) { alert(err.message); }
    }));
  }
  $('#reviewsBtn').addEventListener('click', () => showReviews());

  // ---------------------------------------------------------------- boot
  api('/me').then(start).catch(() => showLogin());
})();
