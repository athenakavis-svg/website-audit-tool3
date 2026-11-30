// crawl — fetch several pages and compare them.
// Separate from audit.js so it gets its own time budget: the main scan is
// already tight, and the findings here (duplicate titles, missing descriptions
// across pages, thin pages) need more than one request to exist at all.

import dns from 'node:dns/promises';
import net from 'node:net';

const UA = 'QuixSiteAudit/1.0 (+site audit tool; respects robots)';
const MAX_PAGES = 8;
const PAGE_TIMEOUT = 6000;
const BUDGET_MS = 8000;

let DEADLINE = Infinity;
const msLeft = () => DEADLINE - Date.now();
const outOfTime = () => msLeft() <= 300;

const hits = new Map();
function rateLimited(ip){
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < 60_000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 500){
    for (const [k,v] of hits) if (!v.some(t => now - t < 60_000)) hits.delete(k);
  }
  return list.length > 4;
}

const json = (status, obj) => new Response(JSON.stringify(obj), {
  status,
  headers: { 'Content-Type':'application/json', 'Access-Control-Allow-Origin':'*',
             'Access-Control-Allow-Headers':'Content-Type', 'Access-Control-Allow-Methods':'POST, OPTIONS' }
});

function isPrivateIp(ip){
  if (net.isIPv4(ip)){
    const p = ip.split('.').map(Number);
    return p[0]===10 || p[0]===127 || p[0]===0 || (p[0]===169&&p[1]===254)
      || (p[0]===172&&p[1]>=16&&p[1]<=31) || (p[0]===192&&p[1]===168)
      || (p[0]===100&&p[1]>=64&&p[1]<=127) || p[0]>=224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateIp(v.replace('::ffff:',''));
  return v==='::1' || v==='::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}

async function assertPublicHost(hostname){
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(hostname)) throw new Error('blocked');
  if (net.isIP(hostname)){ if (isPrivateIp(hostname)) throw new Error('blocked'); return; }
  const recs = await dns.lookup(hostname, { all:true }).catch(() => []);
  if (!recs.length) throw new Error('unresolved');
  for (const r of recs) if (isPrivateIp(r.address)) throw new Error('blocked');
}

const stripTags = h => h.replace(/<script[\s\S]*?<\/script>/gi,' ')
  .replace(/<style[\s\S]*?<\/style>/gi,' ').replace(/<!--[\s\S]*?-->/g,' ').replace(/<[^>]+>/g,' ');
const decode = s => (s||'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>')
  .replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();

function attr(tag, name){
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`,'i'));
  return m ? decode(m[2] ?? m[3] ?? m[4]) : null;
}

async function fetchPage(url){
  if (outOfTime()) return null;
  try {
    const u = new URL(url);
    await assertPublicHost(u.hostname);
    const res = await fetch(u.href, {
      redirect:'follow', headers:{ 'User-Agent':UA },
      signal: AbortSignal.timeout(Math.min(PAGE_TIMEOUT, Math.max(800, msLeft())))
    });
    const html = await res.text();
    if (!/<html|<body/i.test(html)) return null;
    return { url: res.url || u.href, status: res.status, html: html.slice(0, 600_000) };
  } catch { return null; }
}

function readPage(p){
  const h = p.html;
  const head = (h.match(/<head[\s\S]*?<\/head>/i) || [h])[0];
  const tm = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = tm ? decode(stripTags(tm[1])) : null;

  let description = null, robotsMeta = null;
  for (const t of (h.match(/<meta\b[^>]*>/gi) || [])){
    const n = (attr(t,'name') || '').toLowerCase();
    if (n === 'description') description = attr(t,'content');
    if (n === 'robots') robotsMeta = attr(t,'content');
  }

  const h1s = [...h.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map(m => decode(stripTags(m[1]))).filter(Boolean);
  const body = h.replace(/<(nav|header|footer)[\s\S]*?<\/\1>/gi,' ');
  const words = decode(stripTags(body)).split(/\s+/).filter(w => /[a-z0-9]/i.test(w)).length;

  const canonTag = (h.match(/<link\b[^>]*>/gi) || [])
    .find(t => (attr(t,'rel') || '').toLowerCase().split(/\s+/).includes('canonical'));

  const imgs = h.match(/<img\b[^>]*>/gi) || [];
  const noAlt = imgs.filter(t => { const a = attr(t,'alt'); return a === null || a === ''; }).length;

  let path = p.url;
  try { path = new URL(p.url).pathname || '/'; } catch {}

  return {
    url: p.url, path, status: p.status,
    title, titleLength: title ? title.length : 0,
    description, descriptionLength: description ? description.length : 0,
    h1: h1s[0] || null, h1Count: h1s.length,
    words, images: imgs.length, imagesNoAlt: noAlt,
    canonical: canonTag ? attr(canonTag,'href') : null,
    noindex: /noindex/i.test(robotsMeta || ''),
    schema: (h.match(/application\/ld\+json/gi) || []).length
  };
}

function parseSitemap(xml){
  return [...xml.matchAll(/<loc>([\s\S]*?)<\/loc>/gi)].map(m => decode(m[1])).filter(Boolean);
}

/* Pick pages worth comparing: skip tags, feeds, paginated archives and assets. */
const SKIP = /\.(jpg|jpeg|png|gif|webp|avif|svg|pdf|zip|mp4|mp3|css|js)$|\/(tag|category|author|feed|wp-json|cart|checkout|account|search)\b|\?|#/i;

function choosePages(urls, origin, homeUrl){
  const seen = new Set([homeUrl.replace(/\/$/,'')]);
  const out = [];
  const scored = urls
    .filter(u => { try { return new URL(u).origin === origin && !SKIP.test(u); } catch { return false; } })
    .map(u => {
      let depth = 0, path = '/';
      try { path = new URL(u).pathname; depth = path.split('/').filter(Boolean).length; } catch {}
      // Prefer shallow, money pages first.
      const bonus = /\/(service|services|about|contact|pricing|product|products|shop|book|appointment)/i.test(path) ? -1 : 0;
      return { u, score: depth + bonus };
    })
    .sort((a,b) => a.score - b.score);

  for (const { u } of scored){
    const k = u.replace(/\/$/,'');
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(u);
    if (out.length >= MAX_PAGES - 1) break;
  }
  return out;
}

function compare(pages){
  const issues = [];
  const byTitle = new Map(), byDesc = new Map();

  const push = (map, key, val) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(val);
  };
  for (const p of pages){
    if (p.title)       push(byTitle, p.title.trim().toLowerCase(), p.path);
    if (p.description) push(byDesc,  p.description.trim().toLowerCase(), p.path);
  }

  const dupTitles = [...byTitle.entries()].filter(([,v]) => v.length > 1)
    .map(([title, paths]) => ({ title, paths: paths.slice(0,6), count: paths.length }));
  const dupDescs = [...byDesc.entries()].filter(([,v]) => v.length > 1)
    .map(([description, paths]) => ({ description, paths: paths.slice(0,6), count: paths.length }));

  const missingTitle = pages.filter(p => !p.title).map(p => p.path);
  const missingDesc  = pages.filter(p => !p.description).map(p => p.path);
  const thin         = pages.filter(p => p.words < 250).map(p => ({ path:p.path, words:p.words }));
  const noH1         = pages.filter(p => p.h1Count === 0).map(p => p.path);
  const multiH1      = pages.filter(p => p.h1Count > 1).map(p => ({ path:p.path, count:p.h1Count }));
  const noindexed    = pages.filter(p => p.noindex).map(p => p.path);
  const noSchema     = pages.filter(p => p.schema === 0).map(p => p.path);

  if (dupTitles.length) issues.push({ sev:'high',
    label:`${dupTitles.reduce((n,d)=>n+d.count,0)} pages share a title tag`,
    detail:'Pages with the same title compete with each other, and search engines cannot tell them apart.' });
  if (missingTitle.length) issues.push({ sev:'high',
    label:`${missingTitle.length} page(s) have no title at all`, detail:'Nothing for a search result to show.' });
  if (missingDesc.length) issues.push({ sev:'medium',
    label:`${missingDesc.length} of ${pages.length} pages have no meta description`,
    detail:'Google writes its own snippet for those pages.' });
  if (dupDescs.length) issues.push({ sev:'medium',
    label:`${dupDescs.reduce((n,d)=>n+d.count,0)} pages share a meta description`,
    detail:'Repeated descriptions read as boilerplate and get rewritten by Google.' });
  if (thin.length) issues.push({ sev:'medium',
    label:`${thin.length} of ${pages.length} pages are thin`,
    detail:'Under 250 words gives search engines very little to work with.' });
  if (noH1.length) issues.push({ sev:'medium',
    label:`${noH1.length} page(s) have no main heading`, detail:'The topic of the page is not marked up.' });
  if (noindexed.length) issues.push({ sev:'high',
    label:`${noindexed.length} page(s) are set to noindex`, detail:'These are telling Google not to list them.' });
  if (noSchema.length === pages.length && pages.length > 1) issues.push({ sev:'medium',
    label:'No structured data on any page checked',
    detail:'Schema is what produces business details, ratings and FAQs in search results.' });

  const order = { high:0, medium:1, low:2 };
  issues.sort((a,b) => order[a.sev] - order[b.sev]);

  return { dupTitles, dupDescs, missingTitle, missingDesc, thin, noH1, multiH1, noindexed, issues };
}

export default async (req) => {
  if (req.method === 'OPTIONS') return json(204, {});
  if (req.method !== 'POST')    return json(405, { error:'Use POST.' });

  const ip = req.headers.get('x-nf-client-connection-ip')
    || (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
  if (rateLimited(ip)) return json(429, { error:'Too many crawls. Wait a minute.' });

  let body = {};
  try { body = await req.json(); } catch {}
  const start = (body.url || '').toString().trim();
  if (!start) return json(400, { error:'No address supplied.' });

  let home;
  try { home = new URL(/^https?:\/\//i.test(start) ? start : 'https://' + start); }
  catch { return json(400, { error:'That is not a valid web address.' }); }

  DEADLINE = Date.now() + BUDGET_MS;

  try {
    await assertPublicHost(home.hostname);

    // Prefer the sitemap. Fall back to links on the homepage.
    let urls = [];
    const smCandidates = (body.sitemapUrl ? [body.sitemapUrl] : [])
      .concat([`${home.origin}/sitemap.xml`, `${home.origin}/sitemap_index.xml`]);

    for (const c of [...new Set(smCandidates)].slice(0,3)){
      const r = await fetchSitemap(c);
      if (r && r.length){ urls = r; break; }
    }

    const homePage = await fetchPage(home.href);
    if (!homePage) return json(200, { error:'Could not read the homepage.' });

    if (!urls.length){
      const anchors = homePage.html.match(/<a\b[^>]*href\s*=\s*("([^"]*)"|'([^']*)')/gi) || [];
      urls = anchors.map(a => {
        const h = attr(a, 'href');
        try { return h ? new URL(h, homePage.url).href : null; } catch { return null; }
      }).filter(Boolean);
    }

    const picked = choosePages(urls, home.origin, homePage.url);
    const fetched = await Promise.all(picked.map(u => fetchPage(u)));
    const pages = [readPage(homePage)].concat(fetched.filter(Boolean).map(readPage));

    return json(200, {
      checkedAt: new Date().toISOString(),
      pagesChecked: pages.length,
      pagesAvailable: urls.length,
      pages,
      ...compare(pages)
    });
  } catch (e) {
    return json(200, { error:'The crawl could not be completed: ' + (e.message || 'unknown error') });
  }
};

async function fetchSitemap(url){
  if (outOfTime()) return null;
  try {
    const u = new URL(url);
    await assertPublicHost(u.hostname);
    const res = await fetch(u.href, { redirect:'follow', headers:{ 'User-Agent':UA },
      signal: AbortSignal.timeout(Math.min(4000, Math.max(600, msLeft()))) });
    if (!res.ok) return null;
    const xml = await res.text();
    if (!/<(urlset|sitemapindex)/i.test(xml)) return null;

    if (/<sitemapindex/i.test(xml)){
      const kids = parseSitemap(xml).slice(0, 2);
      const got = await Promise.all(kids.map(async k => {
        const r = await fetch(k, { headers:{ 'User-Agent':UA },
          signal: AbortSignal.timeout(Math.min(3000, Math.max(500, msLeft()))) }).catch(() => null);
        return r && r.ok ? parseSitemap(await r.text()) : [];
      }));
      return got.flat();
    }
    return parseSitemap(xml);
  } catch { return null; }
}
