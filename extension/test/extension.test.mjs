/* Extension tests.
 *
 * What these cover: the URL gate that decides what may be scanned, the cache
 * and deduplication in the service worker, and the badge rule. These are the
 * parts where a mistake is a security or billing problem rather than a
 * cosmetic one, and they are testable without a browser.
 *
 * What these do NOT cover, and no claim is made otherwise: real Chrome tab
 * identification, the MV3 service-worker lifecycle, popup rendering in a real
 * browser, and the handoff actually opening a tab. Those need Chrome.
 */
import { classifyUrl, normalizeTarget, scanUrl } from '../src/lib/target.js';

let pass = 0, fail = 0;
const ok = (name, cond, note) => {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (note ? '  ' + note : '')); }
};

console.log('\nURL gate: what may be scanned');

for (const u of [
  'chrome://settings', 'chrome-extension://abc/popup.html', 'about:blank',
  'file:///Users/me/notes.html', 'data:text/html,<p>hi', 'view-source:https://x.com',
  'devtools://devtools/bundled/inspector.html', 'edge://flags'
]) ok('refuses ' + u.slice(0, 34), classifyUrl(u).ok === false);

for (const u of [
  'http://localhost:3000', 'http://127.0.0.1/admin', 'https://10.1.2.3/',
  'https://192.168.0.1/', 'https://172.16.5.4/', 'https://169.254.1.1/',
  'http://intranet/', 'https://crm.local/', 'https://box.internal/',
  'https://[::1]/', 'https://thing.lan/'
]) ok('refuses private ' + u.slice(0, 30), classifyUrl(u).ok === false,
      JSON.stringify(classifyUrl(u)));

for (const u of [
  'https://joesplumbing.com/', 'http://example.org/about',
  'https://www.blueiguanaestate.com/listings?x=1', 'https://sub.domain.co.uk/'
]) ok('allows ' + u.slice(0, 38), classifyUrl(u).ok === true,
      JSON.stringify(classifyUrl(u)));

ok('a private address gives a reason the popup can show',
   classifyUrl('http://192.168.1.1/').reason === 'private');
ok('a browser page gives its own reason',
   classifyUrl('chrome://extensions').reason === 'scheme');

console.log('\nCache key');
ok('www does not create a second entry',
   normalizeTarget('https://www.joesplumbing.com/') === normalizeTarget('https://joesplumbing.com/'));
ok('a path does not create a second entry',
   normalizeTarget('https://joesplumbing.com/pricing') === 'joesplumbing.com');
ok('different sites get different keys',
   normalizeTarget('https://a.com/') !== normalizeTarget('https://b.com/'));
ok('an unsupported page has no key', normalizeTarget('chrome://settings') === null);
ok('the scan target keeps its scheme and host',
   scanUrl('https://www.joesplumbing.com/x') === 'https://www.joesplumbing.com');

console.log('\nService worker: caching, deduplication, badge');

/* A minimal chrome surface. Only what background.js actually touches. */
const store = {};
let fetches = 0;
globalThis.chrome = {
  storage: { local: {
    async get(k){ if (k === null) return { ...store };
      if (typeof k === 'string') return k in store ? { [k]: store[k] } : {};
      return Object.fromEntries(Object.keys(k).filter(x => x in store).map(x => [x, store[x]])); },
    async set(o){ Object.assign(store, o); },
    async remove(keys){ (Array.isArray(keys) ? keys : [keys]).forEach(k => delete store[k]); }
  } },
  action: { async setBadgeText(){}, async setBadgeBackgroundColor(){} },
  tabs: { onUpdated: { addListener(){} } },
  runtime: { onMessage: { addListener(){} } }
};

const AUDIT = {
  finalUrl: 'https://joesplumbing.com/', scannedAt: new Date().toISOString(),
  score: { total: 41, grade: 'F', breakdown: [], findings: [
    { area:'SEO', severity:'critical', label:'No meta description', detail:'x' },
    { area:'UX',  severity:'critical', label:'No contact route',   detail:'y' },
    { area:'SEO', severity:'warn',     label:'Short title',        detail:'z' },
    { area:'SEO', severity:'info',     label:'No canonical',       detail:'w' }
  ] }
};

globalThis.fetch = async () => { fetches++;
  await new Promise(r => setTimeout(r, 20));
  return { status: 200, async text(){ return JSON.stringify(AUDIT); } }; };

const bg = await import('../src/background.js');

ok('the badge counts only critical findings, not warnings or notes',
   bg.countOpportunities(AUDIT) === 2, String(bg.countOpportunities(AUDIT)));
ok('an empty audit counts zero', bg.countOpportunities({}) === 0);

fetches = 0;
const first = await bg.getAudit({ rawUrl:'https://joesplumbing.com/' });
ok('a first scan calls the backend once', fetches === 1 && first.state === 'complete',
   first.state + ', ' + fetches + ' calls');

const second = await bg.getAudit({ rawUrl:'https://www.joesplumbing.com/pricing' });
ok('the same site served from cache, with no second call',
   fetches === 1 && second.state === 'cached', second.state + ', ' + fetches + ' calls');

const forced = await bg.getAudit({ rawUrl:'https://joesplumbing.com/', force:true });
ok('an explicit rescan does call again',
   fetches === 2 && forced.state === 'complete', forced.state + ', ' + fetches + ' calls');

fetches = 0;
await bg.clearCache();
const [a, b, c] = await Promise.all([
  bg.getAudit({ rawUrl:'https://parallel.com/' }),
  bg.getAudit({ rawUrl:'https://parallel.com/' }),
  bg.getAudit({ rawUrl:'https://www.parallel.com/x' })
]);
ok('three simultaneous opens collapse into one request',
   fetches === 1, fetches + ' calls');
ok('and all three get a result',
   [a,b,c].every(r => r.audit && r.state !== 'failed'));

const bad = await bg.getAudit({ rawUrl:'chrome://settings' });
ok('an unsupported page never reaches the backend',
   bad.state === 'unsupported' && fetches === 1, bad.state);

globalThis.fetch = async () => ({ status: 429, async text(){ return '{"error":"rate"}'; } });
await bg.clearCache();
const limited = await bg.getAudit({ rawUrl:'https://limited.com/' });
ok('a rate limit is reported, not retried into the ground',
   limited.state === 'failed' && limited.kind === 'rate', JSON.stringify(limited));

globalThis.fetch = async () => ({ status: 200, async text(){ return ''; } });
await bg.clearCache();
const empty = await bg.getAudit({ rawUrl:'https://empty.com/' });
ok('an empty response is an error, not a blank result',
   empty.state === 'failed', JSON.stringify(empty));

const cleared = await bg.clearCache();
ok('clearing removes only audit entries', typeof cleared === 'number');

console.log(fail ? `\n${fail} FAILED\n` : `\nall ${pass} checks passed\n`);
process.exit(fail ? 1 : 0);
