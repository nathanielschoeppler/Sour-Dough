(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tone = (n) => (n >= 80 ? 'good' : n >= 55 ? 'ok' : 'bad');
  const domainOf = (u) => String(u || '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/.*$/, '');
  const STATUSES = [['new', 'New'], ['reviewing', 'Reviewing'], ['replied', 'Replied'], ['won', 'Won'], ['lost', 'Lost']];
  const STUDIO = 'Thornapple Web Co.';
  // Keep these in step with the pricing section of the public site.
  const PACKAGES = { Starter: 1200, Growth: 2800, Premium: 5500 };
  const PAYMENT_TERMS = {
    Starter: 'half to get started and half when the site is ready, before it goes live',
    Growth: 'half to get started and half when the site is ready, before it goes live',
    Premium: '40% to get started, 30% when you approve the design, and 30% before launch',
  };
  const money = (n) => '$' + Number(n).toLocaleString('en-US');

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

  async function start() {
    $('#login').hidden = true;
    $('#app').hidden = false;
    await loadLeads();
    const id = location.hash.slice(1);
    if (id && leads.some((l) => l.id === id)) select(id);
    setInterval(() => loadLeads().catch(() => {}), 30_000); // pick up new requests
  }

  // ---------------------------------------------------------------- list
  async function loadLeads() {
    leads = await api('/leads');
    renderList();
  }

  function renderList() {
    const counts = Object.fromEntries(STATUSES.map(([k]) => [k, leads.filter((l) => l.status === k).length]));
    $('#filters').innerHTML = [['all', 'All', leads.length], ...STATUSES.map(([k, l]) => [k, l, counts[k]])]
      .map(([k, label, n]) => `<button data-f="${k}" aria-pressed="${filter === k}">${label}<i>${n}</i></button>`).join('');
    const won = leads.filter((l) => l.status === 'won' && l.quote);
    const open = leads.filter((l) => !['won', 'lost'].includes(l.status) && l.quote);
    const sum = (a) => a.reduce((t, l) => t + l.quote, 0);
    $('#pipeline').innerHTML = `<div><span>Won</span><b>${money(sum(won))}</b><small>${won.length} build${won.length === 1 ? '' : 's'}</small></div>`
      + `<div><span>Quoted, not decided</span><b>${money(sum(open))}</b><small>${open.length} quote${open.length === 1 ? '' : 's'}</small></div>`;
    const shown = filter === 'all' ? leads : leads.filter((l) => l.status === filter);
    $('#leadList').innerHTML = shown.length
      ? shown.map((l) => {
          const a = l.audit;
          const badge = !l.website ? '<span class="score-badge none">No site</span>'
            : a?.status === 'done' ? `<span class="score-badge ${tone(a.score)}">${a.score}</span>`
            : a?.status === 'error' ? '<span class="score-badge none">Audit failed</span>'
            : '<span class="score-badge none">Auditing…</span>';
          return `<button class="lead ${l.id === selected ? 'active' : ''}" data-id="${l.id}">
            <b>${l.status === 'new' ? '<span class="dot"></span>' : ''}${esc(l.business || l.name)}</b>
            <span class="when">${timeAgo(l.at)}</span>
            <span class="site">${esc(l.website ? domainOf(l.website) : l.email)}</span>
            <span class="meta">${badge}${l.source === 'quote' ? '<span class="src-pill">Quote</span>' : ''}${l.quote ? `<span class="price-pill">${money(l.quote)}</span>` : ''}<span class="status-pill ${l.status}">${esc(l.status)}</span></span>
          </button>`;
        }).join('')
      : `<div class="list-empty">${leads.length ? 'Nothing here.' : 'No requests yet. When someone fills out the form on your website, it shows up here.'}</div>`;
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
    loadAudit(lead);
  }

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
          <h3>Build price <span class="saved" id="priceSaved">Saved ✓</span></h3>
          <label class="price-field"><span>$</span><input id="quoteInput" type="number" min="0" step="50" inputmode="numeric" placeholder="What you quoted them" value="${l.quote ?? ''}"></label>
          <p class="hint">Set the status to <b>Won</b> when they say yes, and it counts toward your total.</p>
          <h3>Your notes <span class="saved" id="savedMark">Saved ✓</span></h3>
          <textarea id="notes" rows="6" placeholder="Private notes: call outcome, ideas, follow-up date…">${esc(l.notes)}</textarea>
        </div>
      </div>

      <div class="info reply">
        <div class="reply-head">
          <h3>Reply with your ideas</h3>
          <div class="reply-actions">
            <button class="btn btn-ghost btn-sm" id="copyBtn">Copy</button>
            <button class="btn btn-primary btn-sm" id="emailBtn">Open in my email app</button>
          </div>
        </div>
        <input id="replySubject" aria-label="Subject">
        <textarea id="replyBody" aria-label="Email draft"></textarea>
        <p class="hint">Drafted from the audit below. Edit it however you like. Tip: open the redesign concept full-size, screenshot it, and attach it to your email.</p>
      </div>

      <div id="auditArea"></div>`;
  }

  function wireLead(lead) {
    $('#statusSel').addEventListener('change', (e) => updateLead(lead, { status: e.target.value }));
    let t;
    $('#notes').addEventListener('input', (e) => {
      clearTimeout(t);
      t = setTimeout(() => updateLead(lead, { notes: e.target.value }).then(flashSaved), 600);
    });
    let tq;
    $('#quoteInput').addEventListener('input', (e) => {
      clearTimeout(tq);
      tq = setTimeout(() => updateLead(lead, { quote: e.target.value === '' ? null : Number(e.target.value) })
        .then(() => { lead.quote = e.target.value === '' ? null : Math.round(Number(e.target.value)); renderList(); flashSaved('#priceSaved'); }), 600);
    });
    $('#deleteBtn').addEventListener('click', async () => {
      if (!confirm(`Delete the request from ${lead.name}? This can't be undone.`)) return;
      await api('/leads/' + lead.id, { method: 'DELETE' });
      selected = null;
      history.replaceState(null, '', '#');
      $('#detail').innerHTML = '<div class="empty"><div class="empty-icon">🗑️</div><h2>Request deleted</h2></div>';
      loadLeads();
    });
    $('#copyBtn').addEventListener('click', async () => {
      await navigator.clipboard.writeText(`Subject: ${$('#replySubject').value}\n\n${$('#replyBody').value}`);
      $('#copyBtn').textContent = 'Copied ✓';
      setTimeout(() => ($('#copyBtn') && ($('#copyBtn').textContent = 'Copy')), 1500);
    });
    $('#emailBtn').addEventListener('click', () => {
      location.href = `mailto:${encodeURIComponent(lead.email)}?subject=${encodeURIComponent($('#replySubject').value)}&body=${encodeURIComponent($('#replyBody').value)}`;
      if (['new', 'reviewing'].includes(lead.status)) {
        updateLead(lead, { status: 'replied' });
        $('#statusSel').value = 'replied';
      }
    });
    setDraft(lead, null);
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
      pollTimer = setTimeout(async () => {
        await loadLeads().catch(() => {});
        const fresh = leads.find((l) => l.id === lead.id);
        if (fresh && selected === lead.id) {
          Object.assign(lead, fresh);
          loadAudit(lead);
        }
      }, 3000);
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
      setDraft(lead, report);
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

  // ---------------------------------------------------------------- reply draft
  function setDraft(lead, report) {
    const subj = $('#replySubject'), body = $('#replyBody');
    if (!subj || (body.dataset.edited && report === null)) return;
    if (body.dataset.edited) return; // never overwrite your edits
    const first = (lead.name || '').trim().split(/\s+/)[0] || 'there';
    const domain = domainOf(lead.website);
    const pkg = Object.keys(PACKAGES).find((k) => (lead.budget || '').startsWith(k)) || (lead.website ? 'Growth' : 'Starter');
    const pitch = `If you'd like us to handle it, we design and build websites at a fixed price, and you get a written quote before any work starts. Based on what you've told me, our ${pkg} package (from ${money(PACKAGES[pkg])}) looks like the right fit. Payment is split into parts: ${PAYMENT_TERMS[pkg]}.\n\n`;
    let text;
    if (!lead.website) {
      subj.value = `Your new website`;
      text = `Hi ${first},\n\nThanks for reaching out about a new website${lead.business ? ' for ' + lead.business : ''}! I'd love to help.\n\n${pitch}To put together an exact quote, it would help to know:\n- What do you most want the website to do (calls, bookings, sales, credibility)?\n- Are there any websites you like the look of?\n- Do you have a logo, photos, or brand colors already?\n\nWould you be up for a quick 20-minute call this week? Just reply with a couple of times that work for you.\n\nBest,\n[Your name]\n${STUDIO}`;
    } else if (!report) {
      subj.value = lead.source === 'quote' ? `Your website quote: ideas for ${domain}` : `Ideas for ${domain}`;
      text = `Hi ${first},\n\nThanks for asking me to look at ${domain}. I'm going through it now and will follow up shortly with specific ideas.\n\nBest,\n[Your name]\n${STUDIO}`;
    } else {
      const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
      const top = report.priorities.map((id) => byId[id]).slice(0, 4);
      const goods = report.categories.filter((c) => c.score >= 80).map((c) => c.label.replace(/ \(.*\)/, '').toLowerCase());
      subj.value = lead.source === 'quote' ? `Your website quote: ideas for ${domain}` : `Ideas for ${domain}`;
      text =
        `Hi ${first},\n\nThanks for asking me to take a look at ${domain}. I went through it in detail, and here's what I found.\n\n` +
        (goods.length ? `What's working: the site does well on ${goods.slice(0, 2).join(' and ')}.\n\n` : '') +
        (top.length
          ? `The biggest opportunities:\n\n${top.map((c, i) => `${i + 1}. ${c.title}: ${c.detail} ${c.fix}`).join('\n\n')}\n\n`
          : `Honestly, the technical foundation is solid. The biggest gains now would come from a fresher design and sharper copy that turns more visitors into customers.\n\n`) +
        `I also put together a quick concept of what a refreshed homepage could look like for you (attached).\n\n` +
        pitch +
        `Would you be up for a quick 20-minute call this week to talk it through? There's no obligation, and the ideas are yours to keep either way.\n\nBest,\n[Your name]\n${STUDIO}`;
    }
    body.value = text;
    body.oninput = () => (body.dataset.edited = '1');
    subj.oninput = () => (body.dataset.edited = '1');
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

  // ---------------------------------------------------------------- boot
  api('/me').then(start).catch(() => showLogin());
})();
