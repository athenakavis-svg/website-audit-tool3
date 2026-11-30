# WebAuditNow — preservation inventory

Shared checklist for both redesigns: the internal representative application
and the customer-facing report. Nothing listed here may be removed, disabled
or altered in behaviour without explicit approval. Presentation may change
freely; the things below are what the presentation must keep showing.

No credentials appear in this document. The only secret in the repository is
the browser PageSpeed key in `public/config.js`, which is referrer-restricted
by design and is deliberately not reproduced here.

## Rollback

| What | Where |
| --- | --- |
| Backup branch | `pre-redesign-backup` on GitHub |
| Commit | `705cf81` ("Pin the menu below the masthead instead of behind it") |
| Local tag | `pre-redesign-2026-11-29` (the proxy refused to push tags; the branch is the remote copy) |

Restore with `git checkout pre-redesign-backup` or `git reset --hard 705cf81`.

## 1. Serverless functions

| File | Runtime | Purpose | Must keep |
| --- | --- | --- | --- |
| `netlify/functions/audit.js` | CommonJS v1 | The whole scan | Rate limiting, SSRF guards (`isPrivateIp`, `assertPublicHost`), manual redirect following in `safeFetch`, `readCapped`, the time budget (`FETCH_TIMEOUT_MS` 9000, `PROBE_TIMEOUT_MS` 3500, `TOTAL_BUDGET_MS` 7800, `DEADLINE`, `msLeft`, `outOfTime`), parallel probes, `withTimeout` fallbacks |
| `netlify/functions/crawl.mjs` | ESM v2 | Multi-page SEO comparison | Own 8s budget, sitemap read with homepage-link fallback, `choosePages` (max 8, favours shallow and commercial paths, skips tag/category/feed/cart/assets/query strings), `compare` |
| `netlify/functions/prospect.mjs` | ESM v2 | No-website mode | `nameVariants` (strips apostrophes and LLC/Inc suffixes), RDAP availability across com/net/org/co/biz/us/shop/online, MX lookup, resolution check |
| `netlify/functions/places.mjs` | ESM v2 | Google Places | Server-side only so the key never reaches the browser; up to 3 progressively looser queries |
| `netlify/functions/save.mjs` | ESM v2 | Freeze a report | Rate limit, 400 KB cap, field clamping, id allocation with collision retry |
| `netlify/functions/report.mjs` | ESM v2 | Read a saved report | — |
| `netlify/functions/lib/store.mjs` | ESM | Blobs bootstrap | `withStore(fn)` retries the **operation**, not `getStore()`, with explicit siteID/token |

## 2. External services

| Service | Used by | Key required | Notes |
| --- | --- | --- | --- |
| RDAP (`rdap.org`) | `analyzeDomain`, `analyzeBrandDomains`, `prospect.mjs` | No | 404 means unregistered |
| Internet Archive (`web.archive.org`) | `analyzeArchive` | No | Snapshot counts and the old-version link |
| Google PageSpeed Insights (`www.googleapis.com`) | browser, from `public/config.js` | Yes, referrer-restricted | Runs browser-side deliberately: Netlify's 10s synchronous function limit made a server-side call impossible |
| Google Places, New (`places.googleapis.com`) | `places.mjs` | Yes, server-side | Rating, review count, listing status |
| Node `dns` | `analyzeInfra`, SSRF guards | No | MX, NS, reverse DNS |
| Node `tls.connect` | `analyzeTls` | No | `rejectUnauthorized:false` on purpose, so expired and mismatched certificates are reportable rather than thrown |

## 3. Audit checks — 20 analysis units

`analyzeSeo`, `analyzeUx`, `analyzeFreshness`, `analyzeBlog`, `analyzeDomain`,
`analyzeArchive`, `analyzeSocial`, `analyzeInfra`, `analyzeTls`, `analyzeStack`,
`analyzeBrandDomains`, `analyzeIndustry`, `analyzeLocal`, `analyzeContent`,
`analyzeIndexability`, `detectPlatform`, `detectCdn`, `detectPlaceholder`,
`deriveBusiness`, `scoreAudit`.

Detection detail that must survive:

- **Platform** is weighted, not first-match. Websites + Marketing is detected
  via `data-ux`, `x-el`, `w-css-reset` and Starfield markers, not merely the
  `wsimg.com` CDN. WordPress markup outranks Websites + Marketing when both
  match.
- **`detectPlaceholder`** exists to stop parked domains producing nonsense
  scores.
- **`registrableDomain`** handles multi-part suffixes such as `.co.uk`.

## 4. Scoring — do not change

Four areas, 100 points: Search visibility 35, Visitor experience 30,
Site freshness 20, Blog activity 15. **42 scoring rules**, each emitting a
finding with `{ area, severity, label, detail }`. Severities: `critical`,
`warn`, `info`. Grade is derived from the total.

## 5. Products — 24, with 21 trigger rules

Categories: Email, Domains, Websites, Marketing, Security, Hosting, Commerce, Brand.

`wds-wp`, `wds-airo`, `wsm`, `care`, `dms`, `seo`, `m365`, `ssl`, `security`,
`backup`, `domainprot`, `brandtlds`, `domainrenew`, `mwp`, `hosting`,
`wpsupport`, `store`, `payments`, `logo`, `phone`, `vps`, `nodejs`,
`paylinks`, `pos`.

Each product carries `id`, `name`, `cat`, `unit`, `url`, `blurb` and a `when(d, psi)`
trigger returning either a reason string or null. The trigger bodies are the
recommendation rules and are not to be edited.

**12 tier lists** in `TIERS`. Any product can also take a free-typed tier.
**7 billing terms** in `TERMS`. Countable units take a quantity; service units
do not. Domain-category products take pasted exact domain names.

## 6. Quote and proposal

Fields per line: price, term, quantity, tier, detail (domains), plus custom
products with name, blurb, price, term, unit, quantity, tier, detail.
Quote-level: intro note and manual total override.

Calculations: `parseMoney`, `money`, `lineTotal`, `quoteTotals` (groups by
term), `totalsLine`, `termPhrase`. A missing price renders as
"Price to confirm" and must never become $0.

## 7. Report features

- **11 toggleable sections**: quote, recommended, score, fixfirst, fit,
  marketing, healthcare, seo, setup, speed, detail. The disclaimer is
  deliberately not toggleable.
- Two export modes: report and proposal.
- Saved snapshot at `/r/<id>`, served by `report.mjs` from Netlify Blobs.
  Existing URLs must keep working and must keep showing their saved data.
- `window.print()` PDF export with a dedicated print stylesheet.

## 8. Email generator

5 scenarios (after a call, voicemail, first contact, no reply, no website),
3 tones, 3 lengths. Toggles: findings, pricing, book-a-call, open with score,
postscript. Three generated subject alternatives with character counts.
Copy as rich text (HTML clipboard, so the CTA is a real link), copy plain,
copy message only, open in mail app, rewrite.

## 9. Representative profile

First name, last name, title, work email, direct phone (optional), scheduling
link. Stored in browser storage on the device. Feedback form posts to Netlify
Forms with a mailto fallback.

## 10. Rendering functions in `public/app.js`

`auditHtml`, `brandHtml`, `bylineHtml`, `complianceHtml`, `disclaimerHtml`,
`domainHtml`, `emailDraftHtml`, `emailHtml`, `fitHtml`, `infraHtml`,
`marketingHtml`, `nextStepHtml`, `pitchPanelHtml`, `printCoverHtml`,
`printFootHtml`, `prospectHtml`, `psiHtml`, `quoteHtml`, `recommendedHtml`,
`seoDetailHtml`, `shareLinkBarHtml`, `techHeadHtml`.

`recommendedHtml` is currently unused by the customer page (it duplicated
`fitHtml`); the function is retained and the `recommended` toggle still exists.

## 11. Saved report schema

```
{ version, savedAt, mode: 'report'|'proposal',
  author: { name, title, email, phone, booking },
  audit, psi, places, crawl, prospect,
  products: [id],
  include: { <section>: bool },
  quote: { prices, terms, qty, tier, detail, customs[], intro, total } }
```

Older records may lack `tier`, `detail`, `include` or `mode`. The reader must
keep tolerating their absence rather than inventing defaults.

## 12. Compatibility rules carried into the redesign

- The scan, scoring and triggers are untouched. Only presentation changes.
- Nothing internal reaches `/r/<id>`: the public page is given only the saved
  record, and that record is built server-side from an explicit field list.
- Private call notes, dismissed opportunities and "mark discussed" state are
  internal and must never be written into the saved record.
