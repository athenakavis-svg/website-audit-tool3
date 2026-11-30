# Website Health Check

Independent site audit tool. Scores search visibility, visitor experience, site
freshness and blog activity, then lets you save a frozen report at a share link.

## Files

    public/index.html    the tool (identity gate + scan + save)
    public/report.html   read-only saved report, served at /r/<id>
    public/app.js        shared rendering + your PageSpeed API key
    public/styles.css    all styling
    netlify/functions/audit.js    the scan
    netlify/functions/save.mjs        freezes a report to Netlify Blobs
    netlify/functions/report.mjs      reads one back
    netlify/functions/lib/store.mjs   shared Blobs bootstrap
    package.json         needed for @netlify/blobs

## Deploy

Must be deployed via Git or the Netlify CLI. Drag-and-drop does NOT work:
manual deploys skip the build step, so functions never get bundled.

Push to a repo, then in Netlify: Site configuration > Build & deploy >
Link repository. Build settings come from netlify.toml.

## Your PageSpeed key

It lives in `public/config.js`, on its own, so that updating any other file
cannot wipe it out:

    window.PSI_KEY = 'AIza...';

In Google Cloud Console that key needs BOTH restrictions set:
  - API restrictions: PageSpeed Insights API only
  - Application restrictions: Websites, listing https://webauditnow.com/*
    and https://www.webauditnow.com/*

The key is visible in page source. That is expected for a browser API key and is
safe only while the website restriction above is set, since the key then works
only when called from your own domain.

`extension/config.js` is a separate copy for the Chrome extension. Paste the same
key there once; it is not deployed with the site.

Do not create a Netlify environment variable holding this key. The secrets
scanner compares env var values against published files and will fail the build.

## Saved reports

Clicking "Save & create link" stores the finished report in Netlify Blobs and
returns a short link like /r/k7mq2xva. The report is frozen: scores, findings and
PageSpeed results are stored as they were, so the customer sees exactly what you
saw even weeks later. Blobs is free at this volume and needs no configuration.

save.mjs and report.mjs use the Netlify Functions v2 format. That matters:
Blobs credentials are injected automatically for v2 functions, and the older
CommonJS handler style does not reliably receive them. If you ever see
"The environment has not been configured to use Netlify Blobs", that is the
cause.

As a fallback, store.mjs will use explicit credentials if these environment
variables exist:
  NETLIFY_SITE_ID     Site configuration > General > Site ID
  NETLIFY_BLOBS_TOKEN a personal access token (User settings > Applications)
You should not need them, but they are there if automatic config fails.

Reports have no expiry. To remove one, delete its key from the `reports` store
in the Netlify dashboard under Data & storage.

Anyone with a link can view it. Ids are 8 random characters from a 31-character
alphabet, so they are not guessable, but they are not authenticated either.

## Who ran the report

First visit asks for name and work email, stored in that browser's local storage
and stamped on every saved report. "Not you?" clears it. This is honour-system
identification, not authentication.

## Report layout

Conclusions first: score, four at-a-glance cards, then the top three things to
fix. Everything else sits in collapsible sections so the first screen stays
readable. Printing force-opens every section, so the PDF is always complete.

## The pitch panel (how this is meant to be used on a call)

Run a scan while previewing the customer's site. At the top of the report a dark
**"What to pitch"** panel lists every GoDaddy product in `PRODUCTS` (app.js),
grouped by category, with the scan-matched ones pre-ticked and the reason shown
underneath in red. Tick or untick anything. The count updates live, and past six
it nudges you to trim.

Ticked products become the **"Recommended for your business"** block on the saved
report and in the PDF, written in customer-facing language. The panel itself never
appears on either.

Category order is Email, Domains, Websites, Marketing, Security, Hosting, Commerce,
Brand, which matches what outbound sees most. Change `CAT_ORDER` in `pitchPanelHtml`
to reorder.

To add a product, add an entry to `PRODUCTS`: `id`, `name`, `cat`, `url`, a
customer-facing `blurb`, and a `when(d, psi, places)` that returns a reason string
to auto-tick it, or null. Returning null always still leaves it tickable by hand.

## Charts

Inline SVG and CSS bars, no library. They survive the print stylesheet, so the
customer's PDF keeps the graphics. Helpers in app.js:

- `vizGauge(value, label)` — the radial 0-100 dial people recognise from
  PageSpeed. Used for the four Lighthouse scores.
- `vizBar(label, value, max, opts)` — labelled bar with a percentage. Used for the
  four audit categories under the score, and for word count against a 500-word
  target.
- `vizSplit(label, good, total, ...)` — two-colour proportion bar with a key. Used
  for "4 of 6 pages have a meta description" and alt-text coverage.
- `vizMatrix(pages)` — pass/fail grid across crawled pages with a percentage
  footer row. The fastest way to see a site-wide gap. The Unique column resolves
  against the other pages, so duplicate titles fail it.

Colour bands are shared: 80+ green, 50-79 amber, under 50 red.

## No website at all

Click "They don't have a website" under the address field. The form switches to
business name, town and an optional domain they already own.

`netlify/functions/prospect.mjs` then checks, all free: whether that domain is
registered and whether it resolves anywhere, whether it has MX records and who
runs them, and which matching domains are available for the business name.
`nameVariants()` derives sensible candidates from the name (apostrophes and
suffixes like LLC stripped), so "Joe's Plumbing & Heating, LLC" is checked as
joesplumbingandheating, joesplumbing and joesheating across several extensions.
The Google listing is fetched in parallel.

`synthAudit()` shapes the result like an audit so the pitch panel, the quote, the
email composer and the saved report all work unchanged. Findings are generated
from what is missing: no website, no domain, no business email, no Google
profile. `matchProspectProducts()` matches the catalog against that.

The report shows what they do have, which domains are free, and a "Why this
matters" section arguing the case for a website. The email composer gains a
"They have no site" situation with its own copy in all three tones.

## Parked and placeholder pages

`detectPlaceholder()` in audit.js recognises parking providers (GoDaddy, Afternic,
Dan, HugeDomains, Bodis, ParkingCrew), for-sale and coming-soon pages, default
server pages (nginx, Apache, directory listings), and effectively empty pages
(under 60 words, no headings, no internal links). Scoring a parked domain like a
real site produces a nonsense report, so this is surfaced as `d.placeholder`.

## SEO depth

Three additions in audit.js, all free and mostly without extra requests:

- **Local search** (`analyzeLocal`) — LocalBusiness schema and its subtype, phone
  on the page, tap-to-call, postal address, the town, whether that town appears in
  the title and H1, opening hours, and an embedded map. When the Places lookup has
  run it also compares the phone and town against the Google listing and reports
  any mismatch, which is the classic local-SEO problem.
- **Content focus** (`analyzeContent`) — the most used words on the page with
  navigation and filler stripped, then checks whether any of them appear in the
  title. Produces findings like "the page is mostly about water heaters, repair
  and emergency, but none of those words appear in the title tag", and flags
  generic titles such as "Home" or "Welcome".
- **Indexability** (`analyzeIndexability`) — noindex, whether the canonical points
  at itself or elsewhere, whether www and non-www both load without redirecting
  (duplicate content), whether http redirects to https, and robots.txt disallow
  rules including a blanket block. The www and http checks are two HEAD requests.

## Multi-page crawl

`netlify/functions/crawl.mjs` is a separate function so it gets its own time
budget; the main scan is already tight and these findings need more than one
request to exist. It reads the sitemap (falling back to homepage links), picks up
to eight pages favouring shallow and commercial ones while skipping tag pages,
feeds, carts, assets and anything with a query string, then fetches them in
parallel.

It reports duplicate titles and descriptions across pages, missing titles and
descriptions, thin pages under 250 words, pages with no H1 or several, noindexed
pages, and an absence of structured data site-wide, plus a page-by-page table.
"14 of your 22 pages share a title tag" is the kind of finding that only exists
once more than one page has been looked at.

## Report design

A sticky section nav is built at render time from whatever blocks actually
appeared, so the guide view and the customer view each get the right set without
ids threaded through every template (`buildSectionNav` in app.js). It scroll-spies
with IntersectionObserver and is hidden in print.

Content is banded into three zones: Act on this, The case, The evidence. Only two
blocks keep a dark fill, the score and the proposal, because six competing dark
bars made nothing stand out. Everything else is a light card with a short accent
rule above its heading, hairline borders and a soft shadow.

## Quotes and the proposal export

Each ticked product in the pitch panel opens a price field and a term dropdown
(Monthly, Quarterly, 3 months, 6 months, 1/2/3/5/10 years, One-time). Underneath
there is an optional note to the customer and an optional estimated total. The
proposal re-renders as you type.

Prices are never generated. They are whatever you type, taken from your own
system. Hardcoding GoDaddy pricing would go stale within a month and could leave
you holding a number the tool invented, so the catalog carries no prices at all.
Lines left blank print as "Price to confirm".

Two export shapes from the same data, chosen with the toggle in the panel:

- **Report** — findings first, quote included, full audit detail.
- **Proposal** — leads with the quote; the audit detail, marketing block and
  score breakdown are dropped from the PDF so it reads as a quote.

When any price is present the disclaimer gains a paragraph stating the pricing
was entered by the employee who prepared it, is not generated by the tool, is not
a binding offer, and that GoDaddy confirms current pricing and terms at checkout.
Edit `TERMS` in app.js to change the dropdown.

## Follow-up email composer

Sits under the proposal in the guide view, hidden from the shared report and the
PDF. `buildEmail()` in app.js writes a subject and plain-text body from the picked
products, the entered prices and terms, the top findings and the share link if one
exists. It rewrites on every control change until you edit the draft by hand, at
which point it leaves your text alone; Rewrite starts it over.

Controls:

- **Situation** — After a call, Left a voicemail, First contact, No reply yet.
  Changes the subject line and the opening.
- **Tone** — Warm, Direct, Formal. Changes greeting, opener, the call-to-action
  heading and the sign-off. Formal uses "Dear" and "Kind regards".
- **Length** — Brief, Standard, Detailed. Controls how many findings appear, and
  whether products carry no description, one sentence, or the full blurb.
- **Their first name** — optional, falls back to "Hi there".
- **Include what the scan found** — off when you would rather not lead with problems.
- **Include pricing** — off when you want them on a call before money comes up.
- **Lead with the deadline** — only appears when `urgentItem()` finds something with
  a clock on it: an expiring or expired certificate, a domain near renewal, or a
  matching extension someone else has taken. Puts it in the first line.

Every draft closes with three ways to respond: the booking link, replying with
times, or calling directly. Lines for the booking link and phone are dropped
cleanly when those fields are blank.

Buttons copy subject and body together, body alone, or open the system mail app.
The mailto route refuses over about 1,900 characters and tells you to copy
instead, because mail clients silently truncate long mailto links. A word count
warns past 260 words.

The PDF is attached by you: use Save as PDF at the top of the report, then attach
it. The draft already references the attachment and the share link.

Sign-in now also takes an optional direct phone and scheduling link, stored in the
same browser record as name, title and email. Phone also appears on the report
byline so the customer can act on the report itself.

## Healthcare detection (scoped to email)

`analyzeIndustry()` in audit.js flags a likely healthcare practice from the page:
clinical terms, insurance and billing language, patient-facing wording, and
practice-management platforms (Epic MyChart, Athenahealth, SimplePractice,
Dentrix, Zocdoc and others). Signals are weighted so one stray word does not flag
a business.

Deliberate exclusions: veterinary practices and animal hospitals (animal records
are not PHI) and gyms, yoga studios and personal trainers (not normally covered
entities).

`complianceHtml()` shows one thing: GoDaddy's HIPAA-compliant business email via
Microsoft 365, and only when they are NOT already on Microsoft 365. It states
what their email runs on now, which is observable from MX records, and makes no
claim about whether the practice is compliant overall, which is not knowable from
outside a website. In the guide view only, one line adds that the BAA covers
email and that hosting and the site builders are not covered for PHI.

Already on Microsoft 365: the customer sees nothing, and the guide gets a one-line
reminder to confirm the BAA is signed.

`d.industry.risks` (insecure forms, trackers on health content, insecure portal
link) is still computed in audit.js but is no longer rendered. Add it back in
`complianceHtml` if it is ever wanted.

Verify the BAA scope against current GoDaddy policy before relying on it; this was
accurate as researched in November 2026 and vendor terms change.

## Titles

The sign-in screen takes first name, last name, **title** and work email. The
title is free text and replaces every customer-facing mention that used to say
"guide": the byline, the print cover, the proposal header and the pricing line.
`roleWord()` in app.js falls back to "representative" when it is blank.

## Feedback button

Bottom right of the guide tool, hidden in print and absent from the customer
report. Posts to a Netlify form, so there is no mail API, no key and no server.

Each submission carries the kind of feedback, the message, who sent it (name,
title, email from the sign-in record), the site they were looking at, which
products they had ticked, the build date and the user agent. A bug report
therefore arrives traceable rather than as "it broke".

**Turn the email on once**, in Netlify: Forms > tool-feedback > Settings and
usage > Form notifications > Add notification > Email notification. Netlify only
registers the form after a deploy that contains it, so do this after deploying.

The hidden `<form name="tool-feedback" data-netlify="true">` near the top of
index.html is what Netlify detects at build time. The visible panel posts to the
same form name. `company` is the honeypot field. Bump `BUILD` in index.html when
you want to tell submissions apart.

## Testing before you deploy

`node test/smoke.js` loads index.html and report.html in jsdom with the real
app.js and reports any boot error plus whether the sign-in screen actually
renders. Worth running after any edit to the inline scripts: both #gate and
#tool start hidden and are unhidden by JavaScript, so a thrown error produces a
bare header and footer with no clue why. Needs `npm i -D jsdom`.

## Chrome extension

`extension/` is a Manifest V3 extension. Open a customer site, click the icon, and
the popup scans that tab and shows the score, quick flags (SSL days, domain expiry,
email provider, registrar, taken extensions, review count) and the matched product
list with reasons. Buttons open the full report or copy the pitch list as text.

It skips PageSpeed on purpose: Lighthouse takes 15 to 30 seconds and the popup is
meant to be read mid-call. "Full report" opens the site with the URL prefilled,
which runs the complete scan.

Install: chrome://extensions, turn on Developer mode, Load unpacked, pick
`extension/`.

`extension/app.js` is a COPY of `public/app.js`. If you edit the product catalog,
copy it across again or the extension will show the old list.

## Infrastructure, certificate and tech stack

All free, no keys, all in `audit.js`:

- **Hosting / DNS / email** — DNS lookup, reverse DNS, nameservers, MX records, and
  IP RDAP for the network owner, matched against a provider table. Also detects the
  CDN from response headers.
- **SSL certificate** — read straight off the TLS handshake. Reports issuer, days
  remaining, self-signed, hostname mismatch and whether it is a free certificate.
  `rejectUnauthorized` is false on purpose, because an expired or mismatched
  certificate is exactly what we want to report rather than throw away.
- **Technology stack** — Wappalyzer-style fingerprinting of analytics, ad pixels,
  email tools, chat, booking, payments, reviews, page builders and frameworks.
  Wappalyzer's own ruleset went closed-source in 2023 and its API starts around
  $250/mo, so these signatures are ours and are aimed at sales signals. Notably it
  flags ad pixels installed with no analytics.
- **Brand protection** — checks the matching extensions of the domain name (.net,
  .org, .co and so on). DNS first, then RDAP for the ones that did not resolve, so
  it can tell "available" from "registered but parked". Availability is indicative;
  confirm at checkout before quoting.

## PDF export

The print stylesheet at the end of styles.css turns the page into a document: a
cover block with the score, the business, who prepared it and the date; the
recommendations near the front; every collapsed section force-opened; dark UI
panels flattened to bordered white; page-break control so cards do not split; and
a closing disclaimer line. The browser's print dialog produces the PDF, and the
page title sets the filename.

## Service recommendations ("Where we would start")

`fitHtml()` in app.js scores three services against the findings and shows the
top one or two, each with the specific findings that triggered it. It stays
silent when nothing scores high enough, so a healthy site gets no pitch.

Signals per service:
- **Website Design** — no mobile viewport, low PageSpeed, no contact route,
  years without changes, thin content, no HTTPS. A confidently-detected
  non-WordPress builder scores 6 on its own, which clears the threshold, so any
  Wix / Squarespace / Weebly / Duda / Websites + Marketing site gets a redesign
  recommendation even when everything else looks fine. Undetected platforms do
  NOT trigger it, since that usually means a custom or cached WordPress site.
  Edit the `REBUILD_PLATFORMS` array in app.js to change which platforms count
  or reword the reason each one shows.
- **SEO Services** — no sitemap, missing title/description, no schema, heading
  problems, dead or absent blog, widespread stale pages.
- **Digital Marketing** — no Google listing, few or poor reviews, no social
  accounts, no form to capture emails, few photos.

The copy is original, written from the public product pages, not copied from
them. It describes what each service covers and states plainly that the report
is not a quote, a commitment or a guarantee. The SEO card carries an explicit
note that rankings cannot be guaranteed.

To retune, edit the `add()` weights. To reword, edit the `COPY` object. Both are
at the top of the function.

## Google Places (reputation)

Powers the "Where marketing is leaking" block: Google Business Profile, star
rating and review count. Runs server-side in `places.mjs` because the Places API
does not allow browser calls, so this key stays secret.

1. Same Google Cloud project, APIs & Services > Library > enable **Places API (New)**
2. Credentials > Create API key (a second key, separate from the PageSpeed one)
3. Restrict it to Places API (New). No website restriction, it is server-side.
4. Netlify > Environment variables > add `GOOGLE_PLACES_KEY`, mark as secret
5. Redeploy

Places is pay-as-you-go with a monthly free allowance. The tool makes at most
three text searches per audit, and stops at the first match. Without the key the
rest of the marketing block still renders; only the listing part is skipped.

## Free sources already wired

- **RDAP** — registrar, domain age, expiry. No key.
- **Wayback Machine** — snapshot history plus a link to the site roughly five
  years ago, for redesign conversations. No key.
- **Social presence** — parsed from the page. Share widgets and intent links are
  filtered out so they do not count as real profiles.

## Adding paid APIs later

The function returns one JSON object. To add a data source, write another
async analyzer, add it to the `Promise.all` in the handler, and add its points
to `scoreAudit`. Slots worth filling, roughly in order of value:

| Data | Source | Cost |
|---|---|---|
| Performance, accessibility, Core Web Vitals | Google PageSpeed Insights API | Free, needs a key |
| Domain age, registrar, expiry | RDAP (`https://rdap.org/domain/<name>`) | Free, no key |
| Backlinks, domain authority | DataForSEO, Ahrefs, Semrush, Moz | Paid |
| Keyword rankings | DataForSEO, Semrush | Paid |
| Google Business Profile | Google Places API | Pay as you go |

Store keys as Netlify environment variables and read them with
`process.env.YOUR_KEY` inside the function. Never put a key in `public/`.

## Safety notes

- Every URL and every redirect hop is DNS-resolved and checked against private
  IP ranges, so the tool cannot be pointed at localhost, `10.x`, `192.168.x`,
  `169.254.x` or link-local addresses.
- Rate limited to 6 scans per minute per IP. This is per warm function instance
  and is a speed bump, not a wall. If the tool gets abused, move the counter to
  Netlify Blobs or Upstash Redis so it is shared across instances.
- Requests time out at 12 seconds and responses are capped at 2.5 MB.
- The tool identifies itself with a `QuixSiteAudit/1.0` user agent.

## Known limits

- JavaScript-rendered sites (some React/Vue builds) will show low word counts
  and missing headings, because the function reads the served HTML and does not
  run scripts. Worth mentioning to a customer before you show them the report.
- Sites behind Cloudflare bot protection may return 403.
- Only the homepage is analyzed in depth. The sitemap gives site-wide freshness,
  but SEO tags are read from the one page.
