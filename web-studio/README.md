# Brightframe Studio: web design business site + free website audit

A complete website for a web design business, built around a lead magnet:
visitors type in their web address and get:

1. **An instant audit.** 35+ checks in six areas (speed, search/SEO, mobile & accessibility,
   trust & security, leads & conversion, design & modernity). The report has an overall score
   out of 100, a "fix these first" list, and a plain-English explanation and fix for every issue.
2. **A redesign preview.** A homepage concept built automatically from *their* business:
   their name, brand colors, logo, photos, services, phone and email. It comes in three
   styles (Modern, Bold, Classic), with desktop and phone views.

Every report ends with "Book my free call" / "I want this website" buttons that fill in the
contact form with their site and score, so you know who's interested and what they need.

The rest of the page covers your services, your process, pricing packages, an FAQ and the contact form.

## Run it

Needs Node.js 18 or newer. No packages to install.

```bash
cd web-studio
npm start          # http://localhost:3000
```

## Make it yours

| What | Where |
|---|---|
| Business name ("Brightframe Studio") | Find & replace in `public/index.html` and `server.js` |
| Email in the footer | `public/index.html`, search `hello@example.com` |
| Prices & packages | `public/index.html`, the `PRICING` section (also the budget dropdown in `CONTACT`) |
| Colors | Top of `public/styles.css` (`--primary`, `--primary-2`, `--pink`) |
| Website URL for Google | `public/index.html`, the `"url"` in the `ld+json` block |

## Leads

Contact form submissions are saved to `data/leads.jsonl` (one per line, git-ignored).
To get them by email or Slack as they arrive, set `LEAD_WEBHOOK_URL` to a Zapier, Make or Slack
incoming-webhook URL.

## Going live

GitHub Pages can't run this one, because the audit needs a small server to fetch other
people's websites. Any Node host works. For example, on Render (free tier):

1. New → Web Service → connect this repo.
2. Root directory: `web-studio`, Build command: *(leave empty)*, Start command: `npm start`.
3. Environment: `TRUST_PROXY=1` (and `LEAD_WEBHOOK_URL` if you want lead alerts).

Railway, Fly.io and a basic VPS work the same way.

Note: on a free host the server sleeps when idle, so the first audit after a quiet spell
can take about 30 seconds. A paid plan (~$7/mo) keeps it awake.

## How it works

- `lib/analyze.js` fetches the page (15 s timeout, 3 MB cap, max 5 redirects), plus `robots.txt`,
  `sitemap.xml` and up to 3 of the site's stylesheets for brand colors. It runs the checks and
  pulls out the brand details. If someone types `site.com` and HTTPS fails, it retries over
  plain HTTP, since outdated sites often have no HTTPS.
- `public/mockup.js` turns those brand details into the redesign concept. The concept is shown
  in a sandboxed iframe with scripts turned off.
- `server.js` serves the site, rate-limits audits (8 a minute per visitor) and caches
  results for 10 minutes.
- Safety: the server refuses to fetch private or internal network addresses (localhost,
  10.x, 192.168.x, cloud metadata and so on), so the audit tool can't be used to probe your server.
  Set `ALLOW_PRIVATE_HOSTS=1` only for local testing.

### Known limits

- It reads the HTML the server sends and doesn't run JavaScript. Sites built entirely in
  JavaScript (some Wix pages, single-page apps) show less content, and the report says so.
- It audits the homepage only.
- Speed numbers come from your server's location and measure server response and page size,
  not a full browser render. For a deeper speed test, use Google PageSpeed Insights on your call.
