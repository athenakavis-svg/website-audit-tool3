# WebAuditNow — Website Audit & Sales Companion

A Chrome extension that reads the site in the current tab, runs it through the
existing WebAuditNow audit backend, and shows what to talk about. It is a
shortcut into the application, not a second copy of it: quoting, proposals,
report URLs and follow-up email all stay in WebAuditNow.

## Install it

```
node extension/build.js
```

Then in Chrome: `chrome://extensions` → turn on **Developer mode** →
**Load unpacked** → choose `extension/dist`.

`extension/webauditnow-extension-v2.0.0.zip` is the same build, packaged for
Chrome Web Store submission. It has not been submitted.

## Test it

```
node extension/test/extension.test.mjs      # URL gate, cache, dedup, badge
node extension/test/popup.test.cjs          # popup renders against a real audit
node extension/build.js --check             # engine parity + no credentials
```

## How it is put together

| File | Does |
| --- | --- |
| `src/manifest.json` | MV3. `activeTab` and `storage` only; hosts limited to webauditnow.com |
| `src/background.js` | Service worker: scanning, caching, deduplication, badge |
| `src/lib/target.js` | Decides what may be scanned and what the cache key is |
| `src/popup.*` | The three tabs |
| `src/options.*` | Settings, stored in this browser |
| `dist/lib/engine.js` | **Copied from `public/app.js` at build time** |

### Why the engine is copied rather than rewritten

The brief requires every existing recommendation rule to be preserved. Rather
than reimplement `matchProducts` and risk the two drifting, the build copies
the application's own `public/app.js` in as `lib/engine.js`. `PRODUCTS`,
`TALK`, `matchProducts` and `oppGroupOf` are therefore literally the same code
that runs in the full tool.

`node extension/build.js --check` hashes the source and fails if `dist` is
stale. That check is the thing that keeps the promise honest; run it in CI.

## What crosses the wire

Only the address of the tab you are looking at, and only when you open the
extension or press scan. It goes to one place: `webauditnow.com`.

The extension does **not** read page contents, form fields, cookies, storage,
passwords or history, does not inject anything into customer sites, and does
not modify them. There is no analytics or tracking in it.

Private and internal destinations are refused before any request is made:
loopback, `10/8`, `172.16/12`, `192.168/16`, link-local, IPv6 loopback and
unique-local, single-label hostnames, and `.local`, `.internal`, `.lan`,
`.corp`, `.intranet`, `.test`. The audit function keeps its own SSRF guards:
this is the first of two gates, not a replacement for the second.

### No credentials in the bundle

There are none, and the build fails if any appear. The practical consequence:
**Google Lighthouse figures are not in the extension.** The application calls
PageSpeed from the browser with a referrer-restricted key, which cannot be
shipped in an extension, and the server-side route is not viable because
Netlify stops a synchronous function at ten seconds. Speed and accessibility
scores remain in the full application. The popup says so rather than leaving a
blank tile.

## Caching and request volume

Results are cached per normalized site (`www.` and the path are ignored, so one
site is one entry). Default lifetime one hour, configurable to 15 minutes,
4 hours or 24 hours, or switched off.

- Opening the popup, switching tabs inside it, reopening it, and the service
  worker restarting all reuse the cache. None of them rescan.
- Simultaneous opens of the same site collapse into one request.
- The refresh icon is the only thing that forces a new scan, besides an
  expired entry.
- A 429 from the backend is reported and not retried.

## The handoff

**Open Full Audit & Quote** passes the validated public website address and
nothing else. No audit payload, no representative details, and deliberately
not the public report id, which is a customer-facing identifier and not an
authorization token.

The application therefore runs its own scan, and a banner says exactly that.
The extension never claims a scan was reused when it was not. A true transfer
would need a new authenticated endpoint holding private audit data; that is a
backend addition and has not been built without approval.

## Permissions, and why each is needed

| Permission | Why |
| --- | --- |
| `activeTab` | Reads the URL of the tab you are on, only when you open the extension. Chosen over `tabs` so there is no access to any other tab, and no access to history |
| `storage` | Caches audit results and your settings in this browser |
| `https://webauditnow.com/*` | The only host contacted. Not `<all_urls>`: the extension never talks to customer sites |

No `scripting`, no content scripts, no `<all_urls>`, no `webNavigation`,
no `cookies`.

## Known limitations

- Lighthouse scores are not available in the popup. See above.
- Technology detection is whatever the existing audit engine detects. The
  extension adds none of its own and fabricates nothing. Something not listed
  may still be present; the popup says so rather than implying absence.
- The handoff passes a URL, not a completed scan.
- The optional Chrome side panel is not built.

## Not verified

Everything below needs a real Chrome and has not been exercised here:

- Loading unpacked, the toolbar icon and badge.
- Real tab identification and favicon handling.
- MV3 service-worker restart behaviour.
- The handoff actually opening or reusing a tab.
- Behaviour against live WordPress, Wix, Shopify, Google Workspace or
  Microsoft 365 sites.

What *has* been exercised is in `extension/test/`: 41 checks on the URL gate,
caching, deduplication, rate-limit handling and the badge rule, and 23 on the
popup rendering against a real audit record, an unsupported page, a backend
failure and a sparse record.

## Rollback

The extension is self-contained in `extension/`. Deleting it changes nothing
about the application. For the repository as a whole, the pre-redesign state is
branch `pre-redesign-backup`, commit `705cf81`.
