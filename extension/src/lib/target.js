/* Deciding what may be scanned, and under what name.
 *
 * Two jobs, both security-relevant:
 *   1. Reject anything that is not a public website, before it ever reaches
 *      the backend. The audit function has its own SSRF guards; this is the
 *      first of two gates, not the only one.
 *   2. Reduce a URL to one stable key, so a cached result is matched to the
 *      site it came from and never shown against a different one.
 */

const BAD_SCHEME = /^(chrome|chrome-extension|edge|about|file|data|blob|view-source|devtools|moz-extension):/i;

/* Hostnames that resolve inside a network rather than on the public internet.
 * DNS resolution still happens server-side; this catches the obvious cases
 * without a lookup so the request is never made at all. */
const PRIVATE_HOST = new RegExp([
  '^localhost$', '^127\\.', '^0\\.0\\.0\\.0$', '^10\\.',
  '^192\\.168\\.', '^169\\.254\\.',
  '^172\\.(1[6-9]|2[0-9]|3[01])\\.',
  '^\\[?::1\\]?$', '^\\[?f[cd][0-9a-f]{2}:', '^\\[?fe80:'
].join('|'), 'i');

/* No dot means a single-label name: an intranet host, not a public site. */
const NO_PUBLIC_SUFFIX = host => !host.includes('.');

const LOCAL_TLD = /\.(local|internal|localdomain|lan|home|corp|intranet|test|invalid|example)$/i;

export function classifyUrl(rawUrl){
  if (!rawUrl) return { ok:false, reason:'blank', message:'No page is open in this tab.' };

  if (BAD_SCHEME.test(rawUrl))
    return { ok:false, reason:'scheme',
             message:'This is a browser page, not a website. Open a customer site and try again.' };

  let u;
  try { u = new URL(rawUrl); }
  catch { return { ok:false, reason:'parse', message:'That address could not be read.' }; }

  if (u.protocol !== 'https:' && u.protocol !== 'http:')
    return { ok:false, reason:'scheme',
             message:'Only http and https pages can be audited.' };

  const host = u.hostname.toLowerCase();

  if (PRIVATE_HOST.test(host) || NO_PUBLIC_SUFFIX(host) || LOCAL_TLD.test(host))
    return { ok:false, reason:'private',
             message:'That address is on a private or internal network. WebAuditNow only audits public websites.' };

  return { ok:true, host, url: u.protocol + '//' + u.host + u.pathname,
           origin: u.protocol + '//' + u.host };
}

/* The cache key. www and the trailing slash are not meaningful differences,
 * and a path is not either: the audit scans the site, not one page. */
export function normalizeTarget(rawUrl){
  const c = classifyUrl(rawUrl);
  if (!c.ok) return null;
  return c.host.replace(/^www\./, '');
}

/* What gets sent to the backend. */
export function scanUrl(rawUrl){
  const c = classifyUrl(rawUrl);
  return c.ok ? c.origin : null;
}
