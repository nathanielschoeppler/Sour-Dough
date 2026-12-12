# Thornapple Web Co.: web design business site + private website review dashboard

A complete website for a web design business, built around a **free personal website review**:

1. **Visitors request a review.** They enter their web address, then their name, email,
   phone (optional), business name and what they're looking for (improve, redesign, brand-new
   site). People without a website can request one too. They see no results on the spot,
   just "Thanks, we'll email you ideas within 2 business days."
2. **Their site is audited automatically, privately.** As soon as a request comes in, the
   server checks the site against 35+ best practices (speed, Google visibility, mobile,
   trust, lead capture, design) and builds a redesign concept from their own name, colors,
   photos and services. Only you can see it.
3. **You review it and reply.** Your dashboard at `/admin/` lists every request with its score.
   Open one to see their details, the full audit, and the redesign concept (3 styles, desktop
   and phone views). It also has a **reply email already drafted** from the findings. Edit it,
   attach a screenshot of the concept, and send. You can track each request
   (New → Reviewing → Replied → Won/Lost) and keep private notes.
4. **You quote and build.** Every reply draft offers your build packages. People who already
   know they want a site can skip the review and use the **"Get a quote"** form (it asks what
   they need, when, and which package). Type the price you quoted into each request; the
   dashboard totals what you've won and what's still out for a decision.

The dashboard also has an "Audit any website" box for checking prospects you find yourself.

## Run it

Needs Node.js 18 or newer. No packages to install.

```bash
cd web-studio
ADMIN_PASSWORD=pick-a-strong-password npm start
```

- Public site: http://localhost:3000
- Your dashboard: http://localhost:3000/admin/

If you don't set `ADMIN_PASSWORD`, a temporary one is printed when the server starts.

## Make it yours

| What | Where |
|---|---|
| Business name ("Thornapple Web Co.") | Find & replace in `public/index.html`, `public/admin/`, and `server.js` |
| "Ideas within 2 business days" promise | `public/index.html` and `public/app.js` |
| Email in the footer | `public/index.html`, search `hello@example.com` |
| Prices & packages | `public/index.html`: the `PRICING` section, the package dropdown in `CONTACT`, and the cost FAQ. Also `PACKAGES` at the top of `public/admin/admin.js`, which the reply drafts quote from |
| Payment terms (50/50; Premium 40/30/30) | `public/index.html`: the line under the packages and the payments FAQ. Also `PAYMENT_TERMS` in `public/admin/admin.js` |
| Colors | Top of `public/styles.css` (`--primary`, `--primary-2`, `--pink`) |
| Website URL for Google | `public/index.html`, the `"url"` in the `ld+json` block |

## Getting notified of new requests

Requests are saved to `data/leads.json`, with audits in `data/audits/` (git-ignored, since
they hold customers' contact details). To hear about new requests right away, set either:

- `LEAD_WEBHOOK_URL`: a Zapier, Make or Slack incoming-webhook URL (Zapier can forward it to your email or phone), or
- `RESEND_API_KEY` + `NOTIFY_EMAIL`: emails you each request via [resend.com](https://resend.com) (free tier).
  Replying to that email goes straight to the customer. *(This hookup hasn't been tested against
  Resend's live service yet. Send yourself a test request after setting it up.)*

## Going live

GitHub Pages can't run this one, because the audit needs a small server to fetch other
people's websites. Any Node host works. For example, on Render (free tier):

1. New → Web Service → connect this repo.
2. Root directory: `web-studio`, Build command: *(leave empty)*, Start command: `npm start`.
3. Environment: `ADMIN_PASSWORD`, `TRUST_PROXY=1`, and a notification option from above.
4. **Add a persistent disk** mounted at `/opt/render/project/src/web-studio/data` (Render → Disks).
   Without one, saved requests are wiped every time the server restarts or redeploys. Your
   email/webhook notifications would still have them, but the dashboard wouldn't.

Railway, Fly.io and a basic VPS work the same way.

Note: on a free host the server sleeps when idle, so the first audit after a quiet spell
can take about 30 seconds. A paid plan (~$7/mo) keeps it awake.

## How it works

- `server.js` saves requests, runs each audit in the background, and serves the dashboard API.
  The dashboard is behind a password login (sessions last 7 days, 6 tries per 15 minutes);
  the audit tool isn't publicly accessible at all.
- `lib/analyze.js` fetches the page (15 s timeout, 3 MB cap, max 5 redirects), plus `robots.txt`,
  `sitemap.xml` and up to 3 of the site's stylesheets for brand colors. It runs the checks and
  pulls out the brand details. If someone types `site.com` and HTTPS fails, it retries over
  plain HTTP, since outdated sites often have no HTTPS.
- `public/mockup.js` turns those brand details into the redesign concept (shown in a sandboxed
  iframe with scripts turned off). `public/report.js` draws the report; `public/admin/` is the dashboard.
- Request forms are rate-limited (5 a minute per visitor) and have a hidden spam trap for bots.
- Safety: the server refuses to fetch private or internal network addresses (localhost,
  10.x, 192.168.x, cloud metadata and so on), so the audit tool can't be used to probe your server.
  Set `ALLOW_PRIVATE_HOSTS=1` only for local testing.

### Known limits

- It reads the HTML the server sends and doesn't run JavaScript. Sites built entirely in
  JavaScript (some Wix pages, single-page apps) show less content, and the report says so.
- It audits the homepage only.
- Speed numbers come from your server's location and measure server response and page size,
  not a full browser render. For a deeper speed test, use Google PageSpeed Insights on your call.
