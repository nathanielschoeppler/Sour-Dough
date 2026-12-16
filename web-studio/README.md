# Thornapple Web Co.: website, automatic website reviews and a private dashboard

The website for a West Michigan web design business. The site does the busywork, so all you do
is review and send.

## How it works

1. **A business owner asks for a free review** (or a quote). They give their website, name and
   email. They get an automatic "we got your request" email.
2. **Everything is prepared for you automatically, in about a minute:**
   - Their site is checked against 35+ best practices (speed, Google, mobile, trust, getting leads, design).
   - A redesign concept is built from their own name, colors, photos and services.
   - **Claude writes your reply**: a personal email with the top fixes in plain English, 3 to 5
     ideas, a recommended package and payment option, and a short "double-check before sending" list.
   - Their **personal review page** is created at a private link (score, ideas, the full
     breakdown and the redesign preview, with a "get my quote" button).
3. **You get an email** saying it's ready, with the draft inside.
4. **You review and send.** Open the request in your dashboard (`/admin/`), edit anything, and
   click **Approve & send**. Their review page goes live when you send, never before.
5. **Track the deal.** Fill in the monthly price and starter fee, mark it Won, and the
   dashboard totals your sales and monthly income. Export everything to a spreadsheet any time.

Without an Anthropic API key, the replies are written from a template instead (still specific
to each site's audit, just less personal). If Claude ever fails, the template steps in, so a
request is never left without a draft.

## What you sell (shown on the site)

Every website is a monthly plan with a one-time starter fee. There's no pay-up-front option.

| Plan | Monthly | Starter fee |
|---|---|---|
| Starter | $99/mo | $299 |
| Growth | $229/mo | $499 |
| Premium | $449/mo | $999 |

The starter fee is paid before work starts. The monthly plan starts at launch, has a 12-month
minimum, then goes month to month. Hosting, updates, backups and small changes are included.

For people who already have a website: **Basic Care $49/mo** and **Plus Care $99/mo**, month to
month, no starter fee.

All of these are starting points. Change them in **both** `lib/offer.js` (used by the drafts and
dashboard) and `public/index.html` (the plans and care sections, the package dropdown and the FAQ).

`docs/client-agreement.md` is a plain-English agreement template matching these terms. Have a
Michigan attorney look it over once before you use it.

## Your photo

The About section shows a big "N" until you add a photo. Save a photo of yourself as
`public/about-photo.jpg` (portrait, about 600 × 700 pixels) and it appears automatically.
The About text itself is in `public/index.html`, in the section marked `<!-- ABOUT -->`.

## Client reviews

When a client sends you a review, open your dashboard, click **Reviews**, paste in their words
exactly, and tick "They said I can show this on my website". It appears on your homepage under
"What clients say" right away. The section stays hidden until you have at least one. If you gave
that client a discount or free work, tick that box too: it adds a short note, which the FTC
requires. Only add real reviews from real clients.

## Run it on your computer

Needs Node.js 20 or newer.

```bash
cd web-studio
npm install
ADMIN_PASSWORD=pick-a-strong-password npm start
```

- Public site: http://localhost:3000
- Your dashboard: http://localhost:3000/admin/

## Your settings

Set these on your host (or in a `.env` file locally; see `.env.example`). Your email and phone
fill into the website automatically.

| Setting | What it does |
|---|---|
| `ADMIN_PASSWORD` | Your dashboard password. **Required.** |
| `OWNER_NAME` | Your first name. Emails are signed with it. |
| `BUSINESS_EMAIL` | Shown on the site. Customer replies go here, and so do new-request alerts. |
| `BUSINESS_PHONE` | Optional. Shown on the site and in emails. |
| `BUSINESS_ADDRESS` | Your mailing address, shown in the footer, the terms page and your emails. A P.O. box is fine. US law (CAN-SPAM) requires one in any marketing email you send. |
| `SITE_URL` | Your address, like `https://thornappleweb.com`. Used for review links and Google. |
| `ANTHROPIC_API_KEY` | Lets Claude write each reply. Get one at console.anthropic.com. About 5 to 10 cents per request. |
| `RESEND_API_KEY` + `MAIL_FROM` | Sends emails (replies, alerts, confirmations) through [resend.com](https://resend.com), free for 3,000 emails a month. `MAIL_FROM` must use a domain you've verified there, like `Nate at Thornapple Web Co. <hello@thornappleweb.com>`. |
| `NOTIFY_EMAIL` | Optional: send new-request alerts somewhere other than `BUSINESS_EMAIL`. |
| `LEAD_WEBHOOK_URL` | Optional: a Zapier, Make or Slack webhook, called when each request is ready. |
| `DATA_DIR` | Where requests are saved. Must be a persistent disk in production. |
| `TRUST_PROXY=1` | Set this on Render, Railway or Fly. |

The dashboard's home screen shows which of these are set up.

## Going live (about an hour)

1. **Buy your domain** (e.g. thornappleweb.com) at Namecheap, Cloudflare or Porkbun, about $12/year.
2. **Get an email address on it.** Google Workspace (about $7/month) or Zoho Mail (free plan).
3. **Host the site on Render.** In Render: **New → Blueprint**, pick this GitHub repository. It
   reads `render.yaml`, creates the server with a 1 GB disk for your requests, and asks for your
   settings. The Starter plan is $7/month plus about 25 cents/month for the disk. (The free plan
   can't keep a disk, so requests would be wiped on every restart.)
4. **Point your domain at it:** in Render, open the service → **Settings → Custom Domains**, add
   your domain, and copy the DNS records it shows into your domain registrar.
5. **Turn on email sending:** sign up at resend.com, add and verify your domain (it gives you DNS
   records to copy), create an API key, then set `RESEND_API_KEY` and `MAIL_FROM` in Render.
6. **Turn on Claude:** create an API key at console.anthropic.com, add a little credit, and set
   `ANTHROPIC_API_KEY` in Render.
7. **Test it:** send yourself a review request from the live site, then check that you got the
   "ready to review" email and the draft looks right in `/admin/`.
8. **Tell Google you exist:** create a free Google Business Profile, and add your site to Google
   Search Console (submit `https://yourdomain/sitemap.xml`).

Any other Node host works too. There's a `Dockerfile` for Fly.io, Railway or a VPS; mount a
volume at `/data`.

## Keeping it running

Once the site is live, four things keep watch so you don't have to:

1. **Your host keeps it on 24/7.** Render (or whichever host you pick) restarts the site if it crashes, and puts each change you push to GitHub live on its own.
2. **An uptime monitor checks it every few minutes.** Sign up for a free monitor such as UptimeRobot, add your site's address, and turn on text or email alerts. If the site goes down, you hear about it within minutes.
3. **GitHub checks for updates every Monday.** When a library the site uses has a new version, GitHub (Dependabot) opens a pull request. The "Web studio check" runs on it automatically: a green check means the site still starts and every page loads, so you can merge it. A red X means hold off and ask Claude to look.
4. **A weekly check-up with Claude (optional).** A scheduled Claude session can look at the site each week: make sure it loads, run the audit on it, review any update pull requests, and send you a short summary or a fix to approve. Set it up once the site is live.

## What's in here

- `server.js`: the web server. Saves requests, runs the automatic audit and draft, sends email,
  serves the dashboard API and the private review pages (`/r/...`).
- `lib/analyze.js`: the website audit (35+ checks), plus the brand details for the redesign concept.
- `lib/draft.js`: writes each reply, with Claude (`claude-opus-5-5`, with automatic fallback to a
  backup model if Claude declines) or the template.
- `lib/offer.js`: your business details, packages and prices in one place.
- `public/`: the website (`index.html`), privacy policy, 404 page, review page (`review.html`) and
  the dashboard (`admin/`). `mockup.js` builds the redesign concept; `report.js` draws the audit.

### Safety

- The dashboard is behind a password (sessions last 7 days; 6 tries per 15 minutes).
- Review pages use unguessable links, stay private until you send them, and are hidden from Google.
- Forms are rate-limited (5 a minute per visitor) and have a hidden spam trap for bots.
- The audit refuses to fetch private or internal network addresses, so it can't be used to probe
  your server. (`ALLOW_PRIVATE_HOSTS=1` is only for local testing.)
- Customer data lives in `DATA_DIR` (git-ignored), never in the repository.

### Known limits

- The audit reads the HTML the server sends and doesn't run JavaScript, so sites built entirely
  in JavaScript (some Wix pages) show less content. The report says when this happens.
- It audits the homepage only.
- Speed numbers measure server response and page size, not a full browser render. For a deeper
  speed test, use Google PageSpeed Insights.
