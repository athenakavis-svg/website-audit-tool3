/* Security headers, via MDN's HTTP Observatory.
 *
 * A separate function on purpose. The audit function is already close to
 * Netlify's ten-second synchronous limit, and Observatory can take several
 * seconds on a slow host. Keeping it apart means a slow or failed header
 * scan can never delay or break the main audit.
 *
 * The service is free and needs no key. It allows one new scan per host per
 * minute and returns a cached result otherwise, so there is nothing to pay
 * for and nothing to rate-limit beyond being polite.
 *
 * Note for the record: scan results on Observatory are publicly visible by
 * host. That is a property of the service, not something introduced here,
 * but it is why only the hostname is ever sent, never a path or query.
 */
import dns from 'node:dns/promises';

const API = 'https://observatory-api.mdn.mozilla.net/api/v2/scan';
const TIMEOUT_MS = 8000;

const json = (status, obj) => new Response(JSON.stringify(obj), {
  status,
  headers: {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  }
});

const PRIVATE_V4 = [
  /^10\./, /^127\./, /^0\./, /^169\.254\./, /^192\.168\./,
  /^172\.(1[6-9]|2[0-9]|3[01])\./, /^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\./
];
const isPrivateIp = ip =>
  PRIVATE_V4.some(r => r.test(ip)) || /^::1$|^f[cd]|^fe80:/i.test(ip);

/* Same discipline as the audit function: resolve the host and refuse
   anything that lands inside a network, before making any request. */
async function assertPublicHost(host){
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) throw new Error('That is not a public hostname.');
  const addrs = await dns.lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw new Error('That hostname does not resolve.');
  if (addrs.some(a => isPrivateIp(a.address)))
    throw new Error('That hostname points inside a private network.');
}

/* Exported so the shaping can be tested without DNS or a network, which is
   the part most likely to break when the upstream response changes. */
export function shapeObservatory(d, host){
  const tests = (d && d.tests) || {};
  const detail = Object.entries(tests).map(([name, t]) => ({
    name,
    pass: !!(t && t.pass),
    score: t && typeof t.score_modifier === 'number' ? t.score_modifier : null,
    summary: String((t && t.score_description) || '').slice(0, 220)
  }));
  const scan = (d && d.scan) || {};
  return {
    host,
    available: true,
    grade: scan.grade ?? d.grade ?? null,
    score: typeof scan.score === 'number' ? scan.score
         : (typeof d.score === 'number' ? d.score : null),
    testsPassed: scan.tests_passed ?? null,
    testsQuantity: scan.tests_quantity ?? null,
    scannedAt: scan.scanned_at ?? null,
    failed: detail.filter(t => !t.pass).slice(0, 12),
    passed: detail.filter(t => t.pass).map(t => t.name).slice(0, 20),
    source: 'MDN HTTP Observatory',
    sourceUrl: `https://developer.mozilla.org/en-US/observatory/analyze?host=${encodeURIComponent(host)}`,
    limits: 'Grades HTTP security headers only. It does not test the server, ' +
            'the application, or anything behind a login, and a low grade is ' +
            'not evidence that a site has been compromised.'
  };
}

export default async (req) => {
  if (req.method === 'OPTIONS') return json(204, {});
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });

  let body;
  try { body = await req.json(); }
  catch { return json(400, { error: 'Could not read the request.' }); }

  let host = String(body.host || body.url || '').trim();
  try {
    if (/^https?:/i.test(host)) host = new URL(host).hostname;
    host = host.replace(/^www\./i, '').toLowerCase();
  } catch { return json(400, { error: 'That address could not be read.' }); }

  try { await assertPublicHost(host); }
  catch (e) { return json(400, { error: e.message }); }

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${API}?host=${encodeURIComponent(host)}`, {
      method: 'POST', signal: ctl.signal,
      headers: { 'User-Agent': 'WebAuditNow (independent sales tool)' }
    });
    const text = await res.text();
    if (!res.ok || !text.trim())
      return json(200, { host, available: false,
        note: `The header scanner answered ${res.status}. This is a free public service; it is sometimes busy.` });

    let d;
    try { d = JSON.parse(text); }
    catch { return json(200, { host, available: false, note: 'The header scanner returned something unreadable.' }); }

    return json(200, shapeObservatory(d, host));
  } catch (e) {
    return json(200, { host, available: false,
      note: e.name === 'AbortError'
        ? 'The header scanner took too long to answer.'
        : 'The header scanner could not be reached.' });
  } finally {
    clearTimeout(timer);
  }
};
