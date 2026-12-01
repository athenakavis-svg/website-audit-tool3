// audit.js — server-side site analyzer
// Zero dependencies. Runs on Netlify Functions (Node 18+).

const dns = require('dns').promises;
const net = require('net');
const tls = require('tls');

const FETCH_TIMEOUT_MS = 9000;      // main page fetch
const PROBE_TIMEOUT_MS = 3500;      // sitemap / feed / robots probes
const TOTAL_BUDGET_MS = 7800;       // stop all probing before Netlify's 10s cap

let DEADLINE = Infinity;
const msLeft = () => DEADLINE - Date.now();
const outOfTime = () => msLeft() <= 250;
const MAX_BYTES = 2_500_000;
const MAX_REDIRECTS = 5;
const UA = 'QuixSiteAudit/1.0 (+site audit tool; respects robots)';

/* ────────────────────────────────────────────
   Rate limiting (per warm instance)
   ──────────────────────────────────────────── */
const hits = new Map();
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 6;

function rateLimited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < WINDOW_MS);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 500) {
    for (const [k, v] of hits) if (!v.some(t => now - t < WINDOW_MS)) hits.delete(k);
  }
  return list.length > MAX_PER_WINDOW;
}

/* ────────────────────────────────────────────
   SSRF protection
   ──────────────────────────────────────────── */
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    if (p[0] === 10) return true;
    if (p[0] === 127) return true;
    if (p[0] === 0) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
    if (p[0] >= 224) return true;
    return false;
  }
  const v = ip.toLowerCase();
  if (v === '::1' || v === '::') return true;
  if (v.startsWith('fc') || v.startsWith('fd')) return true;
  if (v.startsWith('fe80')) return true;
  if (v.startsWith('::ffff:')) return isPrivateIp(v.replace('::ffff:', ''));
  return false;
}

async function assertPublicHost(hostname) {
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(hostname)) {
    throw new Error('That hostname is not allowed.');
  }
  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) throw new Error('That address is not allowed.');
    return;
  }
  let records;
  try {
    records = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error(`Could not find a site at ${hostname}. Check the spelling.`);
  }
  if (!records.length) throw new Error(`Could not find a site at ${hostname}.`);
  for (const r of records) {
    if (isPrivateIp(r.address)) throw new Error('That address is not allowed.');
  }
}

/* ────────────────────────────────────────────
   Fetching
   ──────────────────────────────────────────── */
async function rawFetch(url, { method = 'GET' } = {}) {
  const ctrl = new AbortController();
  const budget = Math.min(FETCH_TIMEOUT_MS, Math.max(1000, msLeft()));
  const timer = setTimeout(() => ctrl.abort(), budget);
  try {
    return await fetch(url, {
      method,
      redirect: 'manual',
      signal: ctrl.signal,
      headers: { 'User-Agent': UA, 'Accept': '*/*' }
    });
  } finally {
    clearTimeout(timer);
  }
}

// Follows redirects manually so every hop gets an SSRF check.
async function safeFetch(startUrl) {
  const chain = [];
  let current = startUrl;

  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const u = new URL(current);
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only http and https addresses can be scanned.');
    await assertPublicHost(u.hostname);

    const started = Date.now();
    const res = await rawFetch(u.href);
    const elapsed = Date.now() - started;

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error(`The site returned a ${res.status} with no destination.`);
      chain.push({ url: u.href, status: res.status, to: new URL(loc, u.href).href });
      current = new URL(loc, u.href).href;
      continue;
    }

    const body = await readCapped(res);
    return { res, body, finalUrl: u.href, chain, elapsed };
  }
  throw new Error('The site redirected too many times.');
}

async function readCapped(res) {
  const reader = res.body?.getReader?.();
  if (!reader) return await res.text();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    chunks.push(value);
    if (total > MAX_BYTES) { try { reader.cancel(); } catch {} break; }
  }
  return Buffer.concat(chunks.map(c => Buffer.from(c))).toString('utf8');
}

async function tryFetch(url) {
  if (outOfTime()) return null;
  try {
    const u = new URL(url);
    await assertPublicHost(u.hostname);
    const budget = Math.min(PROBE_TIMEOUT_MS, Math.max(500, msLeft()));
    const res = await fetch(u.href, {
      redirect: 'follow',
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(budget)
    });
    if (!res.ok) return null;
    const text = await readCapped(res);
    return { text, url: res.url || u.href, headers: res.headers };
  } catch {
    return null;
  }
}

// Probe several candidate URLs at once and return the first that passes `test`,
// in candidate order. Sequential probing is what blew the function timeout.
async function firstMatch(candidates, test) {
  if (outOfTime()) return null;
  const results = await Promise.all(candidates.map(c => tryFetch(c)));
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (r && test(r)) return r;
  }
  return null;
}

/* ────────────────────────────────────────────
   HTML parsing helpers
   ──────────────────────────────────────────── */
const stripTags = h => h.replace(/<script[\s\S]*?<\/script>/gi, ' ')
                        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
                        .replace(/<!--[\s\S]*?-->/g, ' ')
                        .replace(/<[^>]+>/g, ' ');

const decode = s => (s || '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ').trim();

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? decode(m[2] ?? m[3] ?? m[4]) : null;
}

function metaByName(html, key, type = 'name') {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const t of tags) {
    if ((attr(t, type) || '').toLowerCase() === key.toLowerCase()) {
      return attr(t, 'content');
    }
  }
  return null;
}

function linkRel(html, rel) {
  const tags = html.match(/<link\b[^>]*>/gi) || [];
  return tags.filter(t => (attr(t, 'rel') || '').toLowerCase().split(/\s+/).includes(rel));
}

function headings(html, level) {
  const re = new RegExp(`<h${level}\\b[^>]*>([\\s\\S]*?)<\\/h${level}>`, 'gi');
  return [...html.matchAll(re)].map(m => decode(stripTags(m[1]))).filter(Boolean);
}

/* ────────────────────────────────────────────
   Analyzers
   ──────────────────────────────────────────── */
function analyzeSeo(html, finalUrl) {
  const head = (html.match(/<head[\s\S]*?<\/head>/i) || [html])[0];
  const titleM = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleM ? decode(stripTags(titleM[1])) : null;
  const description = metaByName(html, 'description');
  const h1s = headings(html, 1);
  const h2s = headings(html, 2);
  const h3s = headings(html, 3);

  const imgTags = html.match(/<img\b[^>]*>/gi) || [];
  const missingAlt = imgTags.filter(t => {
    const a = attr(t, 'alt');
    return a === null || a === '';
  });

  const text = decode(stripTags(html.replace(/<(nav|header|footer)[\s\S]*?<\/\1>/gi, ' ')));
  const wordCount = text ? text.split(/\s+/).filter(w => /[a-z0-9]/i.test(w)).length : 0;

  const origin = new URL(finalUrl).origin;
  const anchors = html.match(/<a\b[^>]*href[^>]*>/gi) || [];
  let internal = 0, external = 0;
  for (const a of anchors) {
    const href = attr(a, 'href');
    if (!href || /^(#|mailto:|tel:|javascript:)/i.test(href)) continue;
    try {
      const abs = new URL(href, finalUrl);
      if (abs.origin === origin) internal++; else external++;
    } catch {}
  }

  const canonicalTag = linkRel(html, 'canonical')[0];
  const canonical = canonicalTag ? attr(canonicalTag, 'href') : null;
  const schemaBlocks = (html.match(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>/gi) || []).length;
  const schemaTypes = [...html.matchAll(/"@type"\s*:\s*"([^"]+)"/g)].map(m => m[1]);

  return {
    title,
    titleLength: title ? title.length : 0,
    description,
    descriptionLength: description ? description.length : 0,
    h1s, h1Count: h1s.length, h2Count: h2s.length, h3Count: h3s.length,
    imageCount: imgTags.length,
    imagesMissingAlt: missingAlt.length,
    wordCount,
    internalLinks: internal,
    externalLinks: external,
    canonical,
    robotsMeta: metaByName(html, 'robots'),
    lang: (html.match(/<html\b[^>]*>/i) || []).length ? attr(html.match(/<html\b[^>]*>/i)[0], 'lang') : null,
    ogTitle: metaByName(html, 'og:title', 'property'),
    ogDescription: metaByName(html, 'og:description', 'property'),
    ogImage: metaByName(html, 'og:image', 'property'),
    twitterCard: metaByName(html, 'twitter:card') || metaByName(html, 'twitter:card', 'property'),
    schemaBlocks,
    schemaTypes: [...new Set(schemaTypes)].slice(0, 12),
    favicon: linkRel(html, 'icon').length > 0
  };
}

function analyzeUx(html, headers, elapsed, finalUrl, chain) {
  const viewportTag = metaByName(html, 'viewport');
  const htmlBytes = Buffer.byteLength(html, 'utf8');

  const scripts = (html.match(/<script\b[^>]*src=/gi) || []).length;
  const stylesheets = linkRel(html, 'stylesheet').length;
  const inlineStyles = (html.match(/\bstyle\s*=\s*["']/gi) || []).length;

  const imgTags = html.match(/<img\b[^>]*>/gi) || [];
  const lazyImages = imgTags.filter(t => (attr(t, 'loading') || '').toLowerCase() === 'lazy').length;
  const sizedImages = imgTags.filter(t => attr(t, 'width') && attr(t, 'height')).length;
  const modernFormats = imgTags.filter(t => /\.(webp|avif)(\?|$)/i.test(attr(t, 'src') || '')).length
    + (html.match(/<source\b[^>]*type\s*=\s*["']image\/(webp|avif)["']/gi) || []).length;

  const forms = (html.match(/<form\b/gi) || []).length;
  const bodyText = html;
  const hasTelLink = /href\s*=\s*["']tel:/i.test(bodyText);
  const hasMailLink = /href\s*=\s*["']mailto:/i.test(bodyText);
  const contactWords = /\b(contact|get a quote|request a quote|book now|schedule|call us|free estimate|get started)\b/i.test(decode(stripTags(html)));

  const ctaButtons = (html.match(/<(button|a)\b[^>]*class\s*=\s*["'][^"']*\b(btn|button|cta)\b/gi) || []).length;

  return {
    responseMs: elapsed,
    htmlKb: Math.round(htmlBytes / 1024),
    https: new URL(finalUrl).protocol === 'https:',
    redirectHops: chain.length,
    redirectChain: chain,
    viewport: viewportTag,
    mobileReady: !!viewportTag && /width\s*=\s*device-width/i.test(viewportTag),
    scripts, stylesheets, inlineStyles,
    imageCount: imgTags.length,
    lazyImages, sizedImages, modernFormats,
    forms,
    hasTelLink, hasMailLink, contactWords, ctaButtons,
    compression: headers.get('content-encoding') || null,
    cacheControl: headers.get('cache-control') || null,
    server: headers.get('server') || null,
    poweredBy: headers.get('x-powered-by') || null,
    hsts: !!headers.get('strict-transport-security'),
    xContentType: !!headers.get('x-content-type-options'),
    frameOptions: !!(headers.get('x-frame-options') || /frame-ancestors/i.test(headers.get('content-security-policy') || '')),
    csp: !!headers.get('content-security-policy')
  };
}

function detectPlatform(html, headers) {
  // Weighted signals. Websites + Marketing needs care: GoDaddy serves assets from
  // wsimg.com across all its products, including Managed WordPress, so the CDN
  // alone is not proof. The builder's own markup attributes are.
  const SIGS = [
    ['WordPress', [
      [/\/wp-content\//i, 3], [/\/wp-includes\//i, 3], [/\/wp-json/i, 2],
      [/wp-block-|wp-embed/i, 1], [/name=["']generator["'][^>]*WordPress/i, 4]
    ]],
    ['Websites + Marketing', [
      [/\sdata-ux\s*=\s*["']/i, 4],            // builder's component markup
      [/\bx-el-|\bx-el\b/i, 2],
      [/w-css-reset/i, 2],
      [/data-aid\s*=\s*["'][A-Z0-9_]+["']/,  2],
      [/img\d?\.wsimg\.com\/isteam\//i, 2],
      [/Starfield Technologies/i, 3],
      [/websitebuilder\.godaddy|godaddysites\.com/i, 3]
    ]],
    ['Wix', [
      [/static\.parastorage\.com/i, 4], [/wixstatic\.com/i, 3],
      [/wix-code|_wixCssImports|wixBiSession/i, 3]
    ]],
    ['Squarespace', [
      [/static1\.squarespace\.com/i, 4], [/squarespace-cdn\.com/i, 3],
      [/Static\.SQUARESPACE_CONTEXT/i, 4]
    ]],
    ['Shopify', [
      [/cdn\.shopify\.com/i, 4], [/Shopify\.theme|shopify-features/i, 3]
    ]],
    ['Weebly', [
      [/cdn\d?\.editmysite\.com/i, 4], [/weebly\.com|_W\.configDomain/i, 2]
    ]],
    ['Duda', [
      [/irp\.cdn-website\.com|lirp\.cdn-website\.com/i, 4], [/dmAPI|\bdmRoot\b/i, 2]
    ]],
    ['Webflow', [[/assets-global\.website-files\.com|webflow\.com/i, 3], [/data-wf-page|wf-domain/i, 3]]],
    ['BigCommerce', [[/cdn\d*\.bigcommerce\.com/i, 4]]],
    ['Drupal', [[/Drupal\.settings|drupal-settings-json/i, 4], [/\/sites\/default\/files/i, 2]]],
    ['Joomla', [[/\/media\/jui\/|Joomla!/i, 3]]],
    ['Next.js', [[/\/_next\/static/i, 3]]]
  ];

  const scores = {};
  for (const [name, tests] of SIGS){
    let total = 0;
    for (const [re, weight] of tests) if (re.test(html)) total += weight;
    if (total > 0) scores[name] = total;
  }

  // A GoDaddy-hosted WordPress site can trip a couple of W+M CDN signals.
  // Real WordPress markup outranks them, so drop the weaker claim.
  if (scores['WordPress'] >= 3 && scores['Websites + Marketing'] &&
      scores['Websites + Marketing'] < scores['WordPress']) {
    delete scores['Websites + Marketing'];
  }

  const ranked = Object.entries(scores).sort((a,b) => b[1] - a[1]);
  const gen = metaByName(html, 'generator');

  return {
    detected: ranked.map(([n]) => n).slice(0, 4),
    primary: ranked.length ? ranked[0][0] : null,
    // 4+ means a platform-specific fingerprint matched, not just a shared CDN
    confident: ranked.length ? ranked[0][1] >= 4 : false,
    scores: Object.fromEntries(ranked.slice(0, 4)),
    generator: gen,
    poweredBy: headers.get('x-powered-by')
  };
}

/* ────────────────────────────────────────────
   Freshness: sitemap, feeds, visible dates
   ──────────────────────────────────────────── */
function parseSitemapUrls(xml) {
  return [...xml.matchAll(/<url>([\s\S]*?)<\/url>/gi)].map(m => {
    const loc = (m[1].match(/<loc>([\s\S]*?)<\/loc>/i) || [])[1];
    const mod = (m[1].match(/<lastmod>([\s\S]*?)<\/lastmod>/i) || [])[1];
    return { loc: decode(loc), lastmod: mod ? decode(mod) : null };
  }).filter(u => u.loc);
}

async function analyzeFreshness(origin, html, headers) {
  const out = {
    sitemapFound: false, sitemapUrl: null, pageCount: 0,
    withLastmod: 0, newestLastmod: null, oldestLastmod: null,
    staleOverYear: 0, updatedLast90: 0,
    lastModifiedHeader: headers.get('last-modified') || null,
    robotsTxt: false, sitemapInRobots: null, notes: []
  };

  const robots = await tryFetch(`${origin}/robots.txt`);
  const candidates = [];
  if (robots && !/<html/i.test(robots.text)) {
    out.robotsTxt = true;
    out.robotsBody = robots.text.slice(0, 4000);
    const refs = [...robots.text.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map(m => m[1]);
    if (refs.length) { out.sitemapInRobots = refs[0]; candidates.push(...refs); }
  }
  candidates.push(`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`, `${origin}/sitemap-index.xml`);

  const hit = await firstMatch(
    [...new Set(candidates)].slice(0, 4),
    r => /<(urlset|sitemapindex)/i.test(r.text)
  );
  let xml = null;
  if (hit) { xml = hit.text; out.sitemapUrl = hit.url; out.sitemapFound = true; }

  let urls = [];
  if (xml) {
    if (/<sitemapindex/i.test(xml)) {
      const children = [...xml.matchAll(/<sitemap>[\s\S]*?<loc>([\s\S]*?)<\/loc>/gi)].map(m => decode(m[1]));
      const take = children.slice(0, 3);
      out.notes.push(`Sitemap index with ${children.length} child sitemaps; ${take.length} scanned.`);
      const kids = await Promise.all(take.map(c => tryFetch(c)));
      for (const r of kids) if (r) urls.push(...parseSitemapUrls(r.text));
    } else {
      urls = parseSitemapUrls(xml);
    }
  }

  const now = Date.now();
  const dates = [];
  for (const u of urls) {
    if (!u.lastmod) continue;
    const t = Date.parse(u.lastmod);
    if (!isNaN(t)) dates.push(t);
  }
  out.pageCount = urls.length;
  out.withLastmod = dates.length;
  if (dates.length) {
    dates.sort((a, b) => a - b);
    out.oldestLastmod = new Date(dates[0]).toISOString();
    out.newestLastmod = new Date(dates[dates.length - 1]).toISOString();
    out.staleOverYear = dates.filter(t => now - t > 365 * 864e5).length;
    out.updatedLast90 = dates.filter(t => now - t < 90 * 864e5).length;
  }

  // Fallback: copyright year in footer
  const years = [...decode(stripTags(html)).matchAll(/(?:©|&copy;|copyright)\s*(?:\d{4}\s*[-–]\s*)?(\d{4})/gi)]
    .map(m => parseInt(m[1], 10)).filter(y => y > 2000 && y <= new Date().getFullYear() + 1);
  out.copyrightYear = years.length ? Math.max(...years) : null;

  return out;
}

function parseFeed(xml) {
  const items = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const b = m[1];
    items.push({
      title: decode(stripTags((b.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '')),
      date: (b.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || null,
      link: decode((b.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '')
    });
  }
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)) {
    const b = m[1];
    const linkTag = (b.match(/<link\b[^>]*>/i) || [])[0] || '';
    items.push({
      title: decode(stripTags((b.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '')),
      date: (b.match(/<(?:updated|published)>([\s\S]*?)<\/(?:updated|published)>/i) || [])[1] || null,
      link: attr(linkTag, 'href') || ''
    });
  }
  return items.map(i => ({ ...i, ts: i.date ? Date.parse(i.date) : NaN }))
              .filter(i => !isNaN(i.ts))
              .sort((a, b) => b.ts - a.ts);
}

async function analyzeBlog(origin, html, finalUrl) {
  const out = {
    feedFound: false, feedUrl: null, blogUrlFound: null,
    postCount: 0, latestPostDate: null, latestPostTitle: null,
    daysSinceLastPost: null, postsLast90: 0, postsLast365: 0,
    averageGapDays: null, cadence: 'unknown', recentPosts: []
  };

  const candidates = [];
  for (const t of linkRel(html, 'alternate')) {
    const type = (attr(t, 'type') || '').toLowerCase();
    const href = attr(t, 'href');
    if (href && /(rss|atom|xml)/.test(type)) candidates.push(new URL(href, finalUrl).href);
  }
  candidates.push(
    `${origin}/feed`, `${origin}/rss`, `${origin}/rss.xml`, `${origin}/feed.xml`,
    `${origin}/atom.xml`, `${origin}/blog/feed`, `${origin}/blog/rss.xml`,
    `${origin}/news/feed`, `${origin}/blogs/news.atom`
  );

  let items = [];
  const feedHit = await firstMatch(
    [...new Set(candidates)].slice(0, 8),
    r => /<(rss|feed|channel)\b/i.test(r.text) && parseFeed(r.text).length > 0
  );
  if (feedHit) { items = parseFeed(feedHit.text); out.feedFound = true; out.feedUrl = feedHit.url; }

  // No feed: look for a blog section and read visible dates
  if (!items.length) {
    const blogPaths = ['/blog', '/news', '/articles', '/insights', '/blogs/news'];
    const pages = (await Promise.all(blogPaths.map(bp => tryFetch(origin + bp))))
      .filter(r => r && /<html/i.test(r.text));
    for (const r of pages) {
      out.blogUrlFound = r.url;
      const found = [];
      for (const m of r.text.matchAll(/<time\b[^>]*datetime\s*=\s*["']([^"']+)["']/gi)) found.push(Date.parse(m[1]));
      for (const m of r.text.matchAll(/"(?:datePublished|article:published_time)"\s*:\s*"([^"]+)"/gi)) found.push(Date.parse(m[1]));
      for (const m of r.text.matchAll(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},\s+(20\d{2})\b/gi)) found.push(Date.parse(m[0]));
      const valid = found.filter(t => !isNaN(t)).sort((a, b) => b - a);
      if (valid.length) {
        items = valid.map(ts => ({ ts, title: null, link: null }));
        break;
      }
    }
  }

  if (!items.length) {
    // Is there even a blog link?
    const hasBlogLink = /<a\b[^>]*href\s*=\s*["'][^"']*\/(blog|news|articles|insights)\b/i.test(html);
    out.blogLinkOnHomepage = hasBlogLink;
    return out;
  }

  const now = Date.now();
  out.postCount = items.length;
  out.latestPostDate = new Date(items[0].ts).toISOString();
  out.latestPostTitle = items[0].title || null;
  out.daysSinceLastPost = Math.floor((now - items[0].ts) / 864e5);
  out.postsLast90 = items.filter(i => now - i.ts < 90 * 864e5).length;
  out.postsLast365 = items.filter(i => now - i.ts < 365 * 864e5).length;
  out.recentPosts = items.slice(0, 5).map(i => ({
    title: i.title, link: i.link, date: new Date(i.ts).toISOString()
  }));

  if (items.length > 1) {
    const gaps = [];
    for (let i = 0; i < Math.min(items.length - 1, 10); i++) {
      gaps.push((items[i].ts - items[i + 1].ts) / 864e5);
    }
    const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    out.averageGapDays = Math.round(avg);
    out.cadence = avg <= 10 ? 'weekly or better'
      : avg <= 35 ? 'roughly monthly'
      : avg <= 100 ? 'quarterly'
      : 'sporadic';
  }
  return out;
}


/* ────────────────────────────────────────────
   Domain registration (RDAP — free, no key)
   ──────────────────────────────────────────── */
function registrableDomain(hostname){
  const parts = hostname.replace(/^www\./i,'').split('.');
  if (parts.length <= 2) return parts.join('.');
  const twoLevel = /^(co|com|net|org|gov|edu|ac|or|ne|go)\.[a-z]{2}$/i;
  const last2 = parts.slice(-2).join('.');
  return twoLevel.test(last2) ? parts.slice(-3).join('.') : last2;
}

async function analyzeDomain(hostname){
  const out = {
    domain: registrableDomain(hostname), queried: false,
    registrar: null, created: null, expires: null, updated: null,
    ageYears: null, daysToExpiry: null,
    privacyProtected: null, statuses: [], nameservers: [], dnssec: null
  };
  if (outOfTime()) return out;
  try {
    const res = await fetch(`https://rdap.org/domain/${encodeURIComponent(out.domain)}`, {
      redirect: 'follow',
      headers: { 'User-Agent': UA, 'Accept': 'application/rdap+json' },
      signal: AbortSignal.timeout(Math.min(4000, Math.max(500, msLeft())))
    });
    if (!res.ok) return out;
    const j = await res.json();
    out.queried = true;

    for (const e of (j.events || [])) {
      const d = e.eventDate;
      if (!d) continue;
      if (/registration/i.test(e.eventAction)) out.created = d;
      if (/expiration/i.test(e.eventAction)) out.expires = d;
      if (/last changed|last update of rdap/i.test(e.eventAction) && !out.updated) out.updated = d;
    }

    for (const ent of (j.entities || [])) {
      const roles = (ent.roles || []).map(r => r.toLowerCase());
      const name = (ent.vcardArray?.[1] || []).find(f => f[0] === 'fn')?.[3];
      if (roles.includes('registrar') && name) out.registrar = name;
      if (roles.includes('registrant') && name) {
        out.privacyProtected = /privacy|proxy|redacted|withheld|not disclosed|domains by/i.test(name);
      }
    }
    if (out.privacyProtected === null && /redacted|privacy/i.test(JSON.stringify(j.entities || []))) {
      out.privacyProtected = true;
    }

    out.statuses = (j.status || []).slice(0, 8);
    out.nameservers = (j.nameservers || []).map(n => (n.ldhName || '').toLowerCase()).slice(0, 6);
    out.dnssec = typeof j.secureDNS?.delegationSigned === 'boolean' ? j.secureDNS.delegationSigned : null;

    const now = Date.now();
    if (out.created) {
      const t = Date.parse(out.created);
      if (!isNaN(t)) out.ageYears = Math.floor((now - t) / (365.25 * 864e5));
    }
    if (out.expires) {
      const t = Date.parse(out.expires);
      if (!isNaN(t)) out.daysToExpiry = Math.floor((t - now) / 864e5);
    }
  } catch {}
  return out;
}


/* ────────────────────────────────────────────
   Social presence (free — read from the page)
   ──────────────────────────────────────────── */
const SOCIAL_PLATFORMS = [
  ['Facebook',  /(?:facebook|fb)\.com\/(?!sharer|share|plugins|tr\?)([^\/?#"']+)/i],
  ['Instagram', /instagram\.com\/(?!p\/|explore)([^\/?#"']+)/i],
  ['X',         /(?:twitter|x)\.com\/(?!intent|share|home)([^\/?#"']+)/i],
  ['LinkedIn',  /linkedin\.com\/(?:company|in|school)\/([^\/?#"']+)/i],
  ['YouTube',   /youtube\.com\/(?:c\/|channel\/|user\/|@)([^\/?#"']+)/i],
  ['TikTok',    /tiktok\.com\/@([^\/?#"']+)/i],
  ['Pinterest', /pinterest\.[a-z.]+\/([^\/?#"']+)/i],
  ['Yelp',      /yelp\.com\/biz\/([^\/?#"']+)/i]
];

function analyzeSocial(html){
  const hrefs = [...html.matchAll(/<a\b[^>]*href\s*=\s*("([^"]*)"|'([^']*)')/gi)]
    .map(m => decode(m[2] ?? m[3])).filter(Boolean);

  const found = [];
  for (const [name, re] of SOCIAL_PLATFORMS){
    const hit = hrefs.find(h => re.test(h));
    if (hit){
      const m = hit.match(re);
      found.push({ platform: name, handle: m && m[1] ? decodeURIComponent(m[1]) : null, url: hit });
    }
  }
  const names = found.map(f => f.platform);
  const core = ['Facebook','Instagram'];   // the two that matter most for local business
  return {
    count: found.length,
    platforms: names,
    profiles: found.slice(0, 8),
    missingCore: core.filter(c => !names.includes(c)),
    hasAny: found.length > 0,
    // a bare Facebook link and nothing else is the common "set up once, abandoned" pattern
    minimal: found.length > 0 && found.length <= 1
  };
}

/* ────────────────────────────────────────────
   Wayback Machine (free, no key)
   ──────────────────────────────────────────── */
async function analyzeArchive(domain){
  const out = { queried:false, snapshots:0, firstSeen:null, lastSeen:null,
                yearsTracked:null, snapshotUrl:null, oldSnapshotUrl:null, oldSnapshotYear:null };
  if (outOfTime()) return out;
  try {
    const api = `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(domain)}`
      + `&output=json&fl=timestamp&collapse=timestamp:6&limit=400`;
    const res = await fetch(api, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(Math.min(4000, Math.max(600, msLeft())))
    });
    if (!res.ok) return out;
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length < 2) return out;

    const stamps = rows.slice(1).map(r => r[0]).filter(Boolean).sort();
    if (!stamps.length) return out;

    const toIso = t => `${t.slice(0,4)}-${t.slice(4,6)}-${t.slice(6,8)}`;
    out.queried = true;
    out.snapshots = stamps.length;
    out.firstSeen = toIso(stamps[0]);
    out.lastSeen  = toIso(stamps[stamps.length-1]);
    out.yearsTracked = Math.max(0, new Date(out.lastSeen).getFullYear() - new Date(out.firstSeen).getFullYear());
    out.snapshotUrl = `https://web.archive.org/web/${stamps[stamps.length-1]}/${domain}`;

    // A snapshot from ~5 years ago is the "look how little has changed" exhibit.
    const target = Number(String(new Date().getFullYear() - 5) + '0000000000');
    let best = null;
    for (const t of stamps) if (Number(t) >= target) { best = t; break; }
    if (best){
      out.oldSnapshotUrl = `https://web.archive.org/web/${best}/${domain}`;
      out.oldSnapshotYear = best.slice(0,4);
    }
  } catch {}
  return out;
}

/* ────────────────────────────────────────────
   Who hosts what (free — DNS, reverse DNS, IP RDAP)
   ──────────────────────────────────────────── */

// Matched against nameservers, reverse-DNS names, IP network owner and MX hosts.
const PROVIDERS = [
  [/secureserver\.net|domaincontrol\.com|godaddy/i,        'GoDaddy'],
  [/cloudflare/i,                                           'Cloudflare'],
  [/amazonaws|aws\.?dns|awsdns/i,                           'Amazon Web Services'],
  [/cloudfront/i,                                           'Amazon CloudFront'],
  [/googleusercontent|google(?:hosted|domains)?|1e100\.net|gcp/i, 'Google Cloud'],
  [/azure|microsoft|msedge|trafficmanager/i,                'Microsoft Azure'],
  [/wpengine/i,                                             'WP Engine'],
  [/kinsta/i,                                               'Kinsta'],
  [/bluehost/i,                                             'Bluehost'],
  [/hostgator|websitewelcome/i,                             'HostGator'],
  [/siteground/i,                                           'SiteGround'],
  [/dreamhost/i,                                            'DreamHost'],
  [/inmotionhosting/i,                                      'InMotion Hosting'],
  [/a2hosting/i,                                            'A2 Hosting'],
  [/hostinger|hostinger\.com/i,                             'Hostinger'],
  [/namecheap|registrar-servers|web-hosting\.com/i,         'Namecheap'],
  [/networksolutions|worldnic/i,                            'Network Solutions'],
  [/register\.com/i,                                        'Register.com'],
  [/ionos|1and1|1&1/i,                                      'IONOS'],
  [/liquidweb/i,                                            'Liquid Web'],
  [/rackspace/i,                                            'Rackspace'],
  [/digitalocean/i,                                         'DigitalOcean'],
  [/linode|akamai/i,                                        'Akamai / Linode'],
  [/\bovh\b/i,                                              'OVH'],
  [/hetzner/i,                                              'Hetzner'],
  [/netlify/i,                                              'Netlify'],
  [/vercel|zeit/i,                                          'Vercel'],
  [/github\.io|github\.com/i,                               'GitHub Pages'],
  [/squarespace/i,                                          'Squarespace'],
  [/wixdns|wix\.com|wixsite/i,                              'Wix'],
  [/shopify/i,                                              'Shopify'],
  [/weebly|editmysite/i,                                    'Weebly'],
  [/fastly/i,                                               'Fastly'],
  [/sucuri/i,                                               'Sucuri'],
  [/incapsula|imperva/i,                                    'Imperva'],
  [/wordpress\.com|automattic|wp\.com/i,                    'WordPress.com'],
  [/duda|cdn-website/i,                                     'Duda'],
  [/web\.com/i,                                             'Web.com'],
  [/tucows|opensrs/i,                                       'Tucows']
];

const MAIL_PROVIDERS = [
  [/aspmx.*google|googlemail|google\.com$/i,                'Google Workspace'],
  [/mail\.protection\.outlook\.com|outlook\.com$/i,         'Microsoft 365'],
  [/secureserver\.net/i,                                    'GoDaddy Email'],
  [/zoho/i,                                                 'Zoho Mail'],
  [/proofpoint|pphosted/i,                                  'Proofpoint'],
  [/mimecast/i,                                             'Mimecast'],
  [/messagingengine|fastmail/i,                             'Fastmail'],
  [/mailgun|sendgrid|mandrill/i,                            'a transactional mail service'],
  [/titan\.email|flockmail/i,                               'Titan Email'],
  [/yandex/i,                                               'Yandex Mail'],
  [/improvmx|forwardemail/i,                                'a mail forwarder']
];

function matchProvider(table, ...candidates){
  const hay = candidates.filter(Boolean).join(' ');
  if (!hay) return null;
  for (const [re, name] of table) if (re.test(hay)) return name;
  return null;
}

function detectCdn(headers){
  const h = k => headers.get(k) || '';
  if (h('cf-ray') || /cloudflare/i.test(h('server'))) return 'Cloudflare';
  if (h('x-amz-cf-id') || /cloudfront/i.test(h('via'))) return 'Amazon CloudFront';
  if (/fastly/i.test(h('x-served-by') + h('via') + h('x-cache'))) return 'Fastly';
  if (h('x-akamai-transformed') || /akamai/i.test(h('server') + h('via'))) return 'Akamai';
  if (/sucuri/i.test(h('server') + h('x-sucuri-id'))) return 'Sucuri';
  if (/incap_ses|visid_incap/i.test(h('set-cookie'))) return 'Imperva';
  if (h('x-nf-request-id') || /netlify/i.test(h('server'))) return 'Netlify';
  if (h('x-vercel-id')) return 'Vercel';
  if (/bunnycdn|bunny/i.test(h('server'))) return 'Bunny CDN';
  if (/keycdn/i.test(h('server'))) return 'KeyCDN';
  return null;
}

/* ── Email authentication ─────────────────────────────────────────────
 * SPF and DMARC are public TXT records, so this is an objective reading of
 * what is published, not an opinion about the mail setup.
 *
 * DKIM is deliberately reported as "not checked" rather than "missing":
 * finding a DKIM record requires knowing the selector, and a selector cannot
 * be enumerated from DNS. Saying it is missing when we simply did not look
 * would be wrong, and it is the kind of wrong that sells something.
 */
function analyzeEmailAuth(txtRecords, dmarcRecords, infra){
  const flat = (txtRecords || []).map(r => Array.isArray(r) ? r.join('') : String(r));
  const spfRecords = flat.filter(t => /^v=spf1\b/i.test(t.trim()));
  const dflat = (dmarcRecords || []).map(r => Array.isArray(r) ? r.join('') : String(r));
  const dmarc = dflat.find(t => /^v=DMARC1\b/i.test(t.trim())) || null;

  const out = {
    checked: true,
    spf: { found: spfRecords.length > 0, record: spfRecords[0] || null,
           count: spfRecords.length,
           multiple: spfRecords.length > 1,
           all: null, note: null },
    dmarc: { found: !!dmarc, record: dmarc, policy: null, pct: null,
             reporting: false, note: null },
    dkim: { checked: false,
            note: 'Not checked. A DKIM record can only be found if the selector ' +
                  'is already known, and selectors cannot be listed from DNS. ' +
                  'Absence here is not evidence that DKIM is missing.' },
    provider: infra.emailProvider || null,
    hasMail: infra.hasEmail
  };

  if (out.spf.found){
    const m = out.spf.record.match(/([~\-+?])all\b/i);
    out.spf.all = m ? m[1] : null;
    out.spf.note = m
      ? ({ '-':'Strict: mail from anywhere else should be rejected.',
           '~':'Soft fail: mail from anywhere else is accepted but marked.',
           '+':'Permissive: this allows anyone to send as the domain.',
           '?':'Neutral: the record states no opinion.' })[m[1]] || null
      : 'No all mechanism, so the record does not say what to do with other senders.';
    if (out.spf.multiple)
      out.spf.note = 'More than one SPF record is published. Receivers treat that as ' +
                     'an error, so SPF may be failing entirely.';
  }

  if (dmarc){
    const pol = dmarc.match(/\bp\s*=\s*(none|quarantine|reject)\b/i);
    out.dmarc.policy = pol ? pol[1].toLowerCase() : null;
    const pct = dmarc.match(/\bpct\s*=\s*(\d{1,3})\b/i);
    out.dmarc.pct = pct ? parseInt(pct[1], 10) : null;
    out.dmarc.reporting = /\brua\s*=/i.test(dmarc);
    out.dmarc.note = ({
      none: 'Monitoring only. Nothing is blocked, but reports can be collected.',
      quarantine: 'Failing mail is sent to spam.',
      reject: 'Failing mail is rejected outright, which is the strongest setting.'
    })[out.dmarc.policy] || null;
  }

  return out;
}

async function analyzeInfra(hostname, headers, registrarName){
  const out = {
    ip: null, reverseDns: null,
    hostingProvider: null, networkOwner: null,
    dnsProvider: null, nameservers: [],
    emailProvider: null, mxHosts: [], hasEmail: false,
    cdn: detectCdn(headers),
    registrar: registrarName || null,
    allOneProvider: false
  };
  if (outOfTime()) return out;

  const bare = hostname.replace(/^www\./i, '');

  // DNS lookups run together; each failure is survivable on its own.
  // SPF and DMARC are plain TXT records, so they add a few milliseconds
  // alongside the lookups already in flight rather than a new round trip.
  const [addr, ns, mx, txt, dmarcTxt] = await Promise.all([
    dns.lookup(hostname).catch(() => null),
    dns.resolveNs(bare).catch(() => []),
    dns.resolveMx(bare).catch(() => []),
    dns.resolveTxt(bare).catch(() => []),
    dns.resolveTxt('_dmarc.' + bare).catch(() => [])
  ]);

  if (addr && addr.address){
    out.ip = addr.address;
    const ptr = await dns.reverse(addr.address).catch(() => []);
    out.reverseDns = ptr.length ? ptr[0] : null;
  }

  out.nameservers = (ns || []).map(n => n.toLowerCase()).slice(0, 6);
  out.dnsProvider = matchProvider(PROVIDERS, out.nameservers.join(' '));

  out.mxHosts = (mx || []).sort((a,b) => a.priority - b.priority)
    .map(r => (r.exchange || '').toLowerCase()).filter(Boolean).slice(0, 5);
  out.hasEmail = out.mxHosts.length > 0;
  out.emailProvider = matchProvider(MAIL_PROVIDERS, out.mxHosts.join(' '));
  out.email = analyzeEmailAuth(txt, dmarcTxt, out);

  // Who owns the IP block the site actually sits on.
  if (out.ip && !outOfTime()){
    try {
      const res = await fetch(`https://rdap.org/ip/${encodeURIComponent(out.ip)}`, {
        redirect: 'follow',
        headers: { 'User-Agent': UA, 'Accept': 'application/rdap+json' },
        signal: AbortSignal.timeout(Math.min(3500, Math.max(500, msLeft())))
      });
      if (res.ok){
        const j = await res.json();
        const entityNames = (j.entities || []).map(e =>
          (e.vcardArray?.[1] || []).find(f => f[0] === 'fn')?.[3] || e.handle || ''
        ).filter(Boolean);
        out.networkOwner = j.name || entityNames[0] || null;
      }
    } catch {}
  }

  out.hostingProvider = matchProvider(PROVIDERS, out.reverseDns, out.networkOwner)
    || out.cdn || null;

  // Everything under one roof is a very different conversation from four vendors.
  const set = [out.hostingProvider, out.dnsProvider, out.registrar].filter(Boolean);
  out.allOneProvider = set.length >= 2 && new Set(set).size === 1;

  return out;
}

/* ────────────────────────────────────────────
   SSL certificate (free — read it off the handshake)
   ──────────────────────────────────────────── */
async function analyzeTls(hostname, isHttps){
  const out = {
    checked: false, valid: null, issuer: null, issuerOrg: null,
    subject: null, validFrom: null, validTo: null, daysRemaining: null,
    selfSigned: false, hostnameMatches: null, protocol: null,
    altNames: [], problem: null, freeCert: null
  };
  if (!isHttps || outOfTime()) return out;

  return await new Promise(resolve => {
    let settled = false;
    const done = () => { if (!settled){ settled = true; resolve(out); } };
    const budget = Math.min(5000, Math.max(800, msLeft()));
    const timer = setTimeout(() => { try { socket.destroy(); } catch {} done(); }, budget);

    // rejectUnauthorized stays false on purpose: an expired or mismatched
    // certificate is exactly what we want to report on, not throw away.
    const socket = tls.connect({
      host: hostname, port: 443, servername: hostname,
      rejectUnauthorized: false, timeout: budget
    }, () => {
      try {
        const cert = socket.getPeerCertificate(false);
        out.checked = true;
        out.protocol = socket.getProtocol();
        out.hostnameMatches = !socket.authorizationError
          || !/hostname|altname|common name/i.test(socket.authorizationError);
        out.valid = socket.authorized;
        if (socket.authorizationError) out.problem = String(socket.authorizationError);

        if (cert && cert.valid_to){
          out.issuer    = cert.issuer?.CN || null;
          out.issuerOrg = cert.issuer?.O  || null;
          out.subject   = cert.subject?.CN || null;
          out.validFrom = new Date(cert.valid_from).toISOString();
          out.validTo   = new Date(cert.valid_to).toISOString();
          out.daysRemaining = Math.floor((Date.parse(cert.valid_to) - Date.now()) / 864e5);
          out.selfSigned = !!(cert.issuer && cert.subject &&
            cert.issuer.CN === cert.subject.CN && cert.issuer.O === cert.subject.O);
          out.altNames = String(cert.subjectaltname || '')
            .split(/,\s*/).map(s => s.replace(/^DNS:/, '')).filter(Boolean).slice(0, 8);
          out.freeCert = /let's encrypt|zerossl|cpanel, inc|google trust services/i
            .test([out.issuer, out.issuerOrg].filter(Boolean).join(' '));
        }
      } catch (e) {
        out.problem = e.message || 'Could not read the certificate.';
      }
      clearTimeout(timer);
      try { socket.end(); } catch {}
      done();
    });

    socket.on('error', e => {
      out.checked = true;
      out.valid = false;
      out.problem = e.message || 'The secure connection failed.';
      clearTimeout(timer);
      done();
    });
    socket.on('timeout', () => { try { socket.destroy(); } catch {} clearTimeout(timer); done(); });
  });
}

/* ────────────────────────────────────────────
   Technology stack (free — Wappalyzer-style fingerprinting)

   Wappalyzer's own ruleset went closed-source in 2023 and its API is a paid
   product. These signatures are our own, and deliberately weighted toward
   things that change a sales conversation rather than developer trivia.
   ──────────────────────────────────────────── */
const TECH = [
  // category, label, regex

  /* ── Added for the intelligence upgrade. Additive only: no existing
     fingerprint above was changed or removed. Every pattern here is our
     own, written from each vendor's public install snippet. No Wappalyzer
     or other copyleft ruleset is used. ── */
  ['Advertising', 'TikTok Pixel',          /analytics\.tiktok\.com|ttq\.load\(/i],
  ['Advertising', 'LinkedIn Insight Tag',  /snap\.licdn\.com\/li\.lms-analytics|_linkedin_partner_id/i],
  ['Advertising', 'Pinterest Tag',         /s\.pinimg\.com\/ct\/core\.js|pintrk\(/i],
  ['Advertising', 'Snap Pixel',            /sc-static\.net\/scevent|snaptr\(/i],
  ['Advertising', 'X (Twitter) Pixel',     /static\.ads-twitter\.com\/uwt|twq\(/i],
  ['Advertising', 'Reddit Pixel',          /www\.redditstatic\.com\/ads\/pixel|rdt\(/i],
  ['Advertising', 'Microsoft Ads UET',     /bat\.bing\.com\/bat\.js|uetq/i],
  ['Advertising', 'Criteo',                /static\.criteo\.net/i],
  ['Advertising', 'Taboola',               /cdn\.taboola\.com/i],
  ['Advertising', 'Outbrain',              /widgets\.outbrain\.com/i],

  ['Analytics', 'Mixpanel',                /cdn\.mxpnl\.com|mixpanel\.init/i],
  ['Analytics', 'Heap',                    /cdn\.heapanalytics\.com|heap\.load/i],
  ['Analytics', 'Amplitude',               /cdn\.amplitude\.com|amplitude\.getInstance/i],
  ['Analytics', 'Segment',                 /cdn\.segment\.com\/analytics\.js/i],
  ['Analytics', 'Umami',                   /umami\.is\/script\.js|data-website-id/i],
  ['Analytics', 'Yandex Metrica',          /mc\.yandex\.ru\/metrika/i],
  ['Analytics', 'Crazy Egg',               /script\.crazyegg\.com/i],
  ['Analytics', 'Lucky Orange',            /luckyorange\.com\/w\.js/i],

  ['Email marketing', 'Klaviyo',           /static\.klaviyo\.com|klaviyo\.init/i],
  ['Email marketing', 'ActiveCampaign',    /prism\.app-us1\.com|trackcmp\.net/i],
  ['Email marketing', 'HubSpot',           /js\.hs-scripts\.com|js\.hsforms\.net/i],
  ['Email marketing', 'Omnisend',          /omnisnippet1\.com/i],
  ['Email marketing', 'Brevo',             /sibautomation\.com|sendinblue/i],
  ['Email marketing', 'Drip',              /tag\.getdrip\.com/i],

  ['Payments & store', 'Stripe',           /js\.stripe\.com/i],
  ['Payments & store', 'PayPal',           /www\.paypal(objects)?\.com\/[^"']*(sdk|checkout)/i],
  ['Payments & store', 'Square',           /squareup\.com\/[^"']*sqpaymentform|web\.squarecdn\.com/i],
  ['Payments & store', 'BigCommerce',      /cdn\d*\.bigcommerce\.com/i],
  ['Payments & store', 'Ecwid',            /app\.ecwid\.com|ecwid_script/i],
  ['Payments & store', 'Magento',          /\/static\/version\d+\/frontend\/|Magento_/i],
  ['Payments & store', 'Snipcart',         /cdn\.snipcart\.com/i],
  ['Payments & store', 'Afterpay / Clearpay', /portal\.afterpay\.com|static\.afterpay\.com/i],
  ['Payments & store', 'Klarna',           /x\.klarnacdn\.net/i],
  ['Payments & store', 'Shop Pay',         /shop\.app\/pay|shopify_pay/i],

  ['Booking', 'Lodgify',                   /lodgify\.com/i],
  ['Booking', 'Square Appointments',       /squareup\.com\/appointments/i],
  ['Booking', 'Housecall Pro',             /housecallpro\.com/i],
  ['Booking', 'ServiceTitan',              /servicetitan\.com/i],
  ['Booking', 'OpenTable',                 /opentable\.com\/(widget|restref)/i],
  ['Booking', 'Resy',                      /resy\.com\/(widget|api)/i],
  ['Booking', 'Toast',                     /toasttab\.com/i],

  ['Chat & support', 'Zendesk',            /static\.zdassets\.com|zendesk\.com\/embeddable/i],
  ['Chat & support', 'Crisp',              /client\.crisp\.chat/i],
  ['Chat & support', 'Podium',             /podium\.com\/widget/i],
  ['Chat & support', 'Birdeye',            /birdeye\.com\/(widget|embed)/i],

  ['Security', 'Cloudflare Turnstile',     /challenges\.cloudflare\.com\/turnstile/i],
  ['Security', 'reCAPTCHA',                /www\.google\.com\/recaptcha|recaptcha\/api\.js/i],
  ['Security', 'hCaptcha',                 /hcaptcha\.com\/1\/api\.js/i],
  ['Security', 'Sucuri',                   /sucuri\.net|X-Sucuri-ID/i],
  ['Security', 'Wordfence',                /wordfence|wfls-/i],

  ['Tag management', 'Google Tag Manager', /googletagmanager\.com\/gtm\.js/i],
  ['Tag management', 'Tealium',            /tags\.tiqcdn\.com/i],
  ['Tag management', 'Segment',            /cdn\.segment\.com/i],

  ['Platform', 'Webflow',                  /webflow\.(js|com)|data-wf-(page|site)/i],
  ['Platform', 'Joomla',                   /\/media\/jui\/|com_content|Joomla!/i],
  ['Platform', 'Drupal',                   /drupal\.js|Drupal\.settings|\/sites\/default\/files/i],
  ['Platform', 'Ghost',                    /ghost\.io|content\/themes\/casper/i],
  ['Platform', 'Framer',                   /framerusercontent\.com/i],

  ['Analytics', 'Google Analytics 4',      /gtag\/js\?id=G-|googletagmanager\.com\/gtag/i],
  ['Analytics', 'Universal Analytics',     /google-analytics\.com\/analytics\.js|ga\(['"]create/i],
  ['Analytics', 'Google Tag Manager',      /googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]{4,}/],
  ['Analytics', 'Microsoft Clarity',       /clarity\.ms\/tag/i],
  ['Analytics', 'Hotjar',                  /static\.hotjar\.com|hjSiteSettings/i],
  ['Analytics', 'Plausible',               /plausible\.io\/js/i],
  ['Analytics', 'Fathom',                  /cdn\.usefathom\.com/i],
  ['Analytics', 'Matomo',                  /matomo\.js|piwik\.js/i],

  ['Advertising', 'Meta Pixel',            /connect\.facebook\.net\/[^"']*fbevents|fbq\(['"]init/i],
  ['Advertising', 'Google Ads tag',        /googleadservices\.com|gtag\/js\?id=AW-/i],
  ['Advertising', 'TikTok Pixel',          /analytics\.tiktok\.com/i],
  ['Advertising', 'LinkedIn Insight',      /snap\.licdn\.com\/li\.lms-analytics/i],
  ['Advertising', 'Pinterest Tag',         /ct\.pinterest\.com|pintrk\(/i],
  ['Advertising', 'Microsoft Ads UET',     /bat\.bing\.com\/bat\.js|uetq/i],

  ['Email marketing', 'Mailchimp',         /list-manage\.com|mc\.us\d+\.list-manage|chimpstatic/i],
  ['Email marketing', 'Klaviyo',           /klaviyo\.com\/onsite|static\.klaviyo/i],
  ['Email marketing', 'Constant Contact',  /ctctcdn\.com|constantcontact/i],
  ['Email marketing', 'ConvertKit',        /convertkit\.com|ck\.page/i],
  ['Email marketing', 'ActiveCampaign',    /activehosted\.com|prism\.app-us1/i],
  ['Email marketing', 'HubSpot',           /js\.hs-scripts\.com|hs-analytics\.net/i],
  ['Email marketing', 'Omnisend',          /omnisend\.com|omnisnippet/i],
  ['Email marketing', 'Brevo',             /sibautomation|brevo\.com|sendinblue/i],

  ['Chat & support', 'Intercom',           /widget\.intercom\.io|intercomSettings/i],
  ['Chat & support', 'Tawk.to',            /embed\.tawk\.to/i],
  ['Chat & support', 'Crisp',              /client\.crisp\.chat/i],
  ['Chat & support', 'Zendesk',            /static\.zdassets\.com|zendesk\.com\/embeddable/i],
  ['Chat & support', 'LiveChat',           /cdn\.livechatinc\.com/i],
  ['Chat & support', 'Tidio',              /code\.tidio\.co/i],
  ['Chat & support', 'Drift',              /js\.driftt\.com/i],
  ['Chat & support', 'Podium',             /podium\.com\/widget|connect\.podium/i],
  ['Chat & support', 'Facebook Messenger', /connect\.facebook\.net[^"']*customerchat/i],

  ['Booking', 'Calendly',                  /calendly\.com/i],
  ['Booking', 'Acuity Scheduling',         /acuityscheduling\.com/i],
  ['Booking', 'Square Appointments',       /squareup\.com\/appointments|square\.site\/book/i],
  ['Booking', 'Mindbody',                  /mindbodyonline\.com/i],
  ['Booking', 'Vagaro',                    /vagaro\.com/i],
  ['Booking', 'Booksy',                    /booksy\.com/i],
  ['Booking', 'Setmore',                   /setmore\.com/i],
  ['Booking', 'OpenTable',                 /opentable\.com\/(widget|restref)/i],
  ['Booking', 'Resy',                      /resy\.com\/(widget|cities)/i],
  ['Booking', 'Housecall Pro',             /housecallpro\.com/i],
  ['Booking', 'Jobber',                    /getjobber\.com|jobber\.com\/book/i],

  ['Payments & store', 'Shopify',          /cdn\.shopify\.com|Shopify\.theme/i],
  ['Payments & store', 'WooCommerce',      /woocommerce|wc-ajax/i],
  ['Payments & store', 'Stripe',           /js\.stripe\.com/i],
  ['Payments & store', 'PayPal',           /paypal\.com\/sdk|paypalobjects/i],
  ['Payments & store', 'Square',           /squarecdn\.com|js\.squareup\.com/i],
  ['Payments & store', 'Toast',            /toasttab\.com/i],
  ['Payments & store', 'Clover',           /clover\.com\/online-ordering/i],
  ['Payments & store', 'GoDaddy Payments', /poynt\.net|godaddy\.com\/payments/i],

  ['Reviews', 'Trustpilot',                /widget\.trustpilot\.com/i],
  ['Reviews', 'Yotpo',                     /staticw2\.yotpo\.com|yotpo\.com\/widget/i],
  ['Reviews', 'Birdeye',                   /birdeye\.com/i],
  ['Reviews', 'Judge.me',                  /judge\.me/i],
  ['Reviews', 'Google Reviews widget',     /elfsight[^"']*google-reviews|reviewsonmywebsite/i],

  ['Page builder', 'Elementor',            /elementor-frontend|\/elementor\//i],
  ['Page builder', 'Divi',                 /et_pb_|\/themes\/Divi\//i],
  ['Page builder', 'WPBakery',             /js_composer|vc_row/i],
  ['Page builder', 'Beaver Builder',       /fl-builder/i],
  ['Page builder', 'Gutenberg blocks',     /wp-block-[a-z]/i],

  ['Framework', 'React',                   /react(?:-dom)?(?:\.production)?\.min\.js|__REACT_DEVTOOLS|data-reactroot/i],
  ['Framework', 'Next.js',                 /\/_next\/static/i],
  ['Framework', 'Vue',                     /vue(?:\.runtime)?\.min\.js|data-v-[0-9a-f]{8}/i],
  ['Framework', 'Angular',                 /ng-version=|angular(?:\.min)?\.js/i],
  ['Framework', 'jQuery',                  /jquery[.-]?\d|jquery(?:\.min)?\.js/i],
  ['Framework', 'Bootstrap',               /bootstrap(?:\.min)?\.(?:css|js)/i],
  ['Framework', 'Tailwind CSS',            /tailwind(?:\.min)?\.css|cdn\.tailwindcss/i],

  ['Accessibility', 'accessiBe',           /acsbapp\.com|accessibe\.com/i],
  ['Accessibility', 'UserWay',             /userway\.org/i],
  ['Accessibility', 'AudioEye',            /audioeye\.com/i],

  ['CRM', 'Salesforce',                    /force\.com|salesforce\.com\/embedded/i],
  ['CRM', 'Zoho',                          /zohopublic|zoho\.com\/crm/i],

  ['Maps & local', 'Google Maps',          /maps\.googleapis\.com|maps\.google\.com\/maps\?/i],
  ['Maps & local', 'Mapbox',               /api\.mapbox\.com/i]
];

function analyzeStack(html, headers){
  const hay = html + '\n' + [...headers].map(([k,v]) => k + ': ' + v).join('\n');
  const byCategory = {};
  const flat = [];

  for (const [cat, label, re] of TECH){
    if (!re.test(hay)) continue;
    (byCategory[cat] ||= []).push(label);
    flat.push({ category: cat, name: label });
  }

  // Deduplicate overlapping analytics claims: GA4 supersedes Universal.
  if (byCategory['Analytics']?.includes('Google Analytics 4')){
    byCategory['Analytics'] = byCategory['Analytics'].filter(x => x !== 'Universal Analytics');
  }

  const has = cat => (byCategory[cat] || []).length > 0;
  return {
    count: flat.length,
    categories: byCategory,
    technologies: flat.slice(0, 40),
    // the gaps that matter commercially
    hasAnalytics: has('Analytics'),
    hasAdPixel: has('Advertising'),
    hasEmailTool: has('Email marketing'),
    hasChat: has('Chat & support'),
    hasBooking: has('Booking'),
    hasStore: has('Payments & store'),
    hasReviews: has('Reviews'),
    // spending on ads with nothing measuring the result
    adsWithoutAnalytics: has('Advertising') && !has('Analytics'),
    advertising: advertisingIntel(byCategory)
  };
}

/* Advertising intelligence.
 *
 * A pixel on a page proves the tag is installed. It does not prove a campaign
 * is running, was ever running, or is spending anything. Neither Meta nor
 * Google exposes an API that could verify that for a US small business: Meta's
 * Ad Library API returns political and issue ads only outside the EU and UK,
 * and Google's Ads Transparency Center has no public API at all. So this
 * returns what was seen, says plainly that it is not verification, and carries
 * the links for a human to check in ten seconds.
 */
function advertisingIntel(byCategory){
  const pixels = byCategory['Advertising'] || [];
  const tags   = byCategory['Tag management'] || [];
  const stats  = byCategory['Analytics'] || [];

  const PLATFORM = {
    'Meta Pixel': 'Meta', 'TikTok Pixel': 'TikTok',
    'LinkedIn Insight Tag': 'LinkedIn', 'Pinterest Tag': 'Pinterest',
    'Snap Pixel': 'Snapchat', 'X (Twitter) Pixel': 'X',
    'Reddit Pixel': 'Reddit', 'Google Ads tag': 'Google Ads',
    'Microsoft Ads UET': 'Microsoft Ads'
  };
  const platforms = [...new Set(pixels.map(p => PLATFORM[p]).filter(Boolean))];

  return {
    // 1. technology detected
    pixels,
    platforms,
    tagManagers: tags,
    measurement: stats,
    // 2. public activity independently verified: never, by design
    campaignVerified: false,
    verificationAvailable: false,
    whyNot: 'Advertising activity cannot be confirmed automatically. Meta\u2019s ad ' +
            'library API covers only political and issue ads outside the EU and UK, ' +
            'and Google\u2019s Ads Transparency Center has no public API.',
    // 3. where a person can check in a few seconds
    checkLinks: [
      { label: 'Google Ads Transparency Center', url: 'https://adstransparency.google.com/' },
      { label: 'Meta Ad Library', url: 'https://www.facebook.com/ads/library/' }
    ],
    // 4. what to ask, since the scan cannot answer it
    ask: 'Are you running any paid advertising on Google or social media at the moment?',
    // an installed pixel with nothing measuring outcomes is a real observation
    pixelWithoutMeasurement: pixels.length > 0 && stats.length === 0
  };
}

/* ────────────────────────────────────────────
   Brand protection: who owns the matching extensions
   DNS first (fast), then RDAP only for the ones that did not resolve, to tell
   "nobody has it" apart from "registered but parked".
   ──────────────────────────────────────────── */
const BRAND_TLDS = ['com','net','org','co','biz','info','us','shop','online','store'];

async function analyzeBrandDomains(hostname){
  const out = { checked:false, base:null, owned:[], taken:[], available:[], unknown:[], note:null };
  if (outOfTime()) return out;

  const reg = registrableDomain(hostname.replace(/^www\./i, ''));
  const dot = reg.indexOf('.');
  if (dot < 1) return out;
  const base = reg.slice(0, dot);
  const ownTld = reg.slice(dot + 1);
  out.base = base;

  // Their own extension first, then the ones a small business would care about.
  const candidates = BRAND_TLDS.filter(t => t !== ownTld).slice(0, 8);
  if (!candidates.length) return out;

  const names = candidates.map(t => `${base}.${t}`);

  // Does it resolve? Resolving is proof it is taken and in use.
  const resolved = await Promise.all(names.map(async n => {
    try { const r = await dns.resolve4(n); return r && r.length ? n : null; }
    catch { return null; }
  }));

  const live = new Set(resolved.filter(Boolean));
  const toProbe = names.filter(n => !live.has(n)).slice(0, 6);

  // Not resolving could mean unregistered, or registered and parked. RDAP settles it.
  const probes = await Promise.all(toProbe.map(async n => {
    if (outOfTime()) return [n, 'unknown'];
    try {
      const res = await fetch(`https://rdap.org/domain/${encodeURIComponent(n)}`, {
        redirect: 'follow',
        headers: { 'User-Agent': UA, 'Accept': 'application/rdap+json' },
        signal: AbortSignal.timeout(Math.min(3000, Math.max(400, msLeft())))
      });
      if (res.status === 404) return [n, 'available'];
      if (res.ok) return [n, 'registered'];
      return [n, 'unknown'];
    } catch { return [n, 'unknown']; }
  }));

  for (const n of names){
    if (live.has(n)) { out.taken.push(n); continue; }
    const hit = probes.find(p => p[0] === n);
    if (!hit) { out.unknown.push(n); continue; }
    if (hit[1] === 'available') out.available.push(n);
    else if (hit[1] === 'registered') out.taken.push(n);
    else out.unknown.push(n);
  }

  out.checked = out.available.length + out.taken.length > 0;
  out.owned = [reg];
  if (out.unknown.length) out.note = 'Some extensions could not be checked.';
  return out;
}

/* ────────────────────────────────────────────
   Regulated industry detection

   This answers "is this likely a covered entity and are there observable
   risks", NOT "are they compliant". Compliance is BAAs, risk analyses,
   training, policies and access controls, none of which is visible from
   outside a website. Nothing here produces a compliance verdict.
   ──────────────────────────────────────────── */

// Provider types whose records are PHI when billed electronically.
const CLINICAL_TERMS = [
  'dentist','dental','orthodont','endodont','periodont','oral surgeon',
  'chiropract','physical therapy','physiotherap','occupational therapy',
  'pediatric','dermatolog','optometr','ophthalmolog','audiolog',
  'psychiatr','psycholog','therapist','counseling','counselling','behavioral health',
  'mental health','substance abuse treatment','addiction treatment',
  'primary care','family practice','family medicine','internal medicine',
  'urgent care','walk-in clinic','medical clinic','medical center','physician',
  'surgeon','surgical','cardiolog','oncolog','neurolog','orthopedic','orthopaedic',
  'podiatr','urolog','gastroenterolog','rheumatolog','endocrinolog','nephrolog',
  'obstetric','gynecolog','ob/gyn','fertility clinic','midwife',
  'nurse practitioner','physician assistant','medical practice','health clinic',
  'home health','hospice','nursing home','assisted living','skilled nursing',
  'pharmacy','pharmacist','medical laborator','pathology lab','diagnostic imaging',
  'radiolog','sleep clinic','dialysis','infusion center','wound care',
  'allerg','immunolog','pulmonolog','hematolog','speech therapy','speech patholog'
];

// Suggests they bill insurance electronically, which is what pulls a provider
// into covered-entity status. A cash-only practice may not be one.
const BILLING_TERMS = [
  'insurance accepted','we accept most insurance','accepts insurance','in-network',
  'out-of-network','medicare','medicaid','copay','co-pay','deductible',
  'insurance verification','file a claim','bill your insurance','cigna','aetna',
  'blue cross','unitedhealthcare','humana','tricare'
];

const PATIENT_TERMS = [
  'patient portal','new patient','patient forms','patient login','our patients',
  'book an appointment','request an appointment','schedule an appointment',
  'telehealth','telemedicine','notice of privacy practices','hipaa',
  'prescription','refill','medical records','health history','intake form'
];

// Practice-management and portal platforms. Strong signal on their own.
const HEALTH_VENDORS = [
  ['Epic MyChart',     /mychart|epic\.com/i],
  ['Athenahealth',     /athenahealth/i],
  ['NextGen',          /nextgen(?:healthcare)?\.com/i],
  ['SimplePractice',   /simplepractice/i],
  ['Jane App',         /janeapp\.com/i],
  ['Kareo / Tebra',    /kareo|tebra\.com/i],
  ['Dentrix',          /dentrix/i],
  ['Open Dental',      /opendental/i],
  ['Zocdoc',           /zocdoc/i],
  ['Phreesia',         /phreesia/i],
  ['Luma Health',      /lumahealth/i],
  ['Solutionreach',    /solutionreach/i],
  ['Weave',            /getweave\.com/i],
  ['DrChrono',         /drchrono/i],
  ['eClinicalWorks',   /eclinicalworks/i],
  ['Practice Fusion',  /practicefusion/i],
  ['Doxy.me',          /doxy\.me/i],
  ['Healthie',         /gethealthie/i],
  ['IntakeQ',          /intakeq/i],
  ['Updox',            /updox/i]
];

// HIPAA covers people, not animals. A vet practice is not a covered entity.
const NOT_COVERED = [
  ['veterinar', 'Veterinary practice. Animal records are not PHI, so HIPAA does not apply.'],
  ['animal hospital', 'Animal hospital. Animal records are not PHI, so HIPAA does not apply.'],
  ['pet clinic', 'Pet clinic. Animal records are not PHI, so HIPAA does not apply.'],
  ['personal train', 'Fitness business. Generally not a covered entity unless it bills health plans.'],
  ['yoga studio', 'Fitness business. Generally not a covered entity unless it bills health plans.'],
  ['gym membership', 'Fitness business. Generally not a covered entity unless it bills health plans.']
];

function analyzeIndustry(html, stack, ux){
  const text = decode(stripTags(html)).toLowerCase();
  const raw  = html.toLowerCase();

  const hit = (list, hay) => list.filter(t => hay.includes(t));
  const clinical = hit(CLINICAL_TERMS, text).slice(0, 6);
  const billing  = hit(BILLING_TERMS, text).slice(0, 5);
  const patient  = hit(PATIENT_TERMS, text).slice(0, 6);
  const vendors  = HEALTH_VENDORS.filter(([, re]) => re.test(raw)).map(([n]) => n);

  const exempt = NOT_COVERED.find(([t]) => text.includes(t));

  // Weighted, because one stray word should not flag a business as clinical.
  let score = 0;
  score += Math.min(clinical.length, 3) * 3;
  score += Math.min(patient.length, 3) * 2;
  score += Math.min(billing.length, 2) * 3;
  score += vendors.length * 4;

  const out = {
    healthcare: false, confidence: 'none', score,
    clinicalTerms: clinical, billingTerms: billing, patientTerms: patient,
    vendors, exemptNote: exempt ? exempt[1] : null,
    likelyCoveredEntity: false, risks: [], portalLink: null
  };

  if (exempt && score < 12) return out;
  if (score < 6) return out;

  out.healthcare = true;
  out.confidence = score >= 14 ? 'strong' : score >= 9 ? 'likely' : 'possible';
  // Billing or a practice-management platform is what suggests covered-entity status.
  out.likelyCoveredEntity = billing.length > 0 || vendors.length > 0;

  /* ── observable risks only ── */
  const st = stack || {}, u = ux || {};

  if (!u.https){
    out.risks.push({ level:'high', label:'The site is not served over HTTPS',
      detail:'Anything a visitor types, including health details, travels unencrypted.' });
  }

  const trackers = []
    .concat(st.categories?.['Advertising'] || [])
    .concat(st.categories?.['Analytics'] || []);
  if (trackers.length){
    out.risks.push({ level: (st.categories?.['Advertising']||[]).length ? 'high' : 'medium',
      label:`Third-party tracking on a site with health content (${trackers.slice(0,3).join(', ')})`,
      detail:'Tracking technologies on pages where patients identify themselves or describe conditions have been a focus of regulator attention and litigation in healthcare. Worth raising with whoever handles their compliance.' });
  }

  if (u.forms > 0 && !u.https){
    out.risks.push({ level:'high', label:'A form collects information over an insecure connection',
      detail:'Any intake or contact form here is submitting in the clear.' });
  }

  const portal = html.match(/<a\b[^>]*href\s*=\s*("([^"]*)"|'([^']*)')[^>]*>(?:(?!<\/a>)[\s\S])*?(patient portal|patient login|my ?chart|patient access)/i);
  if (portal){
    const href = decode(portal[2] ?? portal[3] ?? '');
    out.portalLink = href || null;
    if (/^http:\/\//i.test(href)){
      out.risks.push({ level:'high', label:'The patient portal link is not secure',
        detail:'The link points to an unencrypted address.' });
    }
  }

  return out;
}

/* ────────────────────────────────────────────
   Local SEO, indexability and content focus (free, mostly no extra requests)
   ──────────────────────────────────────────── */

const STOPWORDS = new Set(('a the and or but if then than that this these those of in on at to for with from by '+
 'is are was were be been being have has had do does did will would can could should may might must shall '+
 'we you they it he she i our your their its his her us them me my more most some any all no not so very '+
 'about into over under out up down off again further once here there when where why how what which who whom '+
 'as also just only own same such too s t don now get got go goes going make makes made new best great good '+
 'home page site website click read learn call contact us today free').split(/\s+/));

const LOCAL_TYPES = /LocalBusiness|Dentist|Physician|MedicalBusiness|Plumber|Electrician|HVACBusiness|RoofingContractor|GeneralContractor|HomeAndConstructionBusiness|Restaurant|CafeOrCoffeeShop|Bakery|BarOrPub|Store|HealthAndBeautyBusiness|BeautySalon|HairSalon|DaySpa|AutomotiveBusiness|AutoRepair|LegalService|Attorney|Accounting|FinancialService|RealEstateAgent|ProfessionalService|ChildCare|School|Veterinary|SportsActivityLocation|ExerciseGym|LodgingBusiness|Hotel|TravelAgency|EmergencyService|Locksmith|MovingCompany|PestControl|Landscap/i;

const US_STATES = /\b(AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b/;

function jsonLdNodes(html){
  const out = [];
  for (const m of html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)){
    try {
      const j = JSON.parse(m[1].trim());
      const nodes = Array.isArray(j) ? j : (j['@graph'] || [j]);
      for (const n of nodes) if (n && typeof n === 'object') out.push(n);
    } catch {}
  }
  return out;
}

function analyzeLocal(html, seo, places){
  const text = decode(stripTags(html));
  const nodes = jsonLdNodes(html);
  const types = nodes.map(n => Array.isArray(n['@type']) ? n['@type'].join(' ') : String(n['@type'] || ''));

  const out = {
    localSchema: types.some(t => LOCAL_TYPES.test(t)),
    schemaType: types.find(t => LOCAL_TYPES.test(t)) || types[0] || null,
    phoneOnPage: null, phoneTappable: /href\s*=\s*["']tel:/i.test(html),
    addressOnPage: null, city: null, state: null,
    cityInTitle: false, cityInH1: false,
    hasMapEmbed: /maps\.google\.[a-z.]+\/maps\?|google\.[a-z.]+\/maps\/embed|maps\.googleapis/i.test(html),
    hasOpeningHours: nodes.some(n => n.openingHours || n.openingHoursSpecification)
      || /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?\s*[-–—]\s*(mon|tue|wed|thu|fri|sat|sun)/i.test(text)
      || /\bhours\b[\s\S]{0,60}\b\d{1,2}\s*(am|pm)/i.test(text),
    sameAs: [], napIssues: []
  };

  const tel = html.match(/href\s*=\s*["']tel:([^"']+)["']/i);
  const plain = text.match(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/);
  out.phoneOnPage = tel ? decode(tel[1]) : (plain ? plain[0].trim() : null);

  // Address from schema first, then a street-looking line in the text.
  for (const n of nodes){
    const a = n.address;
    if (a && typeof a === 'object'){
      out.addressOnPage = [a.streetAddress, a.addressLocality, a.addressRegion, a.postalCode]
        .filter(Boolean).join(', ') || null;
      out.city = a.addressLocality || null;
      out.state = a.addressRegion || null;
      break;
    }
  }
  if (!out.addressOnPage){
    const m = text.match(/\d{1,6}\s+[A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*){0,4}\s*,\s*([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+)?)\s*,?\s*([A-Z]{2})\s*\d{5}/);
    if (m){ out.addressOnPage = m[0].trim(); out.city = m[1]; out.state = m[2]; }
  }
  if (!out.city){
    const m = text.match(/\b([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+)?)\s*,\s*([A-Z]{2})\b/);
    if (m && US_STATES.test(m[2])){ out.city = m[1]; out.state = m[2]; }
  }

  if (out.city){
    const c = out.city.toLowerCase();
    out.cityInTitle = (seo.title || '').toLowerCase().includes(c);
    out.cityInH1 = (seo.h1s[0] || '').toLowerCase().includes(c);
  }

  for (const n of nodes){
    if (Array.isArray(n.sameAs)) out.sameAs.push(...n.sameAs.filter(x => typeof x === 'string'));
  }
  out.sameAs = [...new Set(out.sameAs)].slice(0, 8);

  // Does what is on the page agree with the Google listing?
  if (places && places.found){
    const strip = s => String(s || '').replace(/\D/g, '').replace(/^1/, '');
    if (places.phone && out.phoneOnPage && strip(places.phone) !== strip(out.phoneOnPage))
      out.napIssues.push(`The phone number on the site (${out.phoneOnPage}) does not match the Google listing (${places.phone})`);
    if (places.phone && !out.phoneOnPage)
      out.napIssues.push('The Google listing has a phone number but the homepage does not show one');
    if (places.address && out.city && !String(places.address).toLowerCase().includes(out.city.toLowerCase()))
      out.napIssues.push('The town on the site does not match the one on the Google listing');
  }
  return out;
}

/* What the page is actually about, versus what the title claims. */
function analyzeContent(html, seo){
  const body = html.replace(/<(nav|header|footer|script|style)[\s\S]*?<\/\1>/gi, ' ');
  const words = decode(stripTags(body)).toLowerCase().match(/[a-z][a-z'-]{2,}/g) || [];
  const freq = new Map();
  for (const w of words){
    if (STOPWORDS.has(w) || w.length < 4) continue;
    freq.set(w, (freq.get(w) || 0) + 1);
  }
  const top = [...freq.entries()].sort((a,b) => b[1] - a[1]).slice(0, 8)
    .map(([word, count]) => ({ word, count }));

  const title = (seo.title || '').toLowerCase();
  const h1    = (seo.h1s[0] || '').toLowerCase();
  const main  = top.slice(0, 5).map(t => t.word);
  const inTitle = main.filter(w => title.includes(w));
  const inH1    = main.filter(w => h1.includes(w));

  // "Home", "Welcome", "Untitled" tell a search engine nothing.
  const genericTitle = /^(home|welcome|untitled|index|my site|new page|home page)\b/i.test((seo.title || '').trim());

  return {
    topWords: top,
    mainThemes: main,
    themesInTitle: inTitle,
    themesInH1: inH1,
    titleMissesTopic: main.length >= 3 && inTitle.length === 0,
    genericTitle,
    readableWords: words.length
  };
}

/* ────────────────────────────────────────────
   Indexability: can search engines reach and keep this page
   ──────────────────────────────────────────── */
async function analyzeIndexability(finalUrl, html, seo, robotsTxt){
  const u = new URL(finalUrl);
  const out = {
    noindex: /noindex/i.test(seo.robotsMeta || ''),
    nofollow: /nofollow/i.test(seo.robotsMeta || ''),
    canonicalSelf: null, canonicalTarget: seo.canonical || null,
    wwwDuplicate: null, httpsRedirect: null,
    disallowAll: false, disallowedPaths: [],
    xRobotsNoindex: false
  };

  if (seo.canonical){
    try {
      const c = new URL(seo.canonical, finalUrl);
      out.canonicalSelf = c.href.replace(/\/$/, '') === finalUrl.replace(/\/$/, '');
    } catch { out.canonicalSelf = null; }
  }

  if (robotsTxt){
    const lines = robotsTxt.split(/\r?\n/);
    let star = false;
    for (const line of lines){
      const ua = line.match(/^\s*user-agent:\s*(.+)$/i);
      if (ua){ star = ua[1].trim() === '*'; continue; }
      const dis = line.match(/^\s*disallow:\s*(.*)$/i);
      if (dis && star){
        const path = dis[1].trim();
        if (path === '/') out.disallowAll = true;
        else if (path) out.disallowedPaths.push(path);
      }
    }
    out.disallowedPaths = out.disallowedPaths.slice(0, 8);
  }

  // Both www and bare resolving without a redirect splits ranking signals.
  if (!outOfTime()){
    const other = u.hostname.startsWith('www.')
      ? u.hostname.replace(/^www\./, '')
      : 'www.' + u.hostname;
    try {
      await assertPublicHost(other);
      const res = await fetch(`${u.protocol}//${other}/`, {
        method:'HEAD', redirect:'manual',
        headers:{ 'User-Agent': UA },
        signal: AbortSignal.timeout(Math.min(3000, Math.max(500, msLeft())))
      });
      if ([301,302,303,307,308].includes(res.status)) out.wwwDuplicate = false;
      else if (res.status >= 200 && res.status < 300) out.wwwDuplicate = true;
    } catch {}
  }

  if (u.protocol === 'https:' && !outOfTime()){
    try {
      const res = await fetch(`http://${u.hostname}/`, {
        method:'HEAD', redirect:'manual',
        headers:{ 'User-Agent': UA },
        signal: AbortSignal.timeout(Math.min(2500, Math.max(500, msLeft())))
      });
      out.httpsRedirect = [301,302,307,308].includes(res.status);
    } catch {}
  }
  return out;
}

/* ────────────────────────────────────────────
   Is this actually a website, or a placeholder?
   A parked domain scored like a real site produces a nonsense report.
   ──────────────────────────────────────────── */
const PARK_HOSTS = [
  ['GoDaddy parking',  /sedoparking|img\.sedo|godaddy\.com\/forsale|parked-content\.godaddy|mcc\.godaddy/i],
  ['Afternic',         /afternic\.com/i],
  ['Dan.com',          /\bdan\.com\b/i],
  ['HugeDomains',      /hugedomains\.com/i],
  ['Bodis',            /bodis\.com/i],
  ['ParkingCrew',      /parkingcrew|parklogic/i],
  ['Namecheap parking',/namecheap\.com\/domains\/registration/i],
  ['Squarespace hold', /squarespace\.com\/parked/i],
  ['Wix placeholder',  /wixsite\.com\/[a-z0-9-]+\/?$/i]
];

const PLACEHOLDER_PHRASES = [
  'this domain is for sale','buy this domain','domain for sale','is for sale',
  'coming soon','under construction','site is under construction','website coming soon',
  'launching soon','opening soon','be right back','we are working on',
  'future home of','default web page','it works!','welcome to nginx','apache2 default',
  'this site can be reached','parked free','courtesy of','account suspended',
  'index of /','directory listing for'
];

function detectPlaceholder(html, seo, ux){
  const text = decode(stripTags(html)).toLowerCase();
  const out = { isPlaceholder:false, kind:null, provider:null, reasons:[] };

  const park = PARK_HOSTS.find(([, re]) => re.test(html));
  if (park){
    out.isPlaceholder = true; out.kind = 'parked'; out.provider = park[0];
    out.reasons.push(`The page is served by ${park[0]}`);
  }

  const phrase = PLACEHOLDER_PHRASES.find(p => text.includes(p));
  if (phrase){
    out.isPlaceholder = true;
    if (!out.kind) out.kind = /for sale|buy this/.test(phrase) ? 'for-sale'
      : /suspend/.test(phrase) ? 'suspended'
      : /index of|directory listing|default|nginx|apache|it works/.test(phrase) ? 'blank-server'
      : 'coming-soon';
    out.reasons.push(`The page says "${phrase}"`);
  }

  // Almost no content, no links of its own and no headings is not a website.
  const bare = (seo.wordCount || 0) < 60 && (seo.internalLinks || 0) <= 1 && (seo.h1Count || 0) === 0;
  if (bare){
    out.isPlaceholder = true;
    if (!out.kind) out.kind = 'empty';
    out.reasons.push(`Only ${seo.wordCount || 0} words, no headings and no internal links`);
  }

  if (out.isPlaceholder && !out.kind) out.kind = 'placeholder';
  return out;
}

/* ────────────────────────────────────────────
   Scoring
   ──────────────────────────────────────────── */
function scoreAudit(seo, ux, fresh, blog, tlsInfo, stack) {
  const findings = [];
  const add = (area, severity, label, detail) => findings.push({ area, severity, label, detail });

  // ---- SEO (35) ----
  let s = 35;
  if (!seo.title) { s -= 9; add('SEO', 'critical', 'No page title', 'Search engines have no headline to show for this page.'); }
  else if (seo.titleLength < 25 || seo.titleLength > 65) { s -= 3; add('SEO', 'warn', `Title is ${seo.titleLength} characters`, 'Aim for roughly 30 to 60 so it is not cut off in results.'); }

  if (!seo.description) { s -= 7; add('SEO', 'critical', 'No meta description', 'Google writes its own snippet instead of your sales pitch.'); }
  else if (seo.descriptionLength < 70 || seo.descriptionLength > 165) { s -= 2; add('SEO', 'warn', `Meta description is ${seo.descriptionLength} characters`, 'Around 120 to 158 reads best in search results.'); }

  if (seo.h1Count === 0) { s -= 5; add('SEO', 'critical', 'No H1 heading', 'The main topic of the page is not marked up.'); }
  else if (seo.h1Count > 1) { s -= 2; add('SEO', 'warn', `${seo.h1Count} H1 headings`, 'One main heading per page is clearer for search engines.'); }

  if (seo.wordCount < 300) { s -= 4; add('SEO', 'warn', `Only about ${seo.wordCount} words of content`, 'Thin pages rank poorly. 500+ words gives search engines something to work with.'); }
  if (!seo.canonical) { s -= 2; add('SEO', 'info', 'No canonical tag', 'Helps prevent duplicate-content confusion.'); }
  if (seo.schemaBlocks === 0) { s -= 3; add('SEO', 'warn', 'No structured data', 'Schema markup is what produces star ratings, FAQs and business info in search results.'); }
  if (!seo.ogTitle || !seo.ogImage) { s -= 2; add('SEO', 'warn', 'Incomplete social sharing tags', 'Links shared to Facebook or LinkedIn will look plain.'); }
  if (seo.imagesMissingAlt > 0) {
    const pct = Math.round((seo.imagesMissingAlt / Math.max(seo.imageCount, 1)) * 100);
    s -= Math.min(3, Math.ceil(pct / 34));
    add('SEO', pct > 50 ? 'warn' : 'info', `${seo.imagesMissingAlt} of ${seo.imageCount} images missing alt text`, 'Alt text helps image search and screen readers.');
  }
  if (!fresh.robotsTxt) { s -= 1; add('SEO', 'info', 'No robots.txt', 'Standard file telling crawlers what to index.'); }
  if (!fresh.sitemapFound) { s -= 4; add('SEO', 'critical', 'No XML sitemap found', 'Search engines have to guess which pages exist.'); }
  if (/noindex/i.test(seo.robotsMeta || '')) { s -= 12; add('SEO', 'critical', 'Page is set to noindex', 'This page is actively telling Google not to list it.'); }

  // ---- UX (30) ----
  let u = 30;
  if (!ux.https) { u -= 8; add('UX', 'critical', 'Not served over HTTPS', 'Browsers show a "Not secure" warning to every visitor.'); }
  if (!ux.mobileReady) { u -= 8; add('UX', 'critical', 'No mobile viewport tag', 'The site will not scale properly on phones, where most traffic comes from.'); }
  if (ux.responseMs > 2500) { u -= 5; add('UX', 'warn', `Server took ${(ux.responseMs / 1000).toFixed(1)}s to respond`, 'Slow first response delays everything else on the page.'); }
  else if (ux.responseMs > 1200) { u -= 2; add('UX', 'info', `Server responded in ${(ux.responseMs / 1000).toFixed(1)}s`, 'Room to improve, but not urgent.'); }
  if (ux.htmlKb > 400) { u -= 3; add('UX', 'warn', `Page HTML is ${ux.htmlKb} KB`, 'Large HTML slows down phones on cell connections.'); }
  if (ux.scripts > 25) { u -= 3; add('UX', 'warn', `${ux.scripts} external scripts`, 'Each one is another request before the page is usable.'); }
  if (ux.imageCount > 4 && ux.lazyImages === 0) { u -= 2; add('UX', 'warn', 'Images are not lazy-loaded', 'Every image downloads up front, even ones far down the page.'); }
  if (ux.imageCount > 4 && ux.sizedImages / ux.imageCount < 0.5) { u -= 2; add('UX', 'warn', 'Images missing width and height', 'Causes content to jump around while the page loads.'); }
  if (ux.imageCount > 4 && ux.modernFormats === 0) { u -= 2; add('UX', 'info', 'No WebP or AVIF images', 'Modern formats cut image weight roughly in half.'); }
  if (!ux.compression) { u -= 2; add('UX', 'warn', 'No compression detected', 'Gzip or Brotli would shrink the page significantly.'); }
  if (!ux.hasTelLink && !ux.hasMailLink && ux.forms === 0) { u -= 4; add('UX', 'critical', 'No obvious way to make contact', 'No phone link, email link or form found on the homepage.'); }
  else if (!ux.hasTelLink) { u -= 1; add('UX', 'info', 'Phone number is not tappable', 'A tel: link lets mobile visitors call in one tap.'); }
  if (ux.redirectHops > 1) { u -= 2; add('UX', 'warn', `${ux.redirectHops} redirects before the page loads`, 'Each hop adds delay and dilutes link value.'); }
  if (!ux.hsts && ux.https) { u -= 1; add('UX', 'info', 'No HSTS header', 'Forces browsers to stay on the secure version.'); }

  // ---- Freshness (20) ----
  let f = 20;
  const now = Date.now();
  if (fresh.newestLastmod) {
    const days = Math.floor((now - Date.parse(fresh.newestLastmod)) / 864e5);
    fresh.daysSinceAnyUpdate = days;
    if (days > 730) { f -= 14; add('Freshness', 'critical', `Nothing updated in about ${Math.floor(days / 365)} years`, 'Search engines favour sites that show signs of life.'); }
    else if (days > 365) { f -= 10; add('Freshness', 'critical', `Last update was ${days} days ago`, 'Over a year without changes signals an abandoned site.'); }
    else if (days > 180) { f -= 6; add('Freshness', 'warn', `Last update was ${days} days ago`, 'Worth a refresh to stay competitive.'); }
    else if (days > 90) { f -= 3; add('Freshness', 'info', `Last update was ${days} days ago`, 'Reasonable, but quarterly updates keep momentum.'); }
    if (fresh.pageCount && fresh.staleOverYear / fresh.pageCount > 0.7) {
      f -= 3;
      add('Freshness', 'warn', `${fresh.staleOverYear} of ${fresh.pageCount} pages untouched for over a year`, 'Most of the site is sitting still.');
    }
  } else {
    f -= 6;
    add('Freshness', 'warn', 'No update dates published', 'Without lastmod dates in the sitemap, crawlers cannot tell what changed.');
  }
  if (fresh.copyrightYear && fresh.copyrightYear < new Date().getFullYear() - 1) {
    f -= 2;
    add('Freshness', 'warn', `Footer copyright still says ${fresh.copyrightYear}`, 'Visitors read this as a sign the business may be closed.');
  }

  // ---- Blog (15) ----
  let b = 15;
  if (!blog.feedFound && !blog.blogUrlFound && blog.postCount === 0) {
    b -= 13;
    add('Blog', 'critical', 'No blog or news section found', 'A blog is the most reliable way to add indexable pages and rank for more searches.');
  } else if (blog.daysSinceLastPost === null) {
    b -= 8;
    add('Blog', 'warn', 'Blog found but no post dates readable', 'Publish dates help search engines judge freshness.');
  } else {
    const d = blog.daysSinceLastPost;
    if (d > 365) { b -= 11; add('Blog', 'critical', `Last blog post was ${d} days ago`, 'The blog has effectively stopped, and so has the SEO benefit.'); }
    else if (d > 180) { b -= 8; add('Blog', 'critical', `Last blog post was ${d} days ago`, 'Momentum is lost after about six months of silence.'); }
    else if (d > 90) { b -= 5; add('Blog', 'warn', `Last blog post was ${d} days ago`, 'Slipping. Monthly posting keeps rankings climbing.'); }
    else if (d > 45) { b -= 2; add('Blog', 'info', `Last blog post was ${d} days ago`, 'Active, though a tighter cadence would compound faster.'); }
    if (blog.postsLast365 > 0 && blog.postsLast365 < 4) {
      b -= 2;
      add('Blog', 'warn', `Only ${blog.postsLast365} posts in the past year`, 'Aim for at least one a month to build topical authority.');
    }
  }

  const clamp = (v, max) => Math.max(0, Math.min(max, Math.round(v)));
  const scores = {
    seo: clamp(s, 35), ux: clamp(u, 30), freshness: clamp(f, 20), blog: clamp(b, 15)
  };
  const total = scores.seo + scores.ux + scores.freshness + scores.blog;
  const grade = total >= 90 ? 'A' : total >= 80 ? 'B' : total >= 70 ? 'C' : total >= 55 ? 'D' : 'F';

  const rank = { critical: 0, warn: 1, info: 2 };
  findings.sort((a, b2) => rank[a.severity] - rank[b2.severity]);

  return {
    total, grade,
    breakdown: [
      { area: 'Search visibility', score: scores.seo, max: 35 },
      { area: 'Visitor experience', score: scores.ux, max: 30 },
      { area: 'Site freshness', score: scores.freshness, max: 20 },
      { area: 'Blog activity', score: scores.blog, max: 15 }
    ],
    findings
  };
}

/* Best guess at the business name, used to look up their Google listing. */
/* ── Business profile from structured data ────────────────────────────
 * Parsed from JSON-LD already present in the HTML we fetched. Everything
 * returned here was written by the business about itself. Nothing is
 * inferred, and nothing BuzzBoard-style is invented: no employee counts,
 * no revenue, no years in operation, no advertising budget.
 * Schema.org is a vocabulary, not a service, so this costs nothing and
 * adds no latency beyond parsing a string we already hold.
 */
const BIZ_TYPES = /^(Organization|Corporation|LocalBusiness|ProfessionalService|Store|Restaurant|Hotel|Dentist|Physician|LegalService|HomeAndConstructionBusiness|GeneralContractor|Plumber|Electrician|RoofingContractor|HVACBusiness|RealEstateAgent|BeautySalon|HairSalon|DaySpa|Veterinary|AutoRepair|FoodEstablishment|Bakery|Cafe|BarOrPub|LodgingBusiness|VacationRental|TravelAgency|InsuranceAgency|AccountingService|FinancialService|ChildCare|School|Gym|SportsClub|PetStore|Florist|Locksmith|MovingCompany|Landscaper|CleaningService)$/i;

/* ── Conversion readiness ─────────────────────────────────────────────
 * Whether the actions a visitor needs are visibly available, judged against
 * what this kind of business actually needs. A restaurant and a contractor
 * do not need the same things, so the expectations differ by type.
 * Passive observation of public HTML only: nothing is submitted, booked or
 * purchased. Runs on HTML already fetched, so it costs no extra request.
 */
const CONV_PROFILES = {
  food:       { want:['menu','hours','phone','location','booking'], label:'Food and drink' },
  lodging:    { want:['booking','photos','location','hours','reviews'], label:'Lodging or rental' },
  trades:     { want:['quote','phone','form','area','reviews'], label:'Trade or home service' },
  pro:        { want:['form','phone','booking','credentials'], label:'Professional service' },
  retail:     { want:['store','search','phone','hours','location'], label:'Retail' },
  health:     { want:['booking','phone','form','hours','location'], label:'Health or care' },
  general:    { want:['phone','form','hours','location'], label:'General business' }
};

function conversionProfileFor(industry, stack, profile){
  const t = ((profile && profile.types) || []).join(' ') + ' ' +
            ((industry && industry.guess) || '');
  if (/restaurant|food|bakery|cafe|bar|menu/i.test(t)) return 'food';
  if (/hotel|lodging|vacation|rental|travel/i.test(t)) return 'lodging';
  if (/contractor|plumb|electric|roof|hvac|landscap|clean|moving|locksmith|construction/i.test(t)) return 'trades';
  if (/legal|account|financial|insurance|realestate|consult|professional/i.test(t)) return 'pro';
  if (/store|shop|retail|florist|petstore/i.test(t) || (stack && stack.hasStore)) return 'retail';
  if (/dentist|physician|health|medical|veterinar|spa|salon|childcare/i.test(t)) return 'health';
  return 'general';
}

function analyzeConversion(html, ux, seo, stack, profile, industry){
  const h = html;
  const kind = conversionProfileFor(industry, stack, profile);
  const want = CONV_PROFILES[kind].want;

  const checks = {
    phone:    { have: !!ux.hasTelLink, label:'Tappable phone number' },
    form:     { have: ux.forms > 0, label:'Contact form' },
    email:    { have: !!ux.hasMailLink, label:'Email link' },
    booking:  { have: !!stack.hasBooking, label:'Online booking' },
    store:    { have: !!stack.hasStore, label:'Online purchasing' },
    chat:     { have: !!stack.hasChat, label:'Chat or messaging' },
    hours:    { have: (profile && profile.hours.length > 0) ||
                      /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\s*[:\-–]/i.test(h) ||
                      /opening hours|business hours|hours of operation/i.test(h),
                label:'Business hours shown' },
    location: { have: !!(profile && profile.address) ||
                      /itemprop=["']address|class=["'][^"']*address/i.test(h) ||
                      /google\.com\/maps|maps\.google|openstreetmap/i.test(h),
                label:'Address or map' },
    quote:    { have: /request a quote|get a quote|free quote|free estimate|request an estimate/i.test(h),
                label:'Quote or estimate request' },
    menu:     { have: !!(profile && profile.hasMenu) || /\bmenu\b/i.test(h), label:'Menu' },
    reviews:  { have: !!stack.hasReviews || /testimonial|reviews?\b/i.test(h),
                label:'Reviews or testimonials' },
    photos:   { have: (seo.imageCount || 0) >= 6, label:'A reasonable number of photos' },
    newsletter:{ have: /newsletter|subscribe|sign ?up for/i.test(h), label:'Newsletter signup' },
    faq:      { have: /\bfaq\b|frequently asked/i.test(h), label:'FAQ content' },
    search:   { have: /type=["']search["']|role=["']search["']/i.test(h), label:'Site search' },
    area:     { have: !!(profile && profile.areaServed.length) ||
                      /areas? (we )?serve|service area|serving /i.test(h),
                label:'Service area stated' },
    credentials:{ have: /licen[sc]ed|insured|certified|accredited|member of/i.test(h),
                label:'Credentials or trust signals' },
    https:    { have: !!ux.https, label:'Secure connection' },
    mobile:   { have: !!ux.mobileReady, label:'Mobile ready' }
  };

  const expected = want.map(k => ({ key:k, ...checks[k] })).filter(c => c.label);
  const missing  = expected.filter(c => !c.have);
  const present  = expected.filter(c => c.have);

  // Anything true outside the expected set is still worth showing as a strength.
  const extras = Object.entries(checks)
    .filter(([k, c]) => c.have && !want.includes(k))
    .map(([k, c]) => ({ key:k, ...c }));

  return {
    businessKind: kind,
    businessKindLabel: CONV_PROFILES[kind].label,
    expected: expected.map(c => ({ key:c.key, label:c.label, have:c.have })),
    present: present.map(c => c.label),
    missing: missing.map(c => c.label),
    extras: extras.map(c => c.label),
    score: expected.length ? Math.round((present.length / expected.length) * 100) : null,
    note: 'Based on what is visible in the public page. Something not found here ' +
          'may still exist elsewhere on the site.'
  };
}

function analyzeProfile(html, finalUrl){
  const out = {
    found: false, types: [], name: null, legalName: null, description: null,
    categories: [], address: null, addressParts: null, phone: null, email: null,
    geo: null, areaServed: [], hours: [], priceRange: null, locations: 0,
    language: null, sameAs: [], hasMenu: false, hasOffers: false,
    products: [], founded: null, source: 'schema.org JSON-LD'
  };

  const langM = html.match(/<html[^>]*\blang\s*=\s*["']([a-z-]{2,10})["']/i);
  if (langM) out.language = langM[1];

  const nodes = [];
  for (const m of html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)){
    let j; try { j = JSON.parse(m[1].trim()); } catch { continue; }
    const list = Array.isArray(j) ? j : (j['@graph'] ? j['@graph'] : [j]);
    for (const n of list) if (n && typeof n === 'object') nodes.push(n);
  }
  if (!nodes.length) return out;

  const typeOf = n => [].concat(n['@type'] || []).filter(t => typeof t === 'string');
  const biz = nodes.filter(n => typeOf(n).some(t => BIZ_TYPES.test(t)));
  if (!biz.length) return out;

  out.found = true;
  const take = (k) => { for (const n of biz){ if (n[k]) return n[k]; } return null; };

  biz.forEach(n => typeOf(n).forEach(t => { if (!out.types.includes(t)) out.types.push(t); }));
  out.name        = clean1(take('name'));
  out.legalName   = clean1(take('legalName'));
  out.description = clean1(take('description'), 400);
  out.priceRange  = clean1(take('priceRange'), 20);
  out.founded     = clean1(take('foundingDate'), 20);
  out.locations   = biz.filter(n => n.address).length;

  const a = take('address');
  if (a && typeof a === 'object'){
    out.addressParts = {
      street: clean1(a.streetAddress), city: clean1(a.addressLocality),
      region: clean1(a.addressRegion), postcode: clean1(a.postalCode),
      country: clean1(a.addressCountry && (a.addressCountry.name || a.addressCountry))
    };
    out.address = [out.addressParts.street, out.addressParts.city,
                   out.addressParts.region, out.addressParts.postcode]
                  .filter(Boolean).join(', ') || null;
  } else if (typeof a === 'string') out.address = clean1(a, 160);

  out.phone = clean1(take('telephone'), 40);
  out.email = clean1(take('email'), 120);

  const g = take('geo');
  if (g && g.latitude && g.longitude) out.geo = { lat: g.latitude, lng: g.longitude };

  [].concat(take('areaServed') || []).forEach(x => {
    const v = clean1(typeof x === 'string' ? x : (x && (x.name || x.addressRegion)), 80);
    if (v && !out.areaServed.includes(v)) out.areaServed.push(v);
  });

  [].concat(take('openingHoursSpecification') || []).forEach(h => {
    if (!h || typeof h !== 'object') return;
    const day = [].concat(h.dayOfWeek || []).map(d =>
      clean1(String(d).replace(/^.*\//, ''), 12)).filter(Boolean).join(', ');
    if (day && h.opens) out.hours.push(`${day} ${h.opens}${h.closes ? '-' + h.closes : ''}`);
  });
  if (!out.hours.length){
    [].concat(take('openingHours') || []).forEach(h => {
      const v = clean1(h, 40); if (v) out.hours.push(v);
    });
  }

  [].concat(take('sameAs') || []).forEach(u => {
    const v = clean1(u, 200); if (v && !out.sameAs.includes(v)) out.sameAs.push(v);
  });

  nodes.forEach(n => {
    const t = typeOf(n);
    if (t.some(x => /^(Product|Service|Offer)$/i.test(x))){
      const v = clean1(n.name, 80);
      if (v && out.products.length < 8 && !out.products.includes(v)) out.products.push(v);
    }
    if (t.some(x => /^Menu$/i.test(x))) out.hasMenu = true;
    if (n.makesOffer || n.offers) out.hasOffers = true;
  });

  const cat = take('additionalType') || take('knowsAbout');
  [].concat(cat || []).forEach(c => {
    const v = clean1(typeof c === 'string' ? c : c && c.name, 60);
    if (v && !out.categories.includes(v)) out.categories.push(v);
  });

  return out;
}

function clean1(v, max = 120){
  if (v == null) return null;
  const s = String(typeof v === 'object' ? (v.name || '') : v)
    .replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
}

function deriveBusiness(html, finalUrl){
  const siteName = metaByName(html, 'og:site_name', 'property');
  const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleM ? decode(stripTags(titleM[1])) : '';
  // Titles are usually "Business Name | Tagline" — take the longest-looking name part.
  const parts = title.split(/\s[|\u2013\u2014\-\u00b7]\s/).map(p => p.trim()).filter(Boolean);
  const guess = siteName || (parts.length ? parts[0] : '');

  let address = null;
  const ld = [...html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of ld){
    try {
      const j = JSON.parse(m[1].trim());
      const nodes = Array.isArray(j) ? j : (j['@graph'] || [j]);
      for (const n of nodes){
        if (n && n.address){
          const a = n.address;
          address = [a.streetAddress, a.addressLocality, a.addressRegion].filter(Boolean).join(', ') || null;
          if (address) break;
        }
      }
    } catch {}
    if (address) break;
  }

  return {
    name: guess ? guess.slice(0, 90) : null,
    address,
    domain: new URL(finalUrl).hostname.replace(/^www\./, '')
  };
}

/* ────────────────────────────────────────────
   Handler
   ──────────────────────────────────────────── */
exports.handler = async (event) => {
  const cors = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  };

  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: cors, body: '' };
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: cors, body: JSON.stringify({ error: 'Use POST.' }) };
  }

  const ip = event.headers['x-nf-client-connection-ip']
    || (event.headers['x-forwarded-for'] || '').split(',')[0].trim()
    || 'unknown';
  if (rateLimited(ip)) {
    return { statusCode: 429, headers: cors, body: JSON.stringify({ error: 'Too many scans in a row. Wait a minute and try again.' }) };
  }

  let input;
  try { input = JSON.parse(event.body || '{}').url; } catch { input = null; }
  if (!input || typeof input !== 'string') {
    return { statusCode: 400, headers: cors, body: JSON.stringify({ error: 'Enter a website address to scan.' }) };
  }

  let target = input.trim();
  if (!/^https?:\/\//i.test(target)) target = 'https://' + target;

  try {
    new URL(target);
  } catch {
    return { statusCode: 400, headers: cors, body: JSON.stringify({ error: 'That does not look like a valid web address.' }) };
  }

  const started = Date.now();
  DEADLINE = started + TOTAL_BUDGET_MS;
  try {
    let result;
    try {
      result = await safeFetch(target);
    } catch (e) {
      if (/^https:/i.test(target) && /fetch failed|certificate|ENOTFOUND|ECONNREFUSED|socket/i.test(e.message)) {
        result = await safeFetch(target.replace(/^https:/i, 'http:'));
      } else {
        throw e;
      }
    }

    const { res, body, finalUrl, chain, elapsed } = result;

    if (res.status >= 400) {
      return {
        statusCode: 200, headers: cors,
        body: JSON.stringify({ error: `The site returned status ${res.status}. It may be down or blocking scanners.` })
      };
    }
    if (!/<html|<body|<head/i.test(body)) {
      return {
        statusCode: 200, headers: cors,
        body: JSON.stringify({ error: 'That address did not return a web page.' })
      };
    }

    const origin = new URL(finalUrl).origin;
    const seo = analyzeSeo(body, finalUrl);
    const ux = analyzeUx(body, res.headers, elapsed, finalUrl, chain);
    const platform = detectPlatform(body, res.headers);
    // Hard stop: if the extra lookups run long, return what we have rather than
    // letting Netlify kill the function and send the browser an empty body.
    const fallbackFresh = { sitemapFound:false, sitemapUrl:null, pageCount:0, withLastmod:0,
      newestLastmod:null, oldestLastmod:null, staleOverYear:0, updatedLast90:0,
      lastModifiedHeader:res.headers.get('last-modified')||null, robotsTxt:false,
      sitemapInRobots:null, notes:['Some checks timed out.'], copyrightYear:null };
    const fallbackBlog = { feedFound:false, feedUrl:null, blogUrlFound:null, postCount:0,
      latestPostDate:null, latestPostTitle:null, daysSinceLastPost:null, postsLast90:0,
      postsLast365:0, averageGapDays:null, cadence:'unknown', recentPosts:[] };
    const fallbackDomain = { domain:new URL(finalUrl).hostname, queried:false, registrar:null,
      created:null, expires:null, updated:null, ageYears:null, daysToExpiry:null,
      privacyProtected:null, statuses:[], nameservers:[], dnssec:null };

    const withTimeout = (promise, fallback) => Promise.race([
      promise.catch(() => fallback),
      new Promise(r => setTimeout(() => r(fallback), Math.max(500, msLeft())))
    ]);

    const fallbackArchive = { queried:false, snapshots:0, firstSeen:null, lastSeen:null,
      yearsTracked:null, snapshotUrl:null, oldSnapshotUrl:null, oldSnapshotYear:null };

    const fallbackInfra = { ip:null, reverseDns:null, hostingProvider:null, networkOwner:null,
      dnsProvider:null, nameservers:[], emailProvider:null, mxHosts:[], hasEmail:false,
      cdn:null, registrar:null, allOneProvider:false };
    const fallbackTls = { checked:false, valid:null, issuer:null, issuerOrg:null, subject:null,
      validFrom:null, validTo:null, daysRemaining:null, selfSigned:false, hostnameMatches:null,
      protocol:null, altNames:[], problem:null, freeCert:null };

    const host = new URL(finalUrl).hostname;
    const isHttps = new URL(finalUrl).protocol === 'https:';

    const [fresh, blog, domain, archive, tlsInfo, brand] = await Promise.all([
      withTimeout(analyzeFreshness(origin, body, res.headers), fallbackFresh),
      withTimeout(analyzeBlog(origin, body, finalUrl), fallbackBlog),
      withTimeout(analyzeDomain(host), fallbackDomain),
      withTimeout(analyzeArchive(host), fallbackArchive),
      withTimeout(analyzeTls(host, isHttps), fallbackTls),
      withTimeout(analyzeBrandDomains(host),
        { checked:false, base:null, owned:[], taken:[], available:[], unknown:[], note:null })
    ]);
    // Needs the registrar name, so it runs once the domain lookup has landed.
    const infra = await withTimeout(
      analyzeInfra(host, res.headers, domain.registrar), fallbackInfra);

    const local   = analyzeLocal(body, seo, null);
    const content = analyzeContent(body, seo);
    const indexability = await withTimeout(
      analyzeIndexability(finalUrl, body, seo, fresh.robotsBody),
      { noindex:false, nofollow:false, canonicalSelf:null, canonicalTarget:seo.canonical||null,
        wwwDuplicate:null, httpsRedirect:null, disallowAll:false, disallowedPaths:[], xRobotsNoindex:false });

    const placeholder = detectPlaceholder(body, seo, ux);
    const social = analyzeSocial(body);
    const stack  = analyzeStack(body, res.headers);
    const industry = analyzeIndustry(body, stack, ux);
    const scored = scoreAudit(seo, ux, fresh, blog, tlsInfo, stack);

    /* New, additive. Both read HTML already fetched, so neither adds a
       request or affects the time budget, and neither feeds scoreAudit:
       the health score is unchanged. */
    const profile = analyzeProfile(body, finalUrl);
    const conversion = analyzeConversion(body, ux, seo, stack, profile, industry);

    return {
      statusCode: 200,
      headers: cors,
      body: JSON.stringify({
        requestedUrl: input,
        finalUrl,
        scannedAt: new Date().toISOString(),
        scanDurationMs: Date.now() - started,
        platform,
        score: scored,
        seo, ux, freshness: fresh, blog, domain, archive, social,
        infra, tls: tlsInfo, stack, brand, industry,
        local, content, indexability, placeholder,
        business: deriveBusiness(body, finalUrl),
        profile, conversion
      })
    };
  } catch (e) {
    return {
      statusCode: 200,
      headers: cors,
      body: JSON.stringify({ error: e.message || 'The scan could not be completed.' })
    };
  }
};
