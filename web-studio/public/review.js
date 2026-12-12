// A customer's personal review page: /r/<token>
(function () {
  const $ = (s) => document.querySelector(s);
  const money = (n) => '$' + Number(n).toLocaleString('en-US');
  const token = location.pathname.split('/').pop();

  function li(title, detail) {
    const item = document.createElement('li');
    const b = document.createElement('b');
    b.textContent = title;
    const p = document.createElement('p');
    p.textContent = detail;
    item.append(b, p);
    return item;
  }

  fetch('/api/review/' + encodeURIComponent(token))
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((d) => {
      document.title = `Website review for ${d.business} | ${d.studio.name}`;
      $('#previewBanner').hidden = !d.preview;
      $('#rvKicker').textContent = `Prepared for ${d.name}${d.studio.owner ? ' by ' + d.studio.owner : ''} · ${new Date(d.at).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}`;
      $('#rvTitle').textContent = `Website review for ${d.business}`;
      $('#rvSummary').textContent = d.summary;

      if (d.ideas.length) {
        $('#ideasSection').hidden = false;
        $('#ideaList').append(...d.ideas.map((i) => li(i.title, i.detail)));
      }
      if (d.report) window.Report.render($('#reportRoot'), d.report, { audience: 'customer' });

      const rec = d.recommended;
      $('#ctaSection').hidden = false;
      $('#ctaText').textContent = rec
        ? `Based on your site, we'd suggest our ${rec.id} package: ${rec.plan === 'monthly'
            ? `${money(rec.monthly)}/month with nothing down, hosting and small edits included`
            : `from ${money(rec.upfront)}, paid ${rec.terms}`}. It includes ${rec.includes}. You'll get a written, fixed-price quote before any work starts.`
        : "We'd be glad to help. You'll get a written, fixed-price quote before any work starts, and the ideas above are yours to keep either way.";
      const site = d.website ? '?site=' + encodeURIComponent(d.website) : '';
      $('#ctaQuote').href = '/' + site + '#contact';
      if (d.studio.email) {
        const mail = $('#ctaEmail');
        mail.hidden = false;
        mail.href = `mailto:${d.studio.email}?subject=${encodeURIComponent('My website review')}`;
        mail.textContent = 'Email ' + (d.studio.owner || 'us');
      }
      $('#ctaContact').textContent = [d.studio.email, d.studio.phone].filter(Boolean).join(' · ');
    })
    .catch(() => {
      document.querySelector('.rv-hero').hidden = true;
      $('#missing').hidden = false;
    });
})();
