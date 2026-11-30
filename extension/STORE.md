# Chrome Web Store submission material

Drafted from what the extension actually does. Nothing here has been submitted,
and Google has not reviewed or approved anything.

## Listing

**Name:** WebAuditNow — Website Audit & Sales Companion

**Short description** (132 max)

> Instant website insights, technology detection, audit findings and sales
> opportunities, powered by WebAuditNow.

**Category:** Productivity · **Language:** English

**Detailed description**

> WebAuditNow reads the website in your current tab and tells you what matters
> about it before the conversation starts.
>
> Open a customer's site, click the icon, and you get their website health
> score, the technology they are already running, what the audit found, and the
> opportunities that follow from it, each with the evidence behind it and a
> question worth asking.
>
> **Overview** — health score, confirmed issues, platform, hosting, registrar,
> email provider, certificate status and what the site is already doing well.
>
> **Technologies** — grouped detection across CMS, hosting and infrastructure,
> domain, professional email, security, analytics and marketing, and business
> functionality such as stores, booking and chat.
>
> **Opportunities** — sorted into confirmed issues, growth, worth asking about,
> and optional. Each card shows the finding that triggered it, so you can see
> why it is there. Anything the scan cannot prove on its own is labelled as a
> question rather than a conclusion.
>
> **One click into the full tool** — Open Full Audit & Quote carries the site
> across so you can build the quote, generate the customer report and draft the
> follow-up email.
>
> Built for outbound representatives who need to understand a business in the
> time it takes them to answer the phone.
>
> Privacy: the extension reads the address of the tab you are on, and only when
> you open it. It does not read page contents, form fields, cookies or browsing
> history, and it sends nothing to anyone except webauditnow.com. Private and
> internal addresses are refused.
>
> WebAuditNow is an independent project. It is not affiliated with, endorsed by
> or produced by GoDaddy.

## Permission justifications

**activeTab** — Reads the URL of the tab the user is viewing at the moment they
open the extension, so the website can be identified without retyping. Chosen
in preference to the `tabs` permission specifically so the extension has no
access to other tabs and no access to browsing history.

**storage** — Stores the user's settings and caches recent audit results in the
browser, so reopening the popup does not re-run a scan the user already paid
for in time and API calls.

**Host permission: `https://webauditnow.com/*`** — The audit backend. This is
the only host the extension contacts. A broad host permission is deliberately
not requested: the extension never communicates with customer websites.

## Data usage disclosure

| Question | Answer |
| --- | --- |
| Collects personally identifiable information | No |
| Collects health information | No |
| Collects financial or payment information | No |
| Collects authentication information | No |
| Collects personal communications | No |
| Collects location | No |
| Collects browsing history | No |
| Collects user activity | No |
| Collects website content | No |

**What is transmitted:** the address of the tab the user explicitly asks to
audit, sent to webauditnow.com over HTTPS. Nothing else.

**Certifications:** data is not sold to third parties; data is not used or
transferred for purposes unrelated to the single stated purpose; data is not
used or transferred to determine creditworthiness or for lending.

**Single purpose:** auditing a website the user chooses and showing the result.

## Privacy policy draft

> **WebAuditNow extension privacy policy**
>
> *What it reads.* When you open the extension, or press scan, it reads the
> address of the tab you are currently viewing. It reads nothing else from that
> page: no content, no form fields, no cookies, no credentials.
>
> *What it sends, and where.* That address is sent to webauditnow.com over
> HTTPS so the audit can run. It is sent nowhere else. The extension contacts no
> other server and contains no analytics or tracking.
>
> *What it refuses.* Addresses on private or internal networks are rejected
> before any request is made, as are browser pages, local files and other
> non-web addresses.
>
> *What it stores.* Audit results and your settings are stored in your own
> browser. You can clear them at any time from the extension's settings page.
> Nothing is stored about which sites you visit when the extension is closed.
>
> *Browsing history.* The extension does not collect, retain or transmit
> browsing history. It has no permission to see tabs other than the one you are
> actively using when you open it.
>
> *Contact.* Questions go to the address on the WebAuditNow settings page.
>
> WebAuditNow is an independent project, not affiliated with or endorsed by
> GoDaddy.

## Screenshots to capture (1280×800)

1. Overview on a real customer site: score, issues, technology, strengths.
2. Technologies tab, groups expanded.
3. Opportunities tab with a card open, showing finding, talking point, question.
4. An unsupported page, showing it refuses gracefully.
5. The settings page.

Use a site you are entitled to audit. No customer names or private data.

## Versioning

`MAJOR.MINOR.PATCH` in `src/manifest.json`, the single source of truth; the
build names the ZIP from it.

- PATCH — fixes, copy, styling.
- MINOR — new surface or capability.
- MAJOR — permission changes or anything a user must re-consent to.

A permission change resets the review. Keep `activeTab` + `storage` + one host
unless there is a documented need.

## Before submitting

- [ ] `node extension/build.js --check` passes
- [ ] Both test files pass
- [ ] Exercised in a real Chrome against the sites in the brief's test list
- [ ] Screenshots taken
- [ ] Privacy policy hosted at a public URL
- [ ] Owner's approval to submit
