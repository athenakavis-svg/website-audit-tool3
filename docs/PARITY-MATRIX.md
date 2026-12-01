# BuzzBoard parity: what can be built free, and what cannot

Research gate for the intelligence upgrade. Nothing is implemented yet. Every
licence, limit and price below was checked against current sources on
1 December 2026; where sources disagree, both figures are given and the
authoritative page is named.

Rollback point for this phase: branch `pre-intelligence-backup`, commit `eb80daf`.

## The three findings that shape everything else

**1. The Wappalyzer lineage is GPL-3.0, and an MIT wrapper does not change
that.** Wappalyzer went closed source; the maintained continuations
(`HTTPArchive/wappalyzer`, `enthec/webappanalyzer`) are GPL-3.0. The MIT
projects people reach for, `rverton/webanalyze` and
`projectdiscovery/wappalyzergo`, are MIT *code* consuming GPL *data*. Shipping
that fingerprint database inside a distributed Chrome extension would put the
extension under GPL obligations.

So: **do not import any Wappalyzer-derived ruleset.** Extend the fingerprints
already written in `audit.js`, which are our own. This is slower than importing
a database of thousands, and it is the only route that does not create a
licensing problem in a product being distributed to colleagues.

**2. Advertising verification cannot be automated for US small businesses.**
The Meta Ad Library API returns only political and social-issue ads outside the
EU and UK; a US commercial ad is simply not in it, even though the website
shows it. Google's Ads Transparency Center has no public API at all, and its
free BigQuery dataset covers only the EEA and Turkey.

So: **no automated advertising verification.** The module detects advertising
*technology* on the page, states plainly that a pixel is not proof of an active
campaign, links to both public transparency sites for a manual check, and
carries the discovery question the brief suggests.

**3. Google Places is no longer covered by a flat credit.** Since 1 March 2025
the $200 monthly credit is gone, replaced by per-SKU free thresholds: 10,000
calls a month for Essentials SKUs, 5,000 for Pro, 1,000 for Enterprise. Text
Search, which `places.mjs` uses, is a Pro SKU at roughly $32 to $35 per 1,000
beyond the free 5,000.

This is the one existing integration with a real bill attached at volume. It is
costed below.

## Matrix

Legend: **Have** already in the tool · **Free** genuinely free at our volumes ·
**Capped** free to a limit · **Paid** costs money · **No** cannot be done
legitimately for free.

| BuzzBoard capability | Have? | Route | Status | Limits and terms |
| --- | --- | --- | --- | --- |
| Technology detection | Yes | Own fingerprints in `audit.js` | Free | Ours, no third-party licence. Extend rather than import |
| Wappalyzer-grade breadth | No | GPL-3.0 rulesets | **No** | Copyleft would cover the distributed extension |
| Performance, accessibility, SEO scores | Yes | PageSpeed Insights API | Capped | 25,000 queries/day per Cloud project, 400 per 100s. No paid tier. Free at every volume below |
| Business listing, rating, reviews | Yes | Google Places (New) Text Search | **Paid at volume** | Pro SKU. 5,000 free/month, then ~$32–35 per 1,000 |
| Security headers grade | Partly | MDN HTTP Observatory v2 | Free | No key. One new scan per host per minute, cached otherwise. Scan history is public |
| TLS and certificate | Yes | Node `tls` | Free | Ours |
| Domain, registrar, age, expiry | Yes | RDAP | Free | No key, no quota published |
| DNS, MX, SPF, DMARC | Partly | Node `dns` + DoH | Free | DMARC and SPF are new; both are plain TXT lookups |
| Website history | Yes | Internet Archive | Free | Courtesy service, no SLA |
| Structured data, business profile | Partly | Our own parser on HTML we already fetch | Free | Schema.org is a vocabulary, not a service |
| Competitor discovery | No | Google Places nearby + category | **Paid at volume** | Same Pro SKU. Must be an explicit action |
| Competitor discovery, free route | No | Overpass API | Capped, **unsuitable** | Policy: a regular application should stay under ~100 queries/day *in total*. Not per-audit viable |
| Advertising verification | No | Meta Ad Library API | **No** | Political and issue ads only outside EU/UK; ~200 calls/hour; identity verification |
| Advertising verification | No | Google Ads Transparency | **No** | No public API. BigQuery dataset is EEA and Turkey only |
| Advertising technology present | Partly | Our own script fingerprints | Free | Detects the pixel, not the campaign |
| Social profile links | Yes | Our own link extraction | Free | Links only |
| Social follower counts, activity | No | Platform APIs | **No** | All require app review and an authorised business relationship |
| Review sentiment | No | VADER, MIT | Free | Pure JS port exists; runs in a function |
| Keyword rankings, traffic, backlinks | No | Commercial SEO APIs only | **No free route** | Offer an unavailable state rather than invent numbers |
| Accessibility detail | Partly | axe-core, MPL-2.0 | Free, **needs a browser** | MPL is file-level copyleft and fine to use. But axe needs a real DOM; Netlify functions stop at 10s. Lighthouse accessibility via PSI already covers much of it |
| Local SEO, NAP consistency | Partly | Our HTML plus Places | Free / Paid | Comparison is ours; the listing side carries the Places cost |
| Industry insight | No | Our own category mapping | Free | Deterministic guidance only, no invented statistics |
| Conversation assistant | Partly | Existing TALK + templates | Free | Deterministic. No AI provider, so nothing leaves the tool |
| Self-hosted AI (Ollama) | No | — | **No** | Cannot run in a Netlify function. Would need separate paid hosting |

## Cost at volume

Assuming one audit touches PSI once and Places once.

| Monthly audits | PageSpeed | Places Text Search | Everything else | Total |
| --- | --- | --- | --- | --- |
| 100 | $0 | $0 (within 5,000) | $0 | **$0** |
| 1,000 | $0 | $0 (within 5,000) | $0 | **$0** |
| 10,000 | $0 | 5,000 billable ≈ **$160–175** | $0 | **≈$160–175** |

Competitor comparison multiplies the Places figure by however many competitors
are pulled, which is exactly why the brief wants it behind an explicit action.
At three competitors per audit, 10,000 audits would be 40,000 Places calls, or
roughly $1,120–1,225 a month. It must never run automatically.

Nothing proposed adds a subscription. The only spend possible is Google Maps
Platform overage, on the key that already exists, and only above 5,000 Places
calls a month.

## What I propose building, in order

Everything here is additive. No existing check, score, trigger, product,
endpoint or field is changed.

**Tier 1, free and inside current infrastructure**

1. **Business profile** from Schema.org entities in HTML we already fetch:
   Organization, LocalBusiness, ProfessionalService, Store, Restaurant.
   Name, category, address, phone, hours, service area, business model.
   Everything labelled as parsed, not inferred.
2. **Business summary**, deterministic templates over detected evidence.
3. **Conversion readiness**, adapted to business type, from the HTML we have.
4. **Email infrastructure**: SPF, DMARC and policy from TXT lookups, alongside
   existing MX detection. DKIM reported as "not checked" rather than "missing",
   since a selector is needed.
5. **Security headers** via MDN HTTP Observatory, one scan per host per minute.
6. **Advertising and tracking technology** detection, with the limits stated on
   the card and manual verification links.
7. **Review sentiment** with VADER over the reviews Places already returns,
   labelled sample-based.
8. **Digital opportunity categories**: High relevance, Potential relevance,
   Discovery required. Explainable, not a score, as the brief prefers.

**Tier 2, free but needs care**

9. **Competitor comparison**, explicit action only, default three competitors,
   using the existing engine and Places. Shows missing data as missing.
10. **Local SEO consistency** between site and listing.

**Not building, documented as unavailable**

11. Advertising verification, follower counts, keyword rankings, search traffic,
    backlinks, Wappalyzer-grade detection breadth, any self-hosted AI.

## Approvals I need before going further

1. **Places spend.** Confirmed that the per-SKU free threshold is understood and
   that competitor comparison stays behind an explicit button. No action needed
   unless monthly audits exceed roughly 5,000.
2. **Scope.** Tier 1 is eight modules. Confirm the order, or reorder it.
3. **New endpoints.** Observatory and DoH lookups would be new Netlify
   functions, additive, no change to `audit.js`. Confirm that is acceptable
   rather than extending the existing audit function, which is already close to
   its 10-second budget.

## Sources

- [HTTPArchive/wappalyzer](https://github.com/HTTPArchive/wappalyzer) — GPL-3.0
- [Places API usage and billing](https://developers.google.com/maps/documentation/places/web-service/usage-and-billing)
- [Meta Ad Library API scope](https://www.facebook.com/ads/library/)
- [Google Ads Transparency Center](https://adstransparency.google.com/)
- [mdn/mdn-http-observatory](https://github.com/mdn/mdn-http-observatory)
- [PageSpeed Insights API](https://developers.google.com/speed/docs/insights/v5/get-started)
- [Overpass API usage policy](https://wiki.openstreetmap.org/wiki/Overpass_API)
