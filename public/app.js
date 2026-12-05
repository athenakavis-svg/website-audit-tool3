/* app.js — shared helpers and report rendering.
   Used by index.html (live scan) and report.html (saved report), so a saved
   report looks identical to the one the person generated. */

/* The PageSpeed key lives in config.js so that updates to this file never
   wipe it out. Edit public/config.js, not this line. */
const PSI_KEY = (typeof window !== 'undefined' && window.PSI_KEY) || '';

const AUDIT_ENDPOINT  = '/.netlify/functions/audit';
const PLACES_ENDPOINT = '/.netlify/functions/places';
const CRAWL_ENDPOINT  = '/.netlify/functions/crawl';
const SAVE_ENDPOINT   = '/.netlify/functions/save';
const REPORT_ENDPOINT = '/.netlify/functions/report';

/* ── small helpers ── */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const fmtDate = iso => iso
  ? new Date(iso).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'})
  : '—';

const yn = (v, good='Yes', bad='No') => `<span class="${v?'yes':'no'}">${v?good:bad}</span>`;

function row(label, value){
  return `<div class="row"><span>${esc(label)}</span><span>${value}</span></div>`;
}

function band(n){ return n === null ? '' : n >= 90 ? 'good' : n >= 50 ? 'mid' : 'bad'; }
const pct = v => (typeof v === 'number' ? Math.round(v * 100) : null);

function verdict(total){
  if (total >= 90) return 'In good shape. The fixes below are refinements, not repairs.';
  if (total >= 80) return 'Solid foundation with a few gaps that are costing visibility.';
  if (total >= 70) return 'Working, but leaving real search traffic on the table.';
  if (total >= 55) return 'Several issues are actively holding this site back in search.';
  return 'This site needs attention. The items below are costing it customers.';
}

async function readJson(res, label){
  const text = await res.text();
  if (!text.trim()){
    if (res.status === 504 || res.status === 502)
      throw new Error(`That site took too long to respond and the ${label} timed out. Try again, or try the www version of the address.`);
    if (res.status === 404)
      throw new Error(`The ${label} service is not deployed. Check the Functions tab in Netlify.`);
    throw new Error('The server closed the connection without responding. Try again.');
  }
  try { return JSON.parse(text); }
  catch { throw new Error(`The server returned an unexpected response (status ${res.status}).`); }
}

/* What to call the person who prepared this, in customer-facing copy.
   Falls back to a neutral word when no title was entered. */
function roleWord(author){
  const t = (author && author.title || '').trim();
  return t ? t : 'representative';
}

/* ── who ran the report ── */
/* Both the bar's Save button and the one at the foot of the report do the
   same thing, so the bar simply drives the real one. */
function wireShareBar(act){
  const save = act.querySelector('#tnSave');
  if (save) save.addEventListener('click', () => {
    const real = document.getElementById('saveBtn');
    if (real) real.click();
  });
  const copy = act.querySelector('#tnCopy');
  if (copy) copy.addEventListener('click', async () => {
    const url = act.querySelector('.tn-lnk');
    try { await navigator.clipboard.writeText(url.title); } catch {}
    copy.textContent = 'Copied';
    setTimeout(() => { copy.textContent = 'Copy link'; }, 1700);
  });
}

/* Customer-facing only. The guide knows who they are, so the tool page does
   not render this; the saved report does, because the customer needs it. */
function bylineHtml(author, savedAt){
  if (!author || !author.name) return '';
  const when = savedAt ? ` on ${new Date(savedAt).toLocaleDateString(undefined,{year:'numeric',month:'long',day:'numeric'})}` : '';
  return `<div class="byline">
    <div>
      <div class="who">Prepared by ${esc(author.name)}${esc(when)}</div>
      ${author.title ? `<div class="role">${esc(author.title)}, GoDaddy</div>` : ''}
      ${author.email || author.phone ? `<div class="contact">${
        [author.email, author.phone].filter(Boolean).map(esc).join(' &middot; ')}</div>` : ''}
    </div>
    ${savedAt && (author.booking || author.email)
      ? `<div class="bycta">${bookCta(author, 'Book a call')}</div>` : ''}
  </div>`;
}

/* ── Small chart helpers ──────────────────────────────────────────────────
   Inline SVG on purpose: no library, no fonts to load, and it survives the
   print stylesheet so the customer's PDF keeps the graphics. */

function vizBand(pct){ return pct >= 80 ? 'good' : pct >= 50 ? 'mid' : 'bad'; }

/* Horizontal bar: label, track, value. Used for anything out of a total. */
function vizBar(label, value, max, opts){
  const o = opts || {};
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  const band = o.band || vizBand(pct);
  const right = o.right !== undefined ? o.right : `${value} / ${max}`;
  return `<div class="vbar ${band}">
    <div class="vbtop"><span class="vblabel">${esc(label)}</span><span class="vbval">${esc(right)}</span></div>
    <div class="vbtrack"><i style="width:${Math.max(pct, value > 0 ? 2 : 0)}%"></i></div>
    ${o.note ? `<div class="vbnote">${esc(o.note)}</div>` : ''}
  </div>`;
}

/* Radial gauge, the shape people recognise from PageSpeed itself. */
function vizGauge(value, label){
  if (value === null || value === undefined)
    return `<div class="vg none"><div class="vgwrap"><span class="vgn">&mdash;</span></div>
      <div class="vgl">${esc(label)}</div></div>`;
  const r = 26, c = 2 * Math.PI * r;
  const off = c * (1 - Math.max(0, Math.min(100, value)) / 100);
  return `<div class="vg ${vizBand(value)}">
    <div class="vgwrap">
      <svg viewBox="0 0 64 64" role="img" aria-label="${esc(label)}: ${value} out of 100">
        <circle class="vgt" cx="32" cy="32" r="${r}" fill="none" stroke-width="6"></circle>
        <circle class="vgf" cx="32" cy="32" r="${r}" fill="none" stroke-width="6"
          stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}"
          stroke-dashoffset="${off.toFixed(1)}" transform="rotate(-90 32 32)"></circle>
      </svg>
      <span class="vgn">${value}</span>
    </div>
    <div class="vgl">${esc(label)}</div>
  </div>`;
}

/* Stacked proportion bar, for "x of y pages" style facts. */
function vizSplit(label, good, total, goodWord, badWord){
  const bad = Math.max(0, total - good);
  const gp = total > 0 ? (good / total) * 100 : 0;
  return `<div class="vsplit">
    <div class="vbtop"><span class="vblabel">${esc(label)}</span>
      <span class="vbval">${good} of ${total}</span></div>
    <div class="vstrack">
      ${good ? `<span class="vsg" style="width:${gp}%"></span>` : ''}
      ${bad  ? `<span class="vsb" style="width:${100-gp}%"></span>` : ''}
    </div>
    <div class="vskey">
      ${good ? `<span><i class="kg"></i>${good} ${esc(goodWord)}</span>` : ''}
      ${bad  ? `<span><i class="kb"></i>${bad} ${esc(badWord)}</span>` : ''}
    </div>
  </div>`;
}

/* Pass/fail grid across crawled pages. The fastest way to see a site-wide gap. */
function vizMatrix(pages){
  if (!pages || !pages.length) return '';
  const cols = [
    ['Title',  p => !!p.title],
    ['Unique', p => true],
    ['Desc',   p => !!p.description],
    ['H1',     p => p.h1Count === 1],
    ['Body',   p => p.words >= 250],
    ['Schema', p => p.schema > 0]
  ];
  // "Unique" needs to know about the other pages, so resolve it here.
  const titleCount = new Map();
  pages.forEach(p => {
    if (!p.title) return;
    const k = p.title.trim().toLowerCase();
    titleCount.set(k, (titleCount.get(k) || 0) + 1);
  });
  cols[1][1] = p => !!p.title && titleCount.get(p.title.trim().toLowerCase()) === 1;

  const head = cols.map(c => `<th>${esc(c[0])}</th>`).join('');
  const rows = pages.map(p => `<tr>
      <td class="mpath">${esc(p.path)}</td>
      ${cols.map(([, test]) => {
        const ok = test(p);
        return `<td class="mcell"><span class="md ${ok ? 'ok' : 'no'}" title="${ok ? 'yes' : 'no'}"></span></td>`;
      }).join('')}
    </tr>`).join('');

  const totals = cols.map(([name, test]) => {
    const n = pages.filter(test).length;
    return { name, n, pct: Math.round((n / pages.length) * 100) };
  });

  return `<div class="vmatrix">
    <table>
      <thead><tr><th class="mpath">Page</th>${head}</tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><td class="mpath">Across the site</td>
        ${totals.map(t => `<td class="mcell mtot ${t.pct===100?'ok':t.pct>=50?'mid':'bad'}">${t.pct}%</td>`).join('')}
      </tr></tfoot>
    </table>
    <p class="src">A filled dot means that page passes. The bottom row is how much of the site passes.</p>
  </div>`;
}

/* Smooth scrolling is cosmetic. It must never be able to abort a scan, so the
   preference lookup is guarded rather than called inline. */
function scrollBehavior(){
  try {
    return (typeof matchMedia === 'function' &&
            matchMedia('(prefers-reduced-motion:reduce)').matches) ? 'auto' : 'smooth';
  } catch { return 'auto'; }
}
function scrollToEl(el){
  if (!el) return;
  try { el.scrollIntoView({ behavior: scrollBehavior(), block: 'start' }); } catch {}
}

/* ── Section nav ──────────────────────────────────────────────────────────
   Built from whatever actually rendered, so the guide view and the customer
   view each get the right set without threading ids through every template. */
const SECTION_LABELS = [
  ['pitch',     'Pitch'],
  ['comp',      'Healthcare'],
  ['quote',     'Proposal'],
  ['mailer',    'Email'],
  ['meter',     'Score'],
  ['takeaway',  'Fix first'],
  ['recs',      'Recommended'],
  ['fit',       'Where to start'],
  ['mktg',      'Marketing']
];

// Which band of the page each block belongs to.
const ZONES = [
  { key:'act',      label:'Act on this',  has:['pitch','quote','mailer'] },
  { key:'case',     label:'The case',     has:['meter','takeaway','recs','fit','comp','mktg'] },
  { key:'evidence', label:'The evidence', has:['folds'] }
];

/* data-sec is the reliable hook now that most blocks sit inside a slot div. */
const SEC_LABELS = {
  quote:'Proposal', recommended:'Recommended', score:'Score', fixfirst:'Fix first',
  fit:'Where to start', marketing:'Marketing', healthcare:'Healthcare',
  seo:'SEO detail', setup:'Setup', speed:'Speed', detail:'Detail'
};

function labelOne(el){
  if (!el || !el.classList) return null;
  for (const [cls, label] of SECTION_LABELS) if (el.classList.contains(cls)) return label;
  if (el.dataset && el.dataset.sec && SEC_LABELS[el.dataset.sec]) return SEC_LABELS[el.dataset.sec];
  if (el.classList.contains('folds')){
    const h = el.querySelector('h3');
    if (!h) return null;
    const t = h.textContent.trim();
    if (/full detail/i.test(t))          return 'Detail';
    if (/search engine/i.test(t))        return 'SEO detail';
    if (/put together/i.test(t))         return 'Setup';
    if (/speed and experience/i.test(t)) return 'Speed';
    return t.split(/\s+/).slice(0,2).join(' ');
  }
  return null;
}

function labelFor(el){
  const own = labelOne(el);
  if (own) return own;
  // most blocks now sit one level down inside a slot div
  for (const child of (el.children || [])){
    const l = labelOne(child);
    if (l) return l;
  }
  return null;
}

const SEC_ZONE = { quote:'act', recommended:'case', score:'case', fixfirst:'case',
  fit:'case', marketing:'case', healthcare:'case', seo:'evidence', setup:'evidence',
  speed:'evidence', detail:'evidence' };

function zoneOf(el){
  const test = node => {
    if (!node || !node.classList) return null;
    for (const z of ZONES) if (z.has.some(c => node.classList.contains(c))) return z;
    const k = node.dataset && node.dataset.sec;
    if (k && SEC_ZONE[k]) return ZONES.find(z => z.key === SEC_ZONE[k]) || null;
    return null;
  };
  return test(el) || [...(el.children || [])].map(test).find(Boolean) || null;
}

function buildSectionNav(reportEl, shareUrl){
  /* Guide-only furniture. The sign-in gate exists only on the tool page, so
     this can never put a working panel in front of a customer. */
  if (!document.getElementById('gate')) return;
  if (!reportEl) return;
  const host = reportEl.parentNode;
  host.querySelectorAll('.secnav, .zone').forEach(n => n.remove());

  const items = [];
  let seenZone = null, n = 0;

  [...reportEl.children].forEach(el => {
    const label = labelFor(el);
    if (!label) return;
    n += 1;
    // Never clobber an existing id: the async fills look their slots up by id
    // (#psiSlot, #seoSlot, #fitSlot...) long after the nav is built.
    const id = el.id || ('sec-' + n);
    if (!el.id) el.id = id;
    el.classList.add('secblock');
    const z = zoneOf(el);
    items.push({ id, label, zone: z ? z.label : '' });

    if (z && z.key !== seenZone){
      seenZone = z.key;
      const div = document.createElement('div');
      div.className = 'zone';
      div.innerHTML = `<span class="zt">${z.label}</span><span class="zl"></span>`;
      el.before(div);
    }
  });

  if (items.length < 3) return;

  // grouped by zone, so the sidebar reads as a map rather than a list
  let html = '', lastZone = null;
  items.forEach((it, i) => {
    if (it.zone !== lastZone){
      lastZone = it.zone;
      html += `<span class="sn-zone">${esc(it.zone || 'More')}</span>`;
    }
    html += `<a href="#${it.id}" data-t="${it.id}"><span class="n">${i+1}</span>${esc(it.label)}</a>`;
  });

  const nav = document.createElement('nav');
  nav.className = 'secnav on';
  nav.innerHTML =
    `<div class="sn-share${shareUrl ? ' ready' : ' waiting'}" id="snShare">
       <span class="sn-sl">Customer report link</span>
       ${shareUrl ? `
       <input type="text" id="snUrl" readonly value="${esc(shareUrl)}"
              title="${esc(shareUrl)}" aria-label="Customer report link">
       <div class="sn-btns">
         <button type="button" id="snCopy">Copy link</button>
         <a id="snOpen" href="${esc(shareUrl)}" target="_blank" rel="noopener">Open</a>
       </div>` : `
       <p class="sn-wait">Not created yet. Use <b>Save &amp; create link</b> at the
         foot of the report, and it appears here.</p>
       <button type="button" id="snJump">Take me there</button>`}
     </div>
     <div class="secnav-in">${html}</div>`;
  host.insertBefore(nav, reportEl);
  document.body.classList.add('has-sidebar');

  const jump = nav.querySelector('#snJump');
  if (jump) jump.addEventListener('click', () => {
    const b = document.getElementById('saveBtn') || document.getElementById('sharebar');
    if (b) scrollToEl(b);
  });

  const copy = nav.querySelector('#snCopy');
  if (copy) copy.addEventListener('click', async () => {
    const v = nav.querySelector('#snUrl').value;
    try { await navigator.clipboard.writeText(v); } catch { nav.querySelector('#snUrl').select(); }
    copy.textContent = 'Copied';
    setTimeout(() => { copy.textContent = 'Copy'; }, 1700);
  });

  nav.querySelectorAll('a').forEach(a => a.addEventListener('click', e => {
    e.preventDefault();
    scrollToEl(document.getElementById(a.dataset.t));
  }));

  const links = new Map([...nav.querySelectorAll('a')].map(a => [a.dataset.t, a]));
  const mark = id => links.forEach((a, k) => a.classList.toggle('cur', k === id));

  if ('IntersectionObserver' in window){
    const seen = new Map();
    const io = new IntersectionObserver(entries => {
      entries.forEach(en => seen.set(en.target.id, en));
      let best = null;
      seen.forEach(en => {
        if (!en.isIntersecting) return;
        if (!best || en.boundingClientRect.top < best.boundingClientRect.top) best = en;
      });
      if (best) mark(best.target.id);
    }, { rootMargin: '-110px 0px -62% 0px', threshold: 0 });
    items.forEach(it => { const el = document.getElementById(it.id); if (el) io.observe(el); });
  }
  mark(items[0].id);
}

/* The toggles say what the CUSTOMER gets. The guide still sees everything,
   with the excluded blocks dimmed and labelled, and print drops them. */
function applyIncludeMarks(root, inc){
  if (!root) return;
  root.querySelectorAll('[data-sec]').forEach(el => {
    if (el.closest('.topnav')) return;
    const key = el.dataset.sec;
    const on = !inc || inc[key] !== false;
    el.classList.toggle('excluded', !on);
  });
}

/* Once a link exists it has to stay reachable without scrolling, so the
   box swaps from its waiting state to the link itself in place. */
function showShareLink(url){
  if (!document.getElementById('gate')) return;
  ['tnAct','abLink'].forEach(id => {
    const act = document.getElementById(id);
    if (act){ act.hidden = false; act.innerHTML = shareLinkBarHtml(url); wireShareBar(act); }
  });
  const box = document.getElementById('snShare');
  if (!box) return;
  box.hidden = false;
  box.classList.remove('waiting');
  box.classList.add('ready');
  box.innerHTML =
    `<span class="sn-sl">Customer report link</span>
     <input type="text" id="snUrl" readonly value="${esc(url)}"
            title="${esc(url)}" aria-label="Customer report link">
     <div class="sn-btns">
       <button type="button" id="snCopy">Copy link</button>
       <a id="snOpen" href="${esc(url)}" target="_blank" rel="noopener">Open</a>
     </div>`;
  const copy = box.querySelector('#snCopy');
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(url); }
    catch { box.querySelector('#snUrl').select(); }
    copy.textContent = 'Copied';
    setTimeout(() => { copy.textContent = 'Copy link'; }, 1700);
  });
}

/* ── the audit report body ──
   Structure is deliberate: conclusions first, raw data folded away. A customer
   should be able to read the top screen and know what to do. */

function glanceSay(area, score, max){
  const p = score / max;
  const map = {
    'Search visibility': ['Google can read this site well','Google is missing key signals','Google struggles to understand this site'],
    'Visitor experience': ['Visitors get a smooth experience','Some friction for visitors','Visitors hit real problems'],
    'Site freshness':     ['Updated recently','Going stale','Looks abandoned'],
    'Blog activity':      ['Publishing regularly','Slowing down','No active blog']
  };
  const opts = map[area] || ['Good','Needs work','Poor'];
  return p >= 0.8 ? opts[0] : p >= 0.5 ? opts[1] : opts[2];
}

/* part: 'case' is the score and what to fix, 'detail' is the technical
   fold-out, omitted means both (the guide's own view). */
function auditHtml(d, part){
  const s = d.score, seo = d.seo, ux = d.ux, fr = d.freshness, bl = d.blog;

  /* One view of the score, not three. The strip and the card grid said the
     same thing as the bars below them, which made the page feel like work. */

  /* headline: the three things that matter most */
  const crit = s.findings.filter(f => f.severity === 'critical');
  const top3 = (crit.length ? crit : s.findings).slice(0, 3);
  const takeaway = top3.length ? `
    <div class="takeaway${crit.length ? '' : ' ok'}">
      <h4>${crit.length ? 'Fix these first' : 'Worth improving'}</h4>
      <ol>${top3.map(f => `<li><b>${esc(f.label)}.</b> ${esc(f.detail)}</li>`).join('')}</ol>
    </div>` : '';

  /* full findings list, folded */
  const findingsHtml = s.findings.length
    ? s.findings.map(f => `<div class="finding ${f.severity}"><div class="tick"></div><div class="body">
        <div class="label">${esc(f.label)}</div>
        <div class="detail">${esc(f.detail)}</div>
        <div class="area">${esc(f.area)}</div></div></div>`).join('')
    : '<p class="clean">No issues flagged. That is rare.</p>';

  const posts = (bl.recentPosts && bl.recentPosts.length)
    ? `<ul class="posts">${bl.recentPosts.map(p =>
        `<li><span>${esc(p.title || 'Untitled post')}</span><time>${fmtDate(p.date)}</time></li>`).join('')}</ul>`
    : '';

  const fold = (title, count, inner, open) =>
    `<details class="fold"${open ? ' open' : ''}>
       <summary>${esc(title)}${count ? `<span class="count${count.warn ? ' warn' : ''}">${esc(count.text)}</span>` : ''}</summary>
       <div class="inner">${inner}</div>
     </details>`;

  const caseBlock = `
  <div data-sec="score">
  <div class="meter">
    <div class="meter-top">
      <div class="meter-score">${s.total}</div>
      <div class="meter-grade">Grade ${esc(s.grade)}</div>
      <div class="meter-verdict">${esc(verdict(s.total))}</div>
    </div>
  </div>

  <p class="meter-help">The score is out of 100, across the four things below.
     Each one is explained in plain terms.</p>

  <div class="scorebars">
    ${s.breakdown.map(b => vizBar(b.area, b.score, b.max, {
      right: `${b.score} out of ${b.max}`,
      note: glanceSay(b.area, b.score, b.max)
    })).join('')}
  </div>
  </div>

  <div data-sec="fixfirst">${takeaway}</div>`;

  const detailBlock = `
  <div data-sec="detail">

  <div class="folds">
    <h3>The full detail</h3>

    ${fold('Everything we found', { text: s.findings.length + ' items', warn: crit.length > 0 }, findingsHtml, false)}

    ${fold('How search engines see this page', null, `
      <div class="snippet"><div class="k">Title shown in search results</div>
        <div class="v ${seo.title?'':'empty'}">${seo.title ? esc(seo.title) : 'Missing'}</div></div>
      <div class="snippet"><div class="k">Description shown underneath</div>
        <div class="v ${seo.description?'':'empty'}">${seo.description ? esc(seo.description) : 'Missing — Google will write its own'}</div></div>
      <div class="snippet"><div class="k">Main heading on the page</div>
        <div class="v ${seo.h1s.length?'':'empty'}">${seo.h1s.length ? esc(seo.h1s[0]) : 'Missing'}</div></div>
      <div class="grid" style="margin-top:18px">
        ${row('Headings (H2 / H3)', `${seo.h2Count} / ${seo.h3Count}`)}
        ${row('Words of content', seo.wordCount)}
        ${row('Links on page', `${seo.internalLinks} internal, ${seo.externalLinks} out`)}
        ${row('Images missing alt text', `${seo.imagesMissingAlt} of ${seo.imageCount}`)}
        ${row('Structured data', seo.schemaBlocks ? `${seo.schemaBlocks} block(s)` : yn(false,'','None'))}
        ${row('Canonical tag', yn(!!seo.canonical))}
        ${row('Social preview image', yn(!!seo.ogImage))}
        ${row('Language set', seo.lang ? esc(seo.lang) : yn(false))}
        ${row('robots.txt', yn(fr.robotsTxt))}
        ${row('XML sitemap', yn(fr.sitemapFound))}
      </div>`, false)}

    ${fold('Visitor experience', null, `
      <div class="grid">
        ${row('Secure (HTTPS)', yn(ux.https))}
        ${row('Mobile-ready', yn(ux.mobileReady))}
        ${row('Server response', `${(ux.responseMs/1000).toFixed(2)}s`)}
        ${row('Page HTML size', `${ux.htmlKb} KB`)}
        ${row('Redirects before load', ux.redirectHops)}
        ${row('Scripts / stylesheets', `${ux.scripts} / ${ux.stylesheets}`)}
        ${row('Lazy-loaded images', `${ux.lazyImages} of ${ux.imageCount}`)}
        ${row('Modern image formats', ux.modernFormats ? yn(true) : yn(false,'','None'))}
        ${row('Compression', ux.compression ? esc(ux.compression) : yn(false,'','None'))}
        ${row('Tap-to-call link', yn(ux.hasTelLink))}
        ${row('Contact form', yn(ux.forms > 0))}
        ${row('Security headers', yn(ux.hsts && ux.xContentType, 'Present', 'Incomplete'))}
      </div>`, false)}

    ${fold('When the site was last touched',
      fr.daysSinceAnyUpdate != null ? { text: fr.daysSinceAnyUpdate + ' days ago', warn: fr.daysSinceAnyUpdate > 365 } : null, `
      <div class="grid">
        ${row('Most recent update', fr.newestLastmod ? fmtDate(fr.newestLastmod) : 'Not published')}
        ${row('Days since that update', fr.daysSinceAnyUpdate ?? '—')}
        ${row('Pages in sitemap', fr.pageCount || '—')}
        ${row('Pages with a date', fr.withLastmod || '—')}
        ${row('Untouched over a year', fr.staleOverYear || (fr.withLastmod ? '0' : '—'))}
        ${row('Updated in last 90 days', fr.updatedLast90 || (fr.withLastmod ? '0' : '—'))}
        ${row('Oldest page date', fr.oldestLastmod ? fmtDate(fr.oldestLastmod) : '—')}
        ${row('Footer copyright year', fr.copyrightYear || '—')}
      </div>
      ${fr.notes && fr.notes.length ? `<p class="src">${esc(fr.notes.join(' '))}</p>` : ''}`, false)}

    ${fold('Blog activity',
      bl.daysSinceLastPost != null
        ? { text: 'last post ' + bl.daysSinceLastPost + ' days ago', warn: bl.daysSinceLastPost > 180 }
        : { text: 'none found', warn: true }, `
      <div class="grid">
        ${row('Blog or feed found', yn(bl.feedFound || !!bl.blogUrlFound))}
        ${row('Posts detected', bl.postCount || '—')}
        ${row('Most recent post', bl.latestPostDate ? fmtDate(bl.latestPostDate) : '—')}
        ${row('Days since last post', bl.daysSinceLastPost ?? '—')}
        ${row('Posts in last 90 days', bl.postsLast90 ?? '—')}
        ${row('Posts in last 12 months', bl.postsLast365 ?? '—')}
        ${row('Typical gap between posts', bl.averageGapDays ? bl.averageGapDays + ' days' : '—')}
        ${row('Publishing pattern', esc(bl.cadence))}
      </div>
      ${posts}`, false)}

    ${domainHtml(d.domain)}
  </div></div>`;

  if (part === 'case')   return caseBlock;
  if (part === 'detail') return detailBlock;
  return caseBlock + detailBlock;
}

function domainHtml(dm){
  if (!dm || !dm.queried) return '';
  const age = dm.ageYears !== null
    ? (dm.ageYears < 1 ? 'Under a year' : dm.ageYears + (dm.ageYears === 1 ? ' year' : ' years'))
    : '—';
  let exp = '—', expiringSoon = false;
  if (dm.daysToExpiry !== null){
    expiringSoon = dm.daysToExpiry < 45;
    exp = dm.daysToExpiry < 0
      ? `<span class="no">Expired ${Math.abs(dm.daysToExpiry)} days ago</span>`
      : expiringSoon
        ? `<span class="no">${fmtDate(dm.expires)} (${dm.daysToExpiry} days)</span>`
        : `${fmtDate(dm.expires)} (${dm.daysToExpiry} days)`;
  }
  const badge = dm.ageYears !== null
    ? `<span class="count${expiringSoon ? ' warn' : ''}">${esc(age)} old</span>` : '';
  return `<details class="fold"><summary>Domain registration${badge}</summary><div class="inner">
    <div class="grid">
      ${row('Domain', esc(dm.domain))}
      ${row('Registrar', dm.registrar ? esc(dm.registrar) : 'Not published')}
      ${row('Registered', dm.created ? fmtDate(dm.created) : '—')}
      ${row('Domain age', esc(age))}
      ${row('Expires', exp)}
      ${row('Privacy protection', dm.privacyProtected === null ? '—' : yn(dm.privacyProtected,'On','Off'))}
      ${row('DNSSEC', dm.dnssec === null ? '—' : yn(dm.dnssec,'Enabled','Off'))}
      ${row('Nameservers', dm.nameservers.length ? esc(dm.nameservers.length + ' found') : '—')}
    </div>
    <p class="src">Registration data from public RDAP records.</p>
  </div></details>`;
}


/* ── GoDaddy product catalog ──────────────────────────────────────────────
   `when` returns a reason string to auto-suggest the product, or null.
   `blurb` is what the CUSTOMER reads on the report, so it is written in
   benefit terms with no internal shorthand. Edit freely: adding an entry
   here puts it in the pitch panel automatically. */
const PRODUCTS = [
  { id:'wds-wp', name:'Website Design Services (WordPress)', cat:'Websites', unit:'build',
    url:'https://www.godaddy.com/websites/web-design',
    blurb:'Designers and copywriters build the site for you on WordPress. Consultation, written content and on-page SEO are part of the build, and an existing site can be redesigned with its content carried over. The right choice when the business needs a store, custom pages or room to grow.',
    when:(d,psi)=>{
      const p=(d.platform&&d.platform.primary)||'';
      const wp=/wordpress/i.test(p);
      const store=d.stack&&d.stack.hasStore;
      if (wp) return 'Already on WordPress, so a rebuild stays on the same platform';
      if (store) return 'Selling online, which needs the fuller WordPress build';
      if ((d.seo&&d.seo.wordCount||0)>900) return 'Enough content that it needs the fuller build';
      return null;
    }},

  { id:'wds-airo', name:'Website Design Services (Airo)', cat:'Websites', unit:'build',
    url:'https://www.godaddy.com/websites/web-design',
    blurb:'Our team builds the site for you using Airo, which gets a professional site live quickly and keeps it simple to maintain afterwards. The right choice for a straightforward business site that does not need a store or custom features.',
    when:(d,psi)=>{
      const p=(d.platform&&d.platform.primary)||'';
      if (/wordpress/i.test(p)) return null;
      if (d.stack&&d.stack.hasStore) return null;
      if (d.platform&&d.platform.confident&&/websites \+ marketing|wix|squarespace|weebly|duda/i.test(p))
        return `On ${p} and built by the owner, so a professional build is the step up`;
      if (!d.ux.mobileReady) return 'No mobile viewport, and a simple site is all this needs';
      if (psi&&psi.scores&&psi.scores.performance!==null&&psi.scores.performance<40)
        return `Mobile performance ${psi.scores.performance}/100 on a straightforward site`;
      if (d.freshness.daysSinceAnyUpdate>730) return 'Unchanged for 2+ years and simple enough for a quick rebuild';
      return null;
    }},

  { id:'wsm', name:'Website Builder (Airo)', cat:'Websites', unit:'site',
    url:'https://www.godaddy.com/websites/website-builder',
    blurb:'The business builds its own site by describing it to Airo, which generates pages, copy and images. Includes SEO tools, analytics, forms, SSL and one-click publishing on GoDaddy hosting, with appointments, blogs and portfolios available. The self-serve alternative when a professional build is not wanted.',
    when:(d)=>{
      if (d.platform&&d.platform.confident&&/websites \+ marketing/i.test(d.platform.primary||'')) return null;
      if (!d.ux.forms&&!d.stack?.hasBooking) return 'No contact form and no booking tool';
      return null;
    }},

  { id:'care', name:'Website Care', cat:'Websites', unit:'site',
    url:'https://www.godaddy.com/help/whats-included-in-website-care-40136',
    blurb:'Request changes to the site and our team makes them for you: text and image updates, new pages, contact forms, seasonal refreshes and plugin maintenance.',
    when:(d)=>{
      if (d.freshness.daysSinceAnyUpdate>365) return `Nothing updated in ${Math.floor(d.freshness.daysSinceAnyUpdate/365)}+ year(s)`;
      if (d.freshness.copyrightYear && d.freshness.copyrightYear < new Date().getFullYear()-1)
        return `Footer still says ${d.freshness.copyrightYear}`;
      return null;
    }},

  { id:'dms', name:'Digital Marketing Services', cat:'Marketing', unit:'month',
    url:'https://www.godaddy.com/online-marketing/digital-marketing-services',
    blurb:'A team runs the marketing month to month. Every plan includes quarterly SEO scans with fixes applied, homepage refreshes and requested website updates to copy, images, navigation and hours. Premium adds paid social and search ad spend across Meta, Instagram and Google, eight social posts a month, reputation management on Meta, Yelp and Google, email campaigns, a brand guide and a professional photoshoot.',
    when:(d,psi,places)=>{
      if (places&&places.found===false) return 'No Google Business Profile found';
      if (places&&places.found&&(places.reviewCount||0)<25) return `Only ${places.reviewCount||0} Google reviews`;
      if (places&&places.found&&places.rating!==null&&places.rating<4) return `Google rating ${places.rating.toFixed(1)} stars`;
      if (d.social&&!d.social.hasAny) return 'No social accounts linked';
      return null;
    }},

  { id:'seo', name:'SEO Services', cat:'Marketing', unit:'month',
    url:'https://www.godaddy.com/online-marketing/seo-services',
    blurb:'A do-it-for-you service. It opens with a call about the goals, then an audit and keyword research. On-site edits to titles, descriptions and alt tags come back for approval before anything changes. Off-site work covers directory listings, relevant link building and blog content, with rankings and traffic tracked in a dashboard. Works alongside Wix, Squarespace and Weebly as well as GoDaddy sites.',
    when:(d)=>{
      if (!d.freshness.sitemapFound) return 'No XML sitemap';
      if (!d.seo.title||!d.seo.description) return 'Missing title or meta description';
      if (d.blog.daysSinceLastPost===null&&!d.blog.feedFound) return 'No blog, no new indexable pages';
      if (d.blog.daysSinceLastPost>180) return `Blog dead ${d.blog.daysSinceLastPost} days`;
      return null;
    }},

  { id:'m365', name:'Microsoft 365 Email', cat:'Email', unit:'mailbox',
    url:'https://www.godaddy.com/email/professional-business-email',
    blurb:'Professional email at the business domain, with calendar, contacts and the Office apps, instead of a free personal address.',
    when:(d)=>{
      const i=d.infra||{}, h=(d.industry||{}).healthcare;
      const p=i.emailProvider||'';
      // A healthcare practice needs a BAA-eligible plan, which basic email is not.
      if (h && !/microsoft 365/i.test(p))
        return 'Healthcare practice: needs a BAA-eligible Microsoft 365 plan for patient email';
      if (!i.hasEmail) return 'No email set up on this domain at all';
      if (/godaddy email/i.test(p)) return 'On GoDaddy basic email, upgradeable to Microsoft 365';
      if (/microsoft 365/i.test(p)) return null;
      if (/mail forwarder/i.test(p)) return 'Only forwarding mail, no real mailbox';
      if (p) return `Email running on ${p}`;
      return 'Email on an unidentified provider';
    }},

  { id:'ssl', name:'SSL Certificate', cat:'Security', unit:'certificate',
    url:'https://www.godaddy.com/web-security/ssl-certificate',
    blurb:'Encrypts the connection and removes the browser warning. Domain Validation comes self-installed, automated, or fully managed by GoDaddy. Organization and Extended Validation additionally verify the business itself, which suits stores and anything handling sensitive customer data.',
    when:(d)=>{
      if (!d.ux.https) return 'Site not served over HTTPS';
      const t=d.tls||{};
      if (t.checked&&t.valid===false) return `Certificate problem: ${t.problem||'invalid'}`;
      if (t.daysRemaining!==null&&t.daysRemaining<30) return `Certificate expires in ${t.daysRemaining} days`;
      return null;
    }},

  { id:'security', name:'Website Security', cat:'Security', unit:'site',
    url:'https://www.godaddy.com/web-security/website-security',
    blurb:'Daily malware scanning with alerts, a web application firewall and continuous monitoring for blocklisting, SEO spam and uptime. Standard covers one cleanup a year; Advanced adds five cleanups, daily backups and DDoS protection; Premium makes cleanups and backup storage unlimited.',
    when:(d)=>{
      const u=d.ux||{};
      if (!u.hsts&&!u.csp&&!u.frameOptions) return 'No security headers or firewall detected';
      return null;
    }},

  { id:'backup', name:'Website Backup', cat:'Security', unit:'site',
    url:'https://www.godaddy.com/web-security/website-backup',
    blurb:'Takes a daily copy of the site so it can be restored quickly after a bad update, a hack or a hosting problem.',
    when:()=>null },

  { id:'domainprot', name:'Domain Protection', cat:'Domains', unit:'domain',
    url:'https://www.godaddy.com/domains/full-domain-protection',
    blurb:'Keeps the registrant details private and adds extra verification before the domain can be transferred or changed.',
    when:(d)=>{
      const dm=d.domain||{};
      if (dm.queried&&dm.privacyProtected===false) return 'Registrant details are public';
      return null;
    }},

  { id:'brandtlds', name:'Matching domain extensions', cat:'Domains', unit:'domain',
    url:'https://www.godaddy.com/domains',
    blurb:'Registering the matching extensions of your name keeps someone else from taking them, protects customers from landing on the wrong site, and lets every version point back to yours.',
    when:(d)=>{
      const b=d.brand||{};
      if (!b.checked) return null;
      if (b.taken.length) return `${b.taken.length} matching extension(s) owned by someone else`;
      if (b.available.length>=2) return `${b.available.length} matching extensions still unregistered`;
      return null;
    }},

  { id:'domainrenew', name:'Domain renewal / transfer', cat:'Domains', unit:'domain',
    url:'https://www.godaddy.com/domains',
    blurb:'Keeps the web address in the business’s hands. Consolidating the domain, hosting and email with one provider makes everything easier to manage.',
    when:(d)=>{
      const dm=d.domain||{};
      if (dm.daysToExpiry!==null&&dm.daysToExpiry<60) return `Domain expires in ${dm.daysToExpiry} days`;
      if (d.infra&&d.infra.registrar&&!/godaddy/i.test(d.infra.registrar)) return `Registered with ${d.infra.registrar}`;
      return null;
    }},

  { id:'mwp', name:'Managed Hosting for WordPress', cat:'Hosting', unit:'site',
    url:'https://www.godaddy.com/hosting/wordpress-hosting',
    blurb:'WordPress preinstalled with automatic updates, daily backups kept 30 days with one-click restore, a CDN, caching, malware scanning and a firewall. Includes staging with one-click publish and a migration wizard for moving an existing site across.',
    when:(d,psi)=>{
      const isWp=/wordpress/i.test((d.platform&&d.platform.primary)||'');
      if (isWp&&psi&&psi.scores&&psi.scores.performance!==null&&psi.scores.performance<50)
        return `WordPress site scoring ${psi.scores.performance}/100 on mobile`;
      if (isWp&&d.infra&&d.infra.hostingProvider&&!/godaddy/i.test(d.infra.hostingProvider))
        return `WordPress hosted on ${d.infra.hostingProvider}`;
      return null;
    }},

  { id:'hosting', name:'Web Hosting', cat:'Hosting', unit:'site',
    url:'https://www.godaddy.com/hosting/web-hosting',
    blurb:'Shared hosting with cPanel and Node.js support, unmetered bandwidth, daily backups, NVMe storage and a 99.9% uptime guarantee. Economy covers one site, Deluxe ten, Ultimate twenty-five, with free domain, email and SSL for the first year.',
    when:(d)=>{
      if (d.ux.responseMs>2000) return `Server took ${(d.ux.responseMs/1000).toFixed(1)}s to respond`;
      return null;
    }},

  { id:'wpsupport', name:'WordPress Premium Support', cat:'Hosting', unit:'site',
    url:'https://www.godaddy.com/help/wordpress-premium-support-40743',
    blurb:'Hands-on help with WordPress itself: plugin conflicts, theme problems, updates and the fixes that need someone in the dashboard.',
    when:()=>null },

  { id:'store', name:'Online Store (Airo)', cat:'Commerce', unit:'store',
    url:'https://www.godaddy.com/websites/online-store',
    blurb:'Sells products or services online, set up from a description by Airo. GoDaddy Payments is built in, inventory syncs across sales channels including in-person point of sale, and shipping and sales tax are handled automatically. The Premium plan suits bookings and services; Ecommerce suits physical or digital goods.',
    when:(d)=>{
      if (d.stack&&!d.stack.hasStore&&!d.stack.hasBooking&&d.stack.hasChat) return 'Taking enquiries but nothing can be booked or bought online';
      return null;
    }},

  { id:'payments', name:'Invoicing (GoDaddy Payments)', cat:'Commerce', unit:'account',
    url:'https://www.godaddy.com/payments',
    blurb:'Unlimited invoices sent by email or payment link, recurring invoices, saved customer cards and automatic reminders. Takes cards, ACH, Apple Pay and Google Pay, with next-business-day payouts and QuickBooks sync. The Plus plan lowers processing fees and puts the business logo and email on invoices.',
    when:(d)=>{
      const p=(d.stack&&d.stack.categories&&d.stack.categories['Payments & store'])||[];
      const other=p.find(x=>/stripe|paypal|square|toast|clover/i.test(x));
      if (other) return `Currently using ${other}`;
      return null;
    }},

  { id:'logo', name:'Logo Design Services', cat:'Brand', unit:'logo',
    url:'https://www.godaddy.com/websites/logo-design',
    blurb:'A professionally designed logo and the files to use it everywhere, from the site to signage and social profiles.',
    when:()=>null },

  { id:'phone', name:'Business Phone Number (Conversations)', cat:'Brand', unit:'number',
    url:'https://www.godaddy.com/conversations/business-phone-number',
    blurb:'A second number on the same phone, local or toll-free, so business calls and texts stay separate from personal. Calls, texts, email, Facebook, Instagram and WhatsApp land in one inbox, with business hours, voicemail and a website chat widget.',
    when:(d)=>{
      if (!d.ux.hasTelLink) return 'No tappable phone number on the site';
      return null;
    }},

  { id:'vps', name:'VPS Hosting', cat:'Hosting', unit:'server',
    url:'https://www.godaddy.com/hosting/vps-hosting',
    blurb:'A private server with full root access, NVMe storage and a dedicated IP, in Linux or Windows, with cPanel/WHM or Plesk optional. Managed VPS is the same server with GoDaddy handling administration. For a site that has outgrown shared hosting, several sites that need isolating, or an application that needs its own resources.',
    when:(d)=>{
      const st=d.stack||{}, inf=d.infra||{};
      if (st.hasStore && inf.host && !/godaddy/i.test(inf.host))
        return `Running a store on ${inf.host}, which is where resources usually start to bite`;
      return null;
    }},

  { id:'nodejs', name:'Node.js Hosting', cat:'Hosting', unit:'app',
    url:'https://www.godaddy.com/hosting/nodejs',
    blurb:'Deploys a Node app or framework site from a zip or a GitHub repo, detecting the framework and handling the build. HTTPS, a CDN and a web application firewall come with it, plus managed MySQL. Published apps run in a slot on a Web Hosting plan.',
    when:(d)=>{
      const fw=((d.stack&&d.stack.frameworks)||[]).join(' ');
      if (/next|nuxt|react|vue|remix/i.test(fw))
        return 'Front-end framework detected, which this deploys directly from a repo';
      return null;
    }},

  { id:'paylinks', name:'Online Pay Links', cat:'Commerce', unit:'account',
    url:'https://www.godaddy.com/payments/pay-links',
    blurb:'A shareable payment link or QR code with a secure checkout page, so the business can take card, Apple Pay, Google Pay or ACH without a store. Sent by text, email or social, or scanned in person. Separate from invoicing, though it can collect on an invoice already sent.',
    when:(d)=>{
      if (d.stack&&d.stack.hasStore) return null;
      const ind=(d.industry&&d.industry.guess)||'';
      if (/service|trade|home|consult|coach|legal|account/i.test(ind))
        return 'A service business with no checkout, so this takes payment without building a store';
      return null;
    }},

  { id:'pos', name:'Point of Sale', cat:'Commerce', unit:'terminal',
    url:'https://www.godaddy.com/payments/point-of-sale',
    blurb:'Smart Terminals for selling in person, with inventory, orders and customers synced to the online store and marketplaces. Point of Sale Plus adds unlimited products, stock alerts and user roles, and lowers the in-person processing rate.',
    when:(d)=>{
      const ind=(d.industry&&d.industry.guess)||'';
      if (/retail|shop|store|boutique|restaurant|cafe|food|bakery|salon/i.test(ind))
        return 'Sells in person, so the counter and the website can share one catalogue';
      return null;
    }},

];

/* Which products the scan itself points to, with the reason for each. */
function matchProducts(d, psi, places){
  const out = {};
  for (const p of PRODUCTS){
    let reason = null;
    try { reason = p.when(d, psi, places); } catch { reason = null; }
    if (reason) out[p.id] = reason;
  }
  return out;
}

/* ── Print-only cover and closing line ────────────────────────────────── */
function printCoverHtml(d, author, savedAt){
  const host = new URL(d.finalUrl).hostname.replace(/^www\./,'');
  const when = new Date(savedAt || d.scannedAt).toLocaleDateString(undefined,
    {year:'numeric', month:'long', day:'numeric'});
  const s = d.score;
  return `<div class="pcover printonly">
    <div class="pscore"><div class="pn">${s.total}</div><div class="pg">Grade ${esc(s.grade)}</div></div>
    <div class="ptitle">Website Health Check</div>
    <div class="psite">${esc(host)}</div>
    <div class="pmeta">
      Prepared${author && author.name ? ` by <b>${esc(author.name)}</b>` : ''}${
        author && author.title ? `, ${esc(author.title)}` : ''} on ${esc(when)}${
        author && author.email ? `<br>${esc(author.email)}` : ''}${
        author && author.phone ? ` &middot; ${esc(author.phone)}` : ''}${
        author && /^https?:\/\//i.test((author.booking || '').trim())
          ? `<br>Book a time: ${esc(author.booking.trim())}` : ''}<br>
      Independent review. Not a GoDaddy product, offer or endorsement.
    </div>
    <div style="clear:both"></div>
  </div>`;
}

function printFootHtml(){
  return `<div class="pfoot printonly">Produced by an automated scan of publicly available
    information at a single point in time. Informational only: not a professional audit, not a quote,
    and not a guarantee of search rankings, traffic or revenue. This report is independent and is not
    a product, service or endorsement of GoDaddy Inc.</div>`;
}

const EMAIL_SCENARIOS = [
  { id:'call', label:'After a call' },
  { id:'vm',   label:'Left a voicemail' },
  { id:'cold', label:'First contact' },
  { id:'bump', label:'No reply yet' },
  { id:'nosite', label:'They have no site' }
];

const EMAIL_TONES  = [{id:'warm',label:'Warm'},{id:'direct',label:'Direct'},{id:'formal',label:'Formal'}];

const EMAIL_LENGTHS= [{id:'brief',label:'Brief'},{id:'standard',label:'Standard'},{id:'detailed',label:'Detailed'}];

function firstSentence(t){
  const m = String(t || '').match(/^[^.]+\./);
  return m ? m[0] : String(t || '');
}

function urgentItem(audit){
  const t = audit.tls || {}, dm = audit.domain || {};
  if (t.daysRemaining !== null && t.daysRemaining !== undefined && t.daysRemaining < 0)
    return 'your SSL certificate has already expired, so browsers are warning visitors away';
  if (t.daysRemaining !== null && t.daysRemaining !== undefined && t.daysRemaining < 30)
    return `your SSL certificate expires in ${t.daysRemaining} days`;
  if (dm.daysToExpiry !== null && dm.daysToExpiry !== undefined && dm.daysToExpiry < 0)
    return 'your domain registration has lapsed';
  if (dm.daysToExpiry !== null && dm.daysToExpiry !== undefined && dm.daysToExpiry < 60)
    return `your domain comes up for renewal in ${dm.daysToExpiry} days`;
  const b = audit.brand || {};
  if (b.checked && b.taken && b.taken.length)
    return `someone else has registered ${b.taken[0]}`;
  return null;
}

/* Turns the plain draft into HTML so the call-to-action is a real
   hyperlink when pasted into Gmail or Outlook, rather than a bare URL. */
function emailHtml(plain){
  const esc2 = t => String(t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const link = t => t.replace(/(https?:\/\/[^\s<]+)/g,
    '<a href="$1" style="color:#0a7d72">$1</a>');
  const out = [];
  let list = null;
  const flush = () => { if (list){ out.push('<ul style="margin:0 0 14px;padding-left:20px">'
    + list.join('') + '</ul>'); list = null; } };

  plain.split('\n').forEach(raw => {
    const cta = raw.match(/^@@CTA@@(.*?)\|(.*)$/);
    if (cta){
      flush();
      out.push(`<p style="margin:0 0 16px"><a href="${esc2(cta[2])}" `
        + `style="background:#111;color:#fff;text-decoration:none;font-weight:700;`
        + `padding:11px 22px;border-radius:999px;display:inline-block">${esc2(cta[1])}</a></p>`);
      return;
    }
    const li = raw.match(/^\s{2}-\s(.*)$/);
    if (li){ (list ||= []).push(`<li style="margin:0 0 5px">${link(esc2(li[1]))}</li>`); return; }
    flush();
    if (!raw.trim()) return;
    out.push(`<p style="margin:0 0 14px">${link(esc2(raw))}</p>`);
  });
  flush();
  return `<div style="font:15px/1.6 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1a1a1a">`
    + out.join('') + '</div>';
}

function buildEmail(opts){
  const { audit, ids, quote, author, scenario, tone, length, customer, link, opts: flags } = opts;
  const f = flags || {};
  const q = quote || {}, prices = q.prices || {}, terms = q.terms || {};
  const host = (() => { try { return new URL(audit.finalUrl).hostname.replace(/^www\./,''); }
                        catch { return 'your site'; } })();
  const who = (customer || '').trim();
  const sc = scenario || 'call', tn = tone || 'warm', ln = length || 'standard';
  const bk = (() => { const v = (author.booking || '').trim();
    if (!v) return ''; return /^https?:\/\//i.test(v) ? v : 'https://' + v; })();

  const greet = tn === 'formal'
    ? (who ? `Dear ${who},` : 'Hello,')
    : (who ? `Hi ${who},` : 'Hi there,');

  /* Subject lines. Short beats clever: inbox previews cut around 45
     characters on a phone, and anything that reads like a campaign gets
     skimmed past. Three options, most specific first. */
  const findings = (audit.score && audit.score.findings) || [];
  const crit = findings.filter(x => x.severity === 'critical');
  const headline = (crit[0] || findings[0] || {}).label || '';
  const short = headline ? headline.replace(/\.$/, '').toLowerCase() : '';

  const subjectsFor = () => {
    const S = {
      call: [`${host}: what we went through`, `The review for ${host}`, 'Following our call today'],
      vm:   [`Tried you today, ${host} review inside`, `${host}: I had a look`, 'Missed you earlier'],
      cold: [short ? `${host}: ${short}` : `A few things on ${host}`,
             `Noticed on ${host}`, `Had a look at ${host}`],
      nosite: [`Nobody can find ${host} yet`, `${host}: getting you found`, 'About your online listing'],
      bump: [`Still worth a look, ${host}?`, 'Bumping this up', `${host}: did this reach you?`]
    };
    const list = (S[sc] || S.call).slice();
    if (tn === 'formal'){
      const F = { call:`Website review for ${host}`, vm:`Website review for ${host}`,
                  cold:`Website review for ${host}`, nosite:`Website proposal for ${host}`,
                  bump:`Further to my message regarding ${host}` };
      list.unshift(F[sc] || F.call);
    }
    return [...new Set(list)].slice(0, 3);
  };
  const subjects = subjectsFor();

  /* The opener is the inbox preview text, so it carries the specific
     thing rather than a pleasantry. */
  const OPENERS = {
    call: {
      warm:'Thanks for your time today. Here is the review we went through, with the options I mentioned.',
      direct:'Following up on our call. Review attached, and what we discussed is below.',
      formal:'Thank you for your time today. Please find below a summary of the review we discussed.' },
    vm: {
      warm:`I tried you earlier and left a message. In the meantime I ran a review of ${host}, so there is something concrete to look at when we speak.`,
      direct:`I called earlier. I have run a review of ${host} in the meantime, summary below.`,
      formal:`I attempted to reach you by telephone earlier. In the interim I have completed a review of ${host}.` },
    cold: {
      warm: short
        ? `I ran a review of ${host} before getting in touch, and the thing that stood out was ${short}. A couple of others below.`
        : `I ran a review of ${host} before getting in touch. A few things stood out that seemed worth passing on.`,
      direct: short
        ? `${short} on ${host}. That one is costing you, and there are a couple more below.`
        : `I ran a review of ${host}. A few things are costing you visibility. Summary below.`,
      formal:`I am writing having completed a review of ${host}. The findings below may be of interest.` },
    nosite: {
      warm:'I looked for your business online and could not find a website. Most people check before they call, and right now there is nothing for them to find.',
      direct:'You do not have a website. People check before they call, and with nothing to find they call whoever does.',
      formal:'I have reviewed your current online presence and note that no website is presently published.' },
    bump: {
      warm:'I know things get busy, so I am putting this back in front of you in case it got buried.',
      direct:'Circling back in case this got lost.',
      formal:'Further to my previous correspondence, I wanted to ensure the review below reached you.' }
  };

  const parts = [greet, ''];

  const urgent = urgentItem(audit);

  /* A number is concrete and gets read. Offered rather than forced, because
     a low score opens a cold email badly if the tone is wrong. */
  const sTotal = audit.score && audit.score.total;
  if (f.score && typeof sTotal === 'number'){
    parts.push(tn === 'formal'
      ? `The review I ran scores ${host} at ${sTotal} out of 100. The detail is below.`
      : `The review I ran puts ${host} at ${sTotal} out of 100, which is ${
          sTotal >= 80 ? 'a solid base with a few gaps' :
          sTotal >= 60 ? 'workable, with a few things costing you' :
                         'lower than it needs to be'}.`, '');
  }

  let opener = OPENERS[sc][tn] || OPENERS.call.warm;
  if (f.score && sc === 'cold' && tn !== 'formal')
    opener = short ? `The thing that stood out was ${short}. A couple of others below.`
                   : 'A few things stood out that seemed worth passing on.';
  parts.push(opener, '');

  if (f.findings !== false){
    const pool = crit.length ? crit : findings;
    const top = pool.slice(0, ln === 'detailed' ? 3 : ln === 'brief' ? 1 : 2);
    if (top.length && ln === 'brief'){
      parts.push(`The main one: ${top[0].label.toLowerCase()}.`, '');
    } else if (top.length){
      parts.push(tn === 'formal' ? 'Principal findings:' : 'What stood out:');
      top.forEach(x => parts.push(`  - ${x.label}. ${ln === 'detailed' ? x.detail : ''}`.trimEnd()));
      parts.push('');
    }
  }

  const chosen = PRODUCTS.filter(p => (ids || []).includes(p.id));
  if (chosen.length || (q.customs || []).length){
    parts.push(tn === 'formal' ? 'Recommendations:' : 'What I would suggest:');
    const nItems = chosen.length + (q.customs || []).length;
    const priceLine = (name, blurb, rawPrice, term, n, unit) => {
      const count = Math.max(1, parseInt(n, 10) || 1);
      const amount = parseMoney(rawPrice);
      let cost = '';
      if (f.pricing !== false && rawPrice){
        const shown = amount !== null ? money(amount) : rawPrice;
        const many = count > 1 && amount !== null;
        const head = many ? money(amount * count) : shown;
        const note = many ? ` (${count} ${plural(unit || 'item', count)} at ${shown} each)` : '';
        cost = `, ${head}${term ? ` ${termPhrase(term)}` : ''}${note}`;
      }
      // with a long list the blurbs bury the prices, so they drop out
      const room = ln === 'detailed' || (ln === 'standard' && nItems <= 3);
      const desc = ln === 'brief' || !room || !blurb
        ? '' : ': ' + (ln === 'detailed' ? blurb : firstSentence(blurb));
      return `  - ${name}${desc}${cost}`;
    };
    chosen.forEach(p => {
      parts.push(priceLine(
        withTier(p.id, p.name, q), p.blurb, (prices[p.id] || '').trim(), (terms[p.id] || '').trim(),
        (q.qty || {})[p.id] || 1, p.unit));
      const dt = detailOf(p.id, q).trim();
      if (dt) parts.push(`      ${dt}`);
    });
    (q.customs || []).forEach(c => parts.push(priceLine(
      c.name, c.blurb, (c.price || '').trim(), (c.term || '').trim(), c.qty || 1, c.unit)));

    if (f.pricing !== false){
      const auto = totalsLine(quoteTotals(ids || [], q, q.customs));
      const tot = (q.total || '').trim() || auto;
      if (tot) parts.push(`  Estimated total: ${tot}`);
    }
    parts.push('');
  }

  if (link) parts.push(`The full review is here: ${link}`, '');
  else parts.push('The full review is attached as a PDF.', '');

  /* One clear ask. Three options read as a menu and get no answer; a
     single action with one fallback line gets a reply. */
  if (f.cta !== false && bk){
    parts.push('@@CTA@@' + (tn === 'formal' ? 'Arrange a time' : 'Book a call') + '|' + bk);
    parts.push(tn === 'formal'
      ? 'Alternatively, reply with times convenient to you and I will arrange it.'
      : 'If none of those slots work, just reply with a couple of times and I will set it up.', '');
  } else {
    parts.push(tn === 'formal'
      ? 'If helpful, reply with times convenient to you and I will arrange a call.'
      : 'Reply with a couple of times that work and I will set up a call.', '');
  }

  /* A question at the end asks for the reply outright. */
  if (tn !== 'formal' && ln !== 'detailed'){
    parts.push(sc === 'bump'
      ? 'Worth a conversation, or shall I leave it there?'
      : (short ? `Is ${short} something you already knew about?`
               : 'Is this something you are already looking at?'), '');
  }

  const SIGNOFF = { warm:'Thanks,', direct:'', formal:'Kind regards,' };
  if (SIGNOFF[tn]) parts.push(SIGNOFF[tn]);
  parts.push(author.name || '');
  if (author.title) parts.push(`${author.title}, GoDaddy`);
  const sig = [author.email, author.phone].filter(Boolean).join('  |  ');
  if (sig) parts.push(sig);

  if (f.ps !== false && urgent){
    parts.push('', tn === 'formal'
      ? `P.S. ${urgent.charAt(0).toUpperCase()}${urgent.slice(1)}. Worth handling regardless of what else you decide.`
      : `P.S. ${urgent.charAt(0).toUpperCase()}${urgent.slice(1)}. That one has a clock on it.`);
  }

  const anyPrice = f.pricing !== false &&
    (chosen.some(p => (prices[p.id] || '').trim()) || (q.customs || []).some(c => (c.price || '').trim()));
  parts.push('', anyPrice
    ? 'Pricing above is indicative and is confirmed by GoDaddy at checkout. The review is an independent automated check, not a formal quote.'
    : 'The review is an independent automated check, not a formal quote.');

  const raw = parts.join('\n').replace(/\n{3,}/g, '\n\n');
  const body = raw.replace(/@@CTA@@(.*?)\|(.*)/g, (m, label, url) => `${label}: ${url}`);
  return { subject: subjects[0], subjects, body, html: emailHtml(raw),
           preview: (OPENERS[sc][tn] || '').slice(0, 100) };
}

function emailDraftHtml(audit){
  /* The PS is only offered when there is something time-bound to put in it. */
  const urgent = urgentItem(audit);
  const seg = (name, list, selected) => `<div class="mseg" data-group="${name}">${list.map(o =>
    `<button type="button" data-val="${esc(o.id)}"${o.id===selected?' class="sel"':''}>${esc(o.label)}</button>`).join('')}</div>`;

  return `<div class="mailer" id="mailer" data-sec="mailer">
    <header>
      <h3>Follow-up email</h3>
      <p>Written from the products you ticked. Change anything, then copy it across and attach the PDF.</p>
    </header>
    <div class="mbody">
      <div class="mrow">
        <div class="mfield"><label>Situation</label>${seg('scenario', EMAIL_SCENARIOS, 'call')}</div>
        <div class="mfield"><label>Tone</label>${seg('tone', EMAIL_TONES, 'warm')}</div>
      </div>
      <div class="mrow">
        <div class="mfield"><label>Length</label>${seg('length', EMAIL_LENGTHS, 'standard')}</div>
        <div class="mfield"><label for="mCust">Their first name <span class="opt">optional</span></label>
          <input type="text" id="mCust" placeholder="Joe" autocomplete="off"></div>
      </div>
      <div class="mtoggles">
        <label class="mtog"><input type="checkbox" id="tgFind" checked> Include what the scan found</label>
        <label class="mtog"><input type="checkbox" id="tgPrice" checked> Include pricing</label>
        <label class="mtog"><input type="checkbox" id="tgCta" checked> Book-a-call button
          <span class="utip" id="tgCtaTip"></span></label>
        <label class="mtog"><input type="checkbox" id="tgScore"> Open with their score</label>
        ${urgent ? `<label class="mtog"><input type="checkbox" id="tgPs" checked> Add a PS</label>` : ''}
      </div>
      <label for="mSubj">Subject <span class="opt" id="mSubjLen"></span></label>
      <input type="text" id="mSubj">
      <div class="msubjs" id="mSubjOpts"></div>
      <label for="mBody">Message <span class="opt" id="mWords"></span></label>
      <textarea id="mBody" rows="18" spellcheck="true"></textarea>
      <div class="mbtns">
        <button type="button" id="mCopyRich">Copy with the button as a link</button>
        <button type="button" class="ghost" id="mCopyAll">Copy as plain text</button>
        <button type="button" class="ghost" id="mCopyBody">Message only</button>
        <button type="button" class="ghost" id="mOpen">Open in email app</button>
        <button type="button" class="ghost" id="mReset">Rewrite</button>
      </div>
      <p class="mpreview" id="mPreview"></p>
      <p class="mnote" id="mNote">Attach the PDF yourself: use Save as PDF at the top of this report, then add it to the email.</p>
    </div>
  </div>`;
}

function complianceHtml(d, forGuide){
  const ind = d.industry || {};
  if (!ind.healthcare) return '';

  const i = d.infra || {};
  const provider = i.emailProvider || '';
  const onM365 = /microsoft 365/i.test(provider);

  // Already on a BAA-eligible platform: nothing to sell, one reminder for the guide.
  if (onM365){
    return forGuide ? `<div class="compnote">Healthcare practice, already on Microsoft 365.
      Worth confirming the Microsoft BAA is actually signed on the account.</div>` : '';
  }

  const kind = (ind.clinicalTerms && ind.clinicalTerms[0]) || 'healthcare';
  const current = !i.hasEmail ? 'There is no email set up on this domain.'
    : provider ? `Email currently runs on ${provider}.`
    : 'Email runs on an unidentified provider.';

  return `<div class="comp" data-sec="healthcare">
    <header>
      <h3>Healthcare practice: email</h3>
      <p>The site reads as a ${esc(kind)} practice${
        ind.likelyCoveredEntity ? ' and mentions insurance or billing' : ''}. ${esc(current)}</p>
    </header>
    <div class="cbody">
      <p class="cmain">GoDaddy offers HIPAA-compliant business email through Microsoft 365.
      It needs a Business Professional or Premium Security plan with the Microsoft Business
      Associate Agreement signed, which covers the email service.</p>
      ${forGuide ? `<div class="compnote">Email only. Hosting, Website Builder and Websites + Marketing
        are not covered for PHI, so do not position them as a HIPAA solution.</div>` : ''}
    </div>
  </div>`;
}

function brandHtml(b){
  if (!b || !b.checked) return '';
  const chip = (n, cls) => `<span class="chip ${cls}">${esc(n)}</span>`;
  const taken = b.taken.map(n => chip(n, 'taken'));
  const avail = b.available.map(n => chip(n, 'avail'));
  if (!taken.length && !avail.length) return '';

  let line = '';
  if (taken.length && avail.length)
    line = `${taken.length} matching extension${taken.length===1?' is':'s are'} already registered to someone else, and ${avail.length} ${avail.length===1?'is':'are'} still free.`;
  else if (taken.length)
    line = `${taken.length} matching extension${taken.length===1?' is':'s are'} already registered to someone else.`;
  else
    line = `${avail.length} matching extension${avail.length===1?' is':'s are'} still unregistered.`;

  return `<div class="brandbox">
    <div class="btitle">Matching extensions for ${esc(b.base)}</div>
    <div class="bline">${esc(line)}</div>
    <div class="chips">${taken.join('')}${avail.join('')}</div>
    <div class="blegend"><span class="dotx taken"></span>taken by someone else
      <span class="dotx avail"></span>available${b.note ? ' &middot; ' + esc(b.note) : ''}</div>
    <div class="src">Availability is indicative. Confirm at checkout before quoting.</div>
  </div>`;
}

function synthAudit(pr, places){
  const host = pr.ownsDomain && pr.domain ? pr.domain.name
    : (pr.suggestions && pr.suggestions[0] ? pr.suggestions[0].name : 'this business');
  const findings = [];
  findings.push({ area:'Website', severity:'critical', label:'There is no website to find',
    detail:'Most people look a business up before they get in touch, and right now there is nothing for them to see.' });
  if (!pr.ownsDomain)
    findings.push({ area:'Domain', severity:'critical', label:'No domain registered',
      detail:'The web address for the business name is still unclaimed, and anyone can take it.' });
  else if (pr.domainResolves === false)
    findings.push({ area:'Domain', severity:'critical', label:'The domain is registered but points nowhere',
      detail:'Someone typing it in gets an error rather than the business.' });
  if (!pr.hasEmail)
    findings.push({ area:'Email', severity:'warn', label:'No business email on the domain',
      detail:'Enquiries are going to a personal address, which reads as less established.' });
  if (places && places.found === false)
    findings.push({ area:'Local', severity:'critical', label:'No Google Business Profile either',
      detail:'For a local business this is the main way nearby customers find you.' });

  // Every renderer that might see this expects a full shape. Empty objects
  // throw the moment something reads an array off them.
  return {
    noSite: true,
    finalUrl: 'https://' + host,
    scannedAt: pr.checkedAt || new Date().toISOString(),
    score: { total: null, grade: null, breakdown: [], findings },
    prospect: pr,
    seo: { title:null, description:null, titleLength:0, descriptionLength:0, h1s:[], h1Count:0,
           h2Count:0, h3Count:0, wordCount:0, imageCount:0, imagesMissingAlt:0, internalLinks:0,
           externalLinks:0, canonical:null, ogImage:null, lang:null, schemaBlocks:0, schemaTypes:[],
           robotsMeta:null, favicon:false },
    ux: { https:true, mobileReady:true, forms:0, hasTelLink:false, hasMailLink:false, imageCount:0,
          responseMs:0, htmlKb:0, redirectHops:0, redirectChain:[], scripts:0, stylesheets:0,
          lazyImages:0, sizedImages:0, modernFormats:0, compression:null, hsts:false, csp:false,
          frameOptions:false, xContentType:false },
    freshness: { sitemapFound:false, robotsTxt:false, pageCount:0, withLastmod:0, staleOverYear:0,
                 updatedLast90:0, newestLastmod:null, oldestLastmod:null, daysSinceAnyUpdate:null,
                 copyrightYear:null, notes:[] },
    blog: { feedFound:false, blogUrlFound:null, postCount:0, latestPostDate:null, daysSinceLastPost:null,
            postsLast90:0, postsLast365:0, averageGapDays:null, cadence:'unknown', recentPosts:[] },
    social: { count:0, platforms:[], profiles:[], missingCore:['Facebook','Instagram'],
              hasAny:false, minimal:false },
    archive: { queried:false, snapshots:0, firstSeen:null, lastSeen:null, oldSnapshotUrl:null,
               oldSnapshotYear:null, snapshotUrl:null },
    domain: { queried:false, domain:host, registrar:null, created:null, expires:null, ageYears:null,
              daysToExpiry:null, privacyProtected:null, dnssec:null, nameservers:[], statuses:[] },
    infra: { ip:null, reverseDns:null, hostingProvider:null, networkOwner:null, dnsProvider:null,
             nameservers:[], emailProvider:pr.emailProvider || null, mxHosts:pr.mxHosts || [],
             hasEmail:!!pr.hasEmail, cdn:null, registrar:null, allOneProvider:false },
    tls: { checked:false, valid:null, issuer:null, issuerOrg:null, daysRemaining:null, protocol:null,
           selfSigned:false, hostnameMatches:null, problem:null, altNames:[], freeCert:null },
    stack: { count:0, categories:{}, technologies:[], hasAnalytics:false, hasAdPixel:false,
             hasEmailTool:false, hasChat:false, hasBooking:false, hasStore:false, hasReviews:false,
             adsWithoutAnalytics:false },
    brand: { checked:false, base:null, owned:[], taken:[], available:[], unknown:[], note:null },
    industry: { healthcare:false, confidence:'none', score:0, clinicalTerms:[], billingTerms:[],
                patientTerms:[], vendors:[], exemptNote:null, likelyCoveredEntity:false, risks:[] },
    local: {}, content: {}, indexability: {}, placeholder: { isPlaceholder:false },
    platform: { detected:[], primary:null, confident:false, scores:{} }
  };
}

function matchProspectProducts(pr, places){
  const out = {};
  const avail = (pr.suggestions || []).filter(s => s.available);

  out['wds-airo'] = 'No website at all, and Airo gets one live quickly';
  out['wds-wp'] = 'The fuller build if they need a store or custom pages';
  out.wsm = 'An alternative if they would rather manage it themselves';

  if (!pr.ownsDomain && avail.length)
    out.domainrenew = `${avail[0].name} is available to register now`;
  else if (pr.ownsDomain && pr.domainResolves === false)
    out.domainrenew = 'They own the domain but nothing is published on it';
  else if (pr.ownsDomain)
    out.domainrenew = `Domain already registered${pr.domain && pr.domain.registrar ? ` with ${pr.domain.registrar}` : ''}`;

  if (avail.length > 1) out.brandtlds = `${avail.length} matching extensions still unregistered`;

  if (pr.ownsDomain && !pr.hasEmail) out.m365 = 'They own the domain but have no email on it';
  else if (!pr.ownsDomain) out.m365 = 'No domain yet, so no professional email either';
  else if (pr.emailProvider && !/microsoft 365/i.test(pr.emailProvider))
    out.m365 = `Email running on ${pr.emailProvider}`;

  if (places && places.found === false)
    out.dms = 'No Google Business Profile found either';
  else if (places && places.found && (places.reviewCount || 0) < 25)
    out.dms = `Only ${places.reviewCount || 0} Google reviews and no website to send people to`;

  out.logo = 'Starting from nothing, so brand assets are part of the job';
  return out;
}

function prospectHtml(pr, places, forGuide){
  const avail = (pr.suggestions || []).filter(s => s.available);
  const taken = (pr.suggestions || []).filter(s => !s.available);

  const chips = (list, cls) => list.slice(0, 8)
    .map(s => `<span class="chip ${cls}">${esc(s.name)}</span>`).join('');

  /* what they do have */
  const facts = [
    row('Business', pr.name ? esc(pr.name) : '—'),
    row('Town', pr.city ? esc(pr.city) : '—'),
    row('Website', yn(false, '', 'None found')),
    row('Domain', pr.ownsDomain === true ? esc(pr.domain.name)
         : pr.ownsDomain === false ? yn(false,'','Not registered') : '—'),
    row('Domain points somewhere', pr.ownsDomain ? yn(!!pr.domainResolves) : '—'),
    row('Business email', pr.hasEmail
         ? (pr.emailProvider ? esc(pr.emailProvider) : esc(pr.mxHosts[0] || 'Set up'))
         : yn(false,'','None')),
    row('Google listing', places
         ? (places.found ? yn(true, `${places.reviewCount || 0} reviews`) : yn(false,'','Not found'))
         : '—'),
    row('Google rating', places && places.found && places.rating !== null
         ? esc(places.rating.toFixed(1)) + ' stars' : '—')
  ].join('');

  /* the argument for having one */
  const why = [
    ['Nobody can check you out before they call',
     'Most people look a business up before they get in touch. With nothing to find, the decision gets made on whoever does have a site.'],
    ['You are not in search results at all',
     'A Google listing helps locally, but without a website there is nothing to rank for the services people actually search for.'],
    ['Every enquiry has to come through a phone call',
     'No form, no booking, no way to ask a question at nine in the evening. That filters out the people who were only half decided.'],
    ['You do not own the space you are found in',
     'A profile on someone else’s platform can change its rules or disappear. A site at your own domain is yours.']
  ].map(([t, d]) => `<div class="mopp"><span class="dotc"></span><div class="txt">
      <div class="t">${esc(t)}</div><div class="d">${esc(d)}</div></div></div>`).join('');

  const domainBlock = (avail.length || taken.length) ? `
    <h5 class="crhead">Domain names for this business</h5>
    ${avail.length ? `<p class="topicline">${avail.length === 1
        ? `<b>${esc(avail[0].name)}</b> is available to register.`
        : `<b>${esc(avail[0].name)}</b> and ${avail.length - 1} other${avail.length > 2 ? 's' : ''} are available to register.`}</p>` : ''}
    <div class="chips" style="margin-top:10px">${chips(avail,'avail')}${chips(taken,'taken')}</div>
    <div class="blegend"><span class="dotx avail"></span>available
      <span class="dotx taken"></span>already registered</div>
    <p class="src">Availability is indicative. Confirm at checkout before quoting.</p>` : '';

  return `<div class="mktg nosite">
    <header>
      <h3>${esc(pr.name || 'This business')} has no website</h3>
      <p>${pr.ownsDomain
        ? 'They hold a domain, but there is nothing published on it.'
        : 'No website and no domain registered.'} Here is what that costs them, and what it would take to fix.</p>
    </header>
    <div class="items">
      <div class="grid">${facts}</div>
      ${domainBlock}
      <h5 class="crhead" style="margin-top:20px">Why this matters</h5>
      ${why}
    </div>
  </div>`;
}

/* Things you buy a number of. Everything else is one engagement, so a
   quantity box there just invites "1 month at $0.00 per Quarterly". */
const COUNTABLE = ['mailbox','domain','certificate','number','logo','user','seat'];
const isCountable = unit => COUNTABLE.includes(String(unit || '').toLowerCase());

/* How each product is normally sold, so the term is never blank. */
const DEFAULT_TERMS = {
  dms:'Monthly', seo:'Monthly', 'wds-wp':'One-time', 'wds-airo':'One-time',
  logo:'One-time', care:'Monthly', wpsupport:'Monthly', payments:'Monthly'
};
const defaultTerm = id => DEFAULT_TERMS[id] || '1 year';

/* Products sold in tiers. The guide picks one; it rides along into the
   quote, the proposal and the email so the customer sees which plan. */
const TIERS = {
  m365:   ['Email Essentials', 'Email Plus with Security',
           'Secure Online Essentials', 'Secure Business Professional'],
  'wds-wp': ['Standard Website', 'Premium Website', 'Premium Web Store'],
  store:  ['Free', 'Premium', 'Ecommerce'],
  hosting:['Economy', 'Deluxe', 'Ultimate'],
  mwp:    ['Basic', 'Deluxe', 'Ultimate'],
  vps:    ['1 vCPU / 2GB', '2 vCPU / 4GB', '4 vCPU / 8GB', '4 vCPU / 16GB', 'Managed VPS'],
  phone:  ['Deluxe (local number)', 'Ultimate (toll-free)'],
  ssl:    ['Basic DV', 'Automated DV', 'Fully-Managed DV',
           'Organization Validation (OV)', 'Extended Validation (EV)'],
  security:['Standard', 'Advanced', 'Premium'],
  payments:['Free', 'Plus'],
  paylinks:['Free', 'Plus'],
  pos:    ['Smart Terminal Pro', 'Smart Terminal Duo', 'Smart Terminal Flex',
           'Card Reader', 'Point of Sale Plus (software)']
};
const tierOf = (id, q) => ((q && q.tier) || {})[id] || '';
const detailOf = (id, q) => ((q && q.detail) || {})[id] || '';

/* Domain products are the ones where the exact names matter, so the guide
   can paste what they actually want the customer to register. */
const isDomainProduct = id => {
  const p = PRODUCTS.find(x => x.id === id);
  return !!p && p.cat === 'Domains';
};
const withTier = (id, name, q) => { const t = tierOf(id, q); return t ? `${name} (${t})` : name; };

const TERMS = ['One-time','Monthly','Quarterly','3 months','6 months','1 year','2 years',
  '3 years','5 years','10 years'];

/* Which blocks the customer is allowed to see. The disclaimer is not here on
   purpose: it is not optional. */
/* Everything the scan gathered is included to start with. Untick to keep a
   section out of the customer's link and PDF; the guide keeps seeing it
   either way, marked as excluded. */
const SECTIONS = [
  { key:'quote',       label:'Proposal and pricing',      on:true,
    note:'The products you quoted, with prices and terms' },
  { key:'score',       label:'Health score and breakdown', on:true,
    note:'The overall score and the four areas' },
  { key:'fixfirst',    label:'Where there is room to improve', on:true,
    note:'The findings, written for the customer' },
  { key:'fit',         label:'Recommended solutions',     on:true,
    note:'Why each service was suggested' },
  { key:'marketing',   label:'Online presence',           on:true,
    note:'Google listing, social, blog, archive comparison' },
  { key:'healthcare',  label:'Healthcare email note',     on:true,
    note:'Only appears for healthcare businesses' },
  { key:'speed',       label:'Speed, measured by Google', on:true,
    note:'Lighthouse scores and the biggest wins' },
  { key:'seo',         label:'Search engine detail',      on:true,
    note:'Page-by-page table, metadata, indexing' },
  { key:'setup',       label:'Hosting and technology',    on:true,
    note:'Platform, host, DNS, certificate, stack' },
  { key:'detail',      label:'Full finding list',         on:true,
    note:'Every check, grouped and expandable' },
  { key:'recommended', label:'Product summary list',      on:true,
    note:'A plain list of the recommended products' },
  { key:'tech',        label:'What they already have',    on:false,
    note:'Platform, host, registrar, email, certificate and tools. Off by default: it is mostly useful to you, not to them.' },
  { key:'wins',        label:'What is working well',      on:true,
    note:'The verified strengths, shown before the gaps' },
  { key:'profile',     label:'Business profile',          on:false,
    note:'Name, address, hours and categories read from the page markup. Off by default: the customer already knows their own details.' },
  { key:'conversion',  label:'How ready the site is to convert', on:true,
    note:'The actions a visitor expects from this kind of business, and which are present' },
  { key:'advertising', label:'Advertising and tracking',  on:true,
    note:'Which tags are installed. It never claims a campaign is running.' },
  { key:'emailauth',   label:'Email deliverability',      on:true,
    note:'SPF and DMARC records. DKIM cannot be checked without the selector.' },
  { key:'headers',     label:'Security headers',          on:false,
    note:'MDN HTTP Observatory grade. Off by default: it is technical and easy to misread as a breach.' },
  { key:'localseo',    label:'Site and Google listing',   on:true,
    note:'Whether the name, address and phone match between the two' },
  { key:'oppassess',   label:'Digital opportunity areas', on:false,
    note:'The nine-area assessment. Off by default: it is written for you, not for them.' }
];
function defaultInclude(){
  const o = {};
  SECTIONS.forEach(s => { o[s.key] = s.on; });
  return o;
}

/* "$1,499.00 build" -> 1499. First number wins; nothing parseable returns null. */
/* mailbox -> mailboxes, not mailboxs */
function plural(word, n){
  const w = String(word || 'item');
  if (n === 1) return w;
  if (/(s|x|z|ch|sh)$/i.test(w)) return w + 'es';
  if (/[^aeiou]y$/i.test(w)) return w.slice(0,-1) + 'ies';
  return w + 's';
}

function parseMoney(v){
  const m = String(v || '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
}
const money = n => '$' + n.toLocaleString(undefined, { minimumFractionDigits: n % 1 ? 2 : 0,
                                                      maximumFractionDigits: 2 });

function lineTotal(q, id){
  const p = parseMoney((q.prices || {})[id]);
  if (p === null) return null;
  const n = Math.max(1, parseInt((q.qty || {})[id], 10) || 1);
  return p * n;
}

/* Totals grouped by term, because "$1,499 one-time plus $180/mo" is the honest
   shape of most of these quotes. */
function quoteTotals(ids, q, customs){
  const buckets = new Map();
  const addTo = (term, amount) => {
    if (amount === null) return;
    const t = (term || 'Not specified').trim() || 'Not specified';
    buckets.set(t, (buckets.get(t) || 0) + amount);
  };
  ids.forEach(id => addTo((q.terms || {})[id], lineTotal(q, id)));
  (customs || []).forEach(c => {
    const p = parseMoney(c.price);
    if (p === null) return;
    addTo(c.term, p * Math.max(1, parseInt(c.qty, 10) || 1));
  });
  return [...buckets.entries()].map(([term, amount]) => ({ term, amount }));
}

/* "per monthly" is not English. Turn a term into a phrase that reads. */
function termPhrase(term){
  const t = String(term || '').trim().toLowerCase();
  if (!t || /not specified/.test(t)) return '(term not set)';
  if (/one-?time/.test(t)) return 'one-time';
  if (t === 'monthly')   return 'per month';
  if (t === 'quarterly') return 'per quarter';
  if (t === '1 year')    return 'per year';
  return 'per ' + t;
}

function totalsLine(totals){
  if (!totals.length) return '';
  const once = totals.filter(t => /one-?time/i.test(t.term));
  const rest = totals.filter(t => !/one-?time/i.test(t.term));
  // A line with no term picked yet gets the amount and nothing invented after it.
  const parts = once.map(t => `${money(t.amount)} one-time`)
    .concat(rest.map(t => `${money(t.amount)} ${termPhrase(t.term)}`));
  return parts.join(', then ');
}

/* ── Pitch panel (guide view only) ───────────────────────────────────────
   Condensed on purpose: the catalog is one line per product, and only the
   things you have actually picked get fields to fill in. */
function pitchPanelHtml(suggested, picked, quote, include){
  const q = quote || {};
  const sel = [...(picked || [])];
  const customs = q.customs || [];
  const inc = include || defaultInclude();

  const termOpts = (v) => TERMS.map(t =>
    `<option value="${esc(t)}"${t === v ? ' selected' : ''}>${esc(t)}</option>`).join('');

  /* One card per thing being quoted. The fields sit in a fixed grid so the
     Qty, Price and Term columns line up down the whole list, which is what
     makes it skimmable on a call. */
  const line = (id, name, unit, price, term, qty, isCustom, idx, tier, blurb, detail) => {
    const tot = isCustom
      ? (parseMoney(price) === null ? null : parseMoney(price) * Math.max(1, parseInt(qty,10) || 1))
      : lineTotal(q, id);
    const countable = isCustom || isCountable(unit);
    const n = Math.max(1, parseInt(qty, 10) || 1);
    const tiers = TIERS[id] || [];
    return `<div class="pline${countable ? '' : ' svc'}" data-id="${esc(id)}"${
        isCustom ? ` data-custom="${idx}"` : ''}>
      <div class="pl-head">
        ${isCustom
          ? `<input class="pl-cname" type="text" value="${esc(name === 'Custom item' ? '' : name)}"
                    placeholder="What are you quoting?" aria-label="Product or service name">`
          : `<span class="pl-name">${esc(name)}</span>`}
        <button type="button" class="pl-rm" title="Remove from the quote"
                aria-label="Remove ${esc(name)} from the quote">Remove</button>
      </div>

      ${isCustom ? `<input class="pl-cblurb" type="text" value="${esc(blurb || '')}"
             placeholder="One line the customer will read (optional)" aria-label="Description">` : ''}

      <div class="pl-extras">
        <label class="plf plf-plan">
          <span class="plf-l">Plan or tier</span>
          <input class="pl-tier" type="text" value="${esc(tier || '')}"
                 list="tiers-${esc(id)}" autocomplete="off"
                 placeholder="${tiers.length ? 'Pick one, or type it' : 'Type the plan name'}">
          ${tiers.length ? `<datalist id="tiers-${esc(id)}">${
            tiers.map(t => `<option value="${esc(t)}"></option>`).join('')}</datalist>` : ''}
        </label>
        ${isDomainProduct(id) ? `
        <label class="plf plf-doms">
          <span class="plf-l">Exact domains to recommend</span>
          <input class="pl-detail" type="text" value="${esc(detail || '')}"
                 placeholder="joesplumbing.net, joesplumbing.co">
        </label>` : ''}
      </div>

      <div class="pl-grid">
        ${countable ? `
        <label class="plf plf-qty">
          <span class="plf-l">How many <span class="pl-unit" data-base="${esc(unit || 'item')}">${
            esc(plural(unit || 'item', n))}</span></span>
          <input class="pl-qty" type="text" inputmode="numeric" value="${esc(String(n))}">
        </label>` : ''}
        <label class="plf plf-price">
          <span class="plf-l">${countable ? 'Price each' : 'Price'}</span>
          <input class="pl-price" type="text" value="${esc(price || '')}" placeholder="$0.00">
        </label>
        <label class="plf plf-term">
          <span class="plf-l">Billed</span>
          <select class="pl-term"><option value="">Pick a term</option>${termOpts(term)}</select>
        </label>
        <div class="pl-tot">${tot === null || !countable || n < 2 ? '' : '= ' + money(tot)}</div>
      </div>
    </div>`;
  };

  const lines = sel.map(id => {
    const p = PRODUCTS.find(x => x.id === id);
    if (!p) return '';
    return line(id, p.name, p.unit, (q.prices||{})[id], (q.terms||{})[id],
                (q.qty||{})[id] || 1, false, null, tierOf(id, q), '', detailOf(id, q));
  }).join('')
  + customs.map((c, i) => line('custom' + i, c.name || 'Custom item', c.unit || 'item',
      c.price, c.term, c.qty || 1, true, i, c.tier || '', c.blurb, c.detail || '')).join('');

  const totals = quoteTotals(sel, q, customs);

  /* the picker, one line each, grouped by category */
  const cats = {};
  PRODUCTS.forEach(p => { (cats[p.cat] ||= []).push(p); });
  const CAT_ORDER = ['Email','Domains','Websites','Marketing','Security','Hosting','Commerce','Brand'];
  const ordered = Object.entries(cats).sort(
    (a,b) => (CAT_ORDER.indexOf(a[0])+99)%99 - (CAT_ORDER.indexOf(b[0])+99)%99);

  const rows = ordered.map(([cat, list]) => list.map(p => {
    const why = suggested[p.id];
    const on = sel.includes(p.id);
    return `<button type="button" class="prow${why ? ' sug' : ''}${on ? ' on' : ''}"
        data-id="${esc(p.id)}" data-sug="${why ? 1 : 0}"
        data-search="${esc((p.name + ' ' + cat + ' ' + (why || '')).toLowerCase())}">
      <span class="pr-tick" aria-hidden="true"></span>
      <span class="pr-main">
        <span class="pr-name">${esc(p.name)}</span>
        ${why ? `<span class="pr-why">${esc(why)}</span>`
              : `<span class="pr-cat">${esc(cat)}</span>`}
      </span>
    </button>`;
  }).join('')).join('');

  const nSug = Object.keys(suggested).length;
  const nOn  = sel.length + customs.length;

  const sections = SECTIONS.map(s =>
    `<label class="sectog"><input type="checkbox" class="sectogbox" value="${esc(s.key)}"${
      inc[s.key] ? ' checked' : ''}> ${esc(s.label)}</label>`).join('');

  return `<div class="pitch" id="pitch" data-sec="pitch">
    <header>
      <div>
        <h3>What to pitch</h3>
        <p>Your working panel. None of it reaches the customer except the products you quote.</p>
      </div>
      <div class="pcount"><b id="pitchCount">${nOn}</b> on the quote</div>
    </header>

    <div class="pgrid">
      <section class="pcol pcol-pick">
        <div class="pch">
          <h4><span class="pstep">1</span> Choose</h4>
          <span class="pch-n">${nSug ? `${nSug} matched by the scan` : 'nothing matched'}</span>
        </div>
        <div class="psearch">
          <input type="text" id="pSearch" placeholder="Search ${PRODUCTS.length} products&hellip;" autocomplete="off">
          <button type="button" id="pShowAll" class="pshow">Show all</button>
        </div>
        <div class="pcat" id="pCat" data-mode="suggested">${rows}</div>
      </section>

      <section class="pcol pcol-price">
        <div class="pch">
          <h4><span class="pstep">2</span> Price it</h4>
          <button type="button" class="paddcustom" id="pAddCustom">+ Something else</button>
        </div>
        <div class="plines" id="plines">
          ${lines || `<p class="plempty">Nothing on the quote yet.<br>
            Pick from the list on the left, or add something of your own.</p>`}
        </div>
        <div class="ptotals" id="ptotals">${totals.length
          ? `<span class="ptl">Adds up to</span><b>${esc(totalsLine(totals))}</b>` : ''}</div>
      </section>
    </div>

    <div class="pfoot">
      <details class="psections">
        <summary>What goes in the customer&rsquo;s report<span class="secount" id="secCount"></span></summary>
        <div class="secgrid">${sections}</div>
        <p class="secnote">The disclaimer is always included and cannot be turned off.</p>
      </details>

      <div class="qfields">
        <label for="qIntro">Note to the customer <span class="opt">optional</span></label>
        <textarea id="qIntro" rows="3" placeholder="Thanks for your time today. Here is what we talked through."></textarea>
        <label for="qTotal">Override the total <span class="opt">optional, otherwise it adds up on its own</span></label>
        <input type="text" id="qTotal" placeholder="${esc(totalsLine(totals) || 'e.g. $1,499 one-time, then $180/mo')}">
      </div>

      <div class="modes">
        <button type="button" data-mode="report" class="sel">Export as report</button>
        <button type="button" data-mode="proposal">Export as proposal</button>
      </div>
    </div>

    <footer><span id="pitchHint">Ticked products appear on the customer&rsquo;s report and PDF. This panel does not.</span></footer>
  </div>`;
}

/* ── Quote / proposal ─────────────────────────────────────────────────────
   Prices are whatever the guide typed, never generated here. Lines with no
   price still appear, marked for the guide to confirm. */
function quoteHtml(ids, quote, author, brief){
  const q = quote || {};
  const prices = q.prices || {}, terms = q.terms || {}, qty = q.qty || {};
  const customs = q.customs || [];
  const chosen = PRODUCTS.filter(p => (ids || []).includes(p.id));
  if (!chosen.length && !customs.length) return '';

  const row = (name, blurb, price, term, n, unit, detail) => {
    const amount = parseMoney(price);
    const total = amount === null ? null : amount * Math.max(1, parseInt(n,10) || 1);
    const count = Math.max(1, parseInt(n,10) || 1);
    return `<div class="qline">
      <div class="qmain">
        <div class="qname">${esc(name)}</div>
        ${blurb && !brief ? `<div class="qblurb">${esc(blurb)}</div>` : ''}
        ${detail ? `<div class="qdetail">${esc(detail)}</div>` : ''}
        ${count > 1 ? `<div class="qqty">${count} ${esc(plural(unit || 'item', count))}${
          amount !== null ? ` at ${esc(money(amount))} each` : ''}</div>` : ''}
      </div>
      <div class="qpcell">
        <div class="qprice${price ? '' : ' tbc'}">${
          total !== null ? esc(money(total)) : (price ? esc(price) : 'Price to confirm')}</div>
        ${term ? `<div class="qterm">${esc(termPhrase(term))}</div>` : ''}
      </div>
    </div>`;
  };

  const lines = chosen.map(p => row(withTier(p.id, p.name, q), p.blurb, prices[p.id],
      terms[p.id], qty[p.id] || 1, p.unit, detailOf(p.id, q)))
    .concat(customs.map(c => row(c.name, c.blurb, c.price, c.term, c.qty || 1, c.unit, c.detail)))
    .join('');

  const intro = (q.intro || '').trim();
  const totals = quoteTotals(ids || [], q, customs);
  const computed = totalsLine(totals);
  const total = (q.total || '').trim() || computed;
  const anyPrice = chosen.some(p => (prices[p.id] || '').trim()) || customs.some(c => (c.price || '').trim());

  return `<div class="quote" data-sec="quote">
    <header>
      <h3>Your proposal</h3>
      <p>Prepared${author && author.name ? ` by ${esc(author.name)}` : ''}${
        author && author.title ? `, ${esc(author.title)}` : ''} for the items we discussed.</p>
    </header>
    ${intro ? `<div class="qintro">${esc(intro).replace(/\n/g,'<br>')}</div>` : ''}
    <div class="qlines">${lines}</div>
    ${total ? `<div class="qtotal"><span>Estimated total</span><b>${esc(total)}</b></div>` : ''}
    <div class="qnote">${anyPrice
      ? `Pricing above was provided by your ${esc(roleWord(author))} and is indicative. Current pricing, terms, promotional periods and renewal rates are confirmed by GoDaddy at checkout.`
      : `Your ${esc(roleWord(author))} will confirm current pricing for each item.`} This proposal is not a contract or a binding offer.</div>
  </div>`;
}

/* ── Customer-facing recommendations ───────────────────────────────────── */
function recommendedHtml(ids, author){
  if (!ids || !ids.length) return '';
  const chosen = PRODUCTS.filter(p => ids.includes(p.id));
  const extra = ((author && author.__customs) || []);
  if (!chosen.length && !extra.length) return '';

  const cards = chosen.map(p => `<div class="rec">
      <div class="rname">${esc(p.name)}</div>
      <div class="rblurb">${esc(p.blurb)}</div>
      <a class="rlink" href="${esc(p.url)}" target="_blank" rel="noopener">What's included</a>
    </div>`).join('');

  return `<div class="recs" data-sec="recommended">
    <header><h3>Recommended for your business</h3>
      <p>Based on what this scan found. Your ${esc(roleWord(author))} can walk through any of these and give you current pricing.</p></header>
    <div class="recgrid">${cards}</div>
    <div class="recnote">These are suggestions from an automated scan, not a quote or a commitment. GoDaddy products and services are provided by GoDaddy under their own terms.</div>
  </div>`;
}

/* ── Hosting, domain, certificate and stack ────────────────────────────── */
function infraHtml(d){
  const i = d.infra || {}, t = d.tls || {}, st = d.stack || {};
  const plat = (d.platform && d.platform.primary) || null;

  /* certificate status is a sales trigger, so it gets its own card */
  let certCls = 'ok', certHead = 'Valid', certSub = '';
  if (!d.ux.https){ certCls='bad'; certHead='No certificate'; certSub='The site is not served securely.'; }
  else if (!t.checked){ certCls=''; certHead='Not checked'; certSub='The certificate could not be read.'; }
  else if (t.valid === false){
    certCls='bad'; certHead='Problem found';
    certSub = t.selfSigned ? 'The certificate is self-signed, so browsers will not trust it.'
      : t.hostnameMatches === false ? 'The certificate does not cover this address.'
      : (t.problem || 'The certificate is not trusted.');
  } else if (t.daysRemaining !== null && t.daysRemaining < 0){
    certCls='bad'; certHead='Expired'; certSub=`It ran out ${Math.abs(t.daysRemaining)} days ago.`;
  } else if (t.daysRemaining !== null && t.daysRemaining < 30){
    certCls='warn'; certHead=`${t.daysRemaining} days left`; certSub='Worth renewing before it lapses.';
  } else if (t.daysRemaining !== null){
    certSub = `Renews in ${t.daysRemaining} days.`;
  }

  const cert = `<div class="cert ${certCls}">
    <div class="ctop"><span class="chead">${esc(certHead)}</span>
      <span class="clabel">SSL certificate</span></div>
    ${certSub ? `<div class="csub">${esc(certSub)}</div>` : ''}
    ${t.issuerOrg || t.issuer ? `<div class="cmeta">Issued by ${esc(t.issuerOrg || t.issuer)}${t.freeCert ? ' (free certificate)' : ''}</div>` : ''}
  </div>`;

  /* tech stack chips, grouped */
  const cats = st.categories || {};
  const order = ['Analytics','Advertising','Email marketing','Chat & support','Booking',
                 'Payments & store','Reviews','Page builder','Framework','Accessibility','CRM','Maps & local'];
  const stackGroups = order.filter(c => cats[c] && cats[c].length).map(c =>
    `<div class="sgrp"><span class="scat">${esc(c)}</span>
      ${cats[c].map(n => `<span class="chip">${esc(n)}</span>`).join('')}</div>`).join('');

  const gaps = [];
  if (!st.hasAnalytics) gaps.push('no analytics installed');
  if (!st.hasEmailTool) gaps.push('no email marketing tool');
  if (!st.hasBooking && !st.hasStore) gaps.push('nothing bookable or purchasable');
  if (!st.hasChat) gaps.push('no chat or messaging widget');

  return `<div class="folds" data-sec="setup" style="margin-top:34px">
    <h3>How the site is put together</h3>
    ${cert}
    <div class="grid" style="margin-top:16px">
      ${row('Website platform', plat ? esc(plat) : 'Not identified')}
      ${row('Hosted with', i.hostingProvider ? esc(i.hostingProvider) : (i.networkOwner ? esc(i.networkOwner) : 'Not identified'))}
      ${row('Domain registrar', i.registrar ? esc(i.registrar) : 'Not published')}
      ${row('DNS managed by', i.dnsProvider ? esc(i.dnsProvider) : (i.nameservers.length ? esc(i.nameservers[0]) : '—'))}
      ${row('Email provider', i.hasEmail ? (i.emailProvider ? esc(i.emailProvider) : esc(i.mxHosts[0] || 'Custom')) : yn(false,'','None set up'))}
      ${row('CDN / proxy', i.cdn ? esc(i.cdn) : 'None detected')}
      ${row('Technologies found', st.count || 0)}
      ${row('Secure protocol', t.protocol ? esc(t.protocol) : '—')}
    </div>
    ${brandHtml(d.brand)}
    ${i.allOneProvider ? `<p class="src">Hosting, DNS and the domain all sit with the same provider.</p>` : ''}
    ${st.adsWithoutAnalytics ? `<p class="src" style="color:var(--crit)">Ad tracking is installed but no analytics, so ad spend cannot be measured.</p>` : ''}

    ${stackGroups ? `<details class="fold" style="margin-top:14px"><summary>Technology on the page<span class="count">${st.count}</span></summary>
      <div class="inner"><div class="stackwrap">${stackGroups}</div>
      ${gaps.length ? `<p class="src">Not found on the site: ${esc(gaps.join(', '))}.</p>` : ''}</div></details>`
      : (gaps.length ? `<p class="src">Not found on the site: ${esc(gaps.join(', '))}.</p>` : '')}
  </div>`;
}

/* ── Marketing opportunities ──
   Each item names the gap in the customer's language and what service closes it. */
function marketingHtml(d, places, forGuide){
  const social = d.social || { count:0, platforms:[], profiles:[], missingCore:['Facebook','Instagram'], hasAny:false };
  const ux = d.ux, bl = d.blog, fr = d.freshness, ar = d.archive || {};
  const items = [];

  /* reputation */
  if (places && places.found){
    const n = places.reviewCount || 0;
    const r = places.rating;
    if (n === 0){
      items.push(['high','No reviews on your Google listing',
        'Your business appears on Google Maps but has no reviews. Most people choose between businesses by comparing star ratings, so an empty listing loses to any competitor with even a handful.',
        'Reputation management']);
    } else if (n < 25){
      items.push(['high',
        `Only ${n} Google review${n===1?'':'s'}${r !== null && r < 4 ? ` at ${r.toFixed(1)} stars` : ''}`,
        `Competitors in most local categories carry well over a hundred. A thin review count reads as either new or inactive, and it is the first thing a customer compares.${r !== null && r < 4 ? ' With a rating under four stars on top of that, a lot of people filter you out before they reach your site.' : ''}`,
        'Reputation management']);
    } else if (r !== null && r < 4.0){
      items.push(['high',`Google rating is ${r.toFixed(1)} stars`,
        'Below four stars, a meaningful share of people filter you out before they ever reach your website. Responding to reviews and encouraging new ones moves this.',
        'Reputation management']);
    } else {
      items.push(['ok',`${n} Google reviews at ${r !== null ? r.toFixed(1) : '—'} stars`,
        'A solid base. Keeping it current and responding to every review protects it.',
        'Reputation management']);
    }
    if (places.websiteMatches === false){
      items.push(['high','Your Google listing points somewhere else',
        'The website on your Google Business Profile does not match this site, so traffic from Maps and search is going to the wrong place.',
        'Profile optimization']);
    }
  } else if (places && !places.found && !places.error){
    items.push(['high','No Google Business Profile found',
      'We could not find your business on Google Maps. For a local business this is the single biggest source of nearby customers, and without a listing you are invisible to people searching in your area.',
      'Profile optimization']);
  }

  /* social */
  if (!social.hasAny){
    items.push(['high','No social accounts linked from your site',
      'Nothing on the site points to Facebook, Instagram or anywhere else. Visitors who want to check you out before buying have nowhere to go, and you have no channel for repeat customers.',
      'Social posting + profile optimization']);
  } else if (social.missingCore.length){
    items.push(['warn',`Not on ${social.missingCore.join(' or ')}`,
      `You link to ${social.platforms.join(', ')}, but ${social.missingCore.join(' and ')} is where most local discovery happens now. Consistent posting on the right platforms is what keeps you in front of people between purchases.`,
      'Social posting + profile optimization']);
  } else {
    items.push(['ok',`Linked on ${social.platforms.join(', ')}`,
      'The accounts exist. What matters next is whether anything is posted to them regularly.',
      'Social posting']);
  }

  /* email capture */
  if (!ux.forms){
    items.push(['high','No way to capture visitor details',
      'There is no form on the page, so a visitor who is not ready to buy today leaves and you have no way to reach them again. Email is the cheapest channel you have, but it needs a list to work.',
      'Email marketing']);
  }

  /* speed */
  items.push(null); // placeholder replaced below if psi present

  /* content freshness */
  if (bl.daysSinceLastPost === null && !bl.feedFound){
    items.push(['warn','No blog or news section',
      'New content is how Google learns a site is still active, and how you stay relevant to customers between visits. Right now there is nothing being added.',
      'Website updates']);
  } else if (bl.daysSinceLastPost > 180){
    items.push(['warn',`Nothing published in ${bl.daysSinceLastPost} days`,
      'The blog exists but has stopped. A dormant blog is worse than none, because visitors see the last post date and assume the business slowed down.',
      'Website updates']);
  }

  if (fr.daysSinceAnyUpdate != null && fr.daysSinceAnyUpdate > 365){
    items.push(['warn',`The site has not changed in ${Math.floor(fr.daysSinceAnyUpdate/365)} year${fr.daysSinceAnyUpdate>730?'s':''}`,
      'Seasonal updates, current offers and fresh photos are what make a site feel like a business that is open. A static site reads as neglected.',
      'Website maintenance']);
  }

  /* photography */
  if (ux.imageCount <= 5){
    items.push(['warn',`Only ${ux.imageCount} image${ux.imageCount===1?'':'s'} on the page`,
      'Photography is what makes a small business look established. A handful of images, or stock ones, is the fastest thing a visitor notices and the easiest to fix.',
      'Professional photoshoot']);
  }

  const clean = items.filter(Boolean);
  if (!clean.length) return '';

  const rows = clean.map(([level,t,dsc,svc]) =>
    `<div class="mopp ${level === 'high' ? 'high' : level === 'ok' ? 'ok' : ''}">
      <span class="dotc"></span>
      <div class="txt"><div class="t">${esc(t)}</div><div class="d">${esc(dsc)}</div>
      <div class="svc">${esc(svc)}</div></div>
    </div>`).join('');

  /* reputation numbers strip */
  let repStrip = '';
  if (places && places.found){
    const n = places.reviewCount || 0, r = places.rating;
    const nb = n === 0 ? 'bad' : n < 25 ? 'mid' : 'good';
    const rb = r === null ? '' : r < 4 ? 'bad' : r < 4.5 ? 'mid' : 'good';
    repStrip = `<div class="rep">
      <div class="repbox ${nb}"><div class="n">${n}</div><div class="l">Google reviews</div></div>
      <div class="repbox ${rb}"><div class="n">${r !== null ? r.toFixed(1) : '—'}</div><div class="l">Star rating</div></div>
      <div class="repbox"><div class="n">${places.status === 'OPERATIONAL' ? 'Live' : '—'}</div><div class="l">Listing status</div></div>
    </div>
    ${places.mapsUrl ? `<div class="archive-links"><a href="${esc(places.mapsUrl)}" target="_blank" rel="noopener">View the Google listing</a></div>` : ''}`;
  }

  /* A row of struck-through names reads as a page error. Say it in words,
     and only show the ones that are actually linked. */
  const known = ['Facebook','Instagram','X','LinkedIn','YouTube','TikTok','Yelp'];
  const on = known.filter(k => social.platforms.includes(k));
  const off = known.filter(k => !social.platforms.includes(k));
  const chips = on.length
    ? `<div class="sociline"><span class="sl-l">Linked from the site</span>
         <div class="chips">${on.map(k => `<span class="chip">${esc(k)}</span>`).join('')}</div>
         ${off.length ? `<p class="sl-off">Not linked: ${esc(off.join(', '))}.</p>` : ''}</div>`
    : `<div class="sociline"><p class="sl-off"><b>No social profiles are linked from the site.</b>
         A visitor who wants to check you out has nowhere to go.</p></div>`;

  /* archive exhibit */
  const archive = (ar.queried && ar.oldSnapshotUrl) ? `
    <div class="mopp">
      <span class="dotc"></span>
      <div class="txt">
        <div class="t">Compare the site to ${esc(ar.oldSnapshotYear)}</div>
        <div class="d">The Internet Archive has ${ar.snapshots} snapshots going back to ${fmtDate(ar.firstSeen)}. Open the ${esc(ar.oldSnapshotYear)} version side by side with the site today.</div>
        <div class="archive-links">
          <a href="${esc(ar.oldSnapshotUrl)}" target="_blank" rel="noopener">See it in ${esc(ar.oldSnapshotYear)}</a>
          ${ar.snapshotUrl ? `<a href="${esc(ar.snapshotUrl)}" target="_blank" rel="noopener">Most recent archive</a>` : ''}
        </div>
        <div class="svc">Website redesign</div>
      </div>
    </div>` : '';

  return `<div class="mktg" data-sec="marketing">
    <header>
      <h3>${forGuide === false ? 'Your online presence' : 'Where marketing is leaking'}</h3>
      <p>${forGuide === false
        ? 'How the business shows up beyond the website itself, and where there may be room to build on it.'
        : 'Gaps outside the website itself, and what closes each one.'}</p>
    </header>
    <div class="items">
      ${repStrip}
      ${rows}
      ${archive}
      ${chips}
    </div>
  </div>`;
}

async function fetchPlaces(business){
  if (!business || (!business.name && !business.domain)) return null;
  try {
    const res = await fetch(PLACES_ENDPOINT, {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify(business)
    });
    return await res.json();
  } catch { return null; }
}


/* ── Which service fits ──
   Scores three services against the findings and writes a tailored pitch for the
   top one or two. Copy is original; service details are paraphrased from the
   public product pages. Nothing here is a quote or a commitment. */
function fitHtml(d, psi, places, author, forGuide){
  const seo = d.seo, ux = d.ux, fr = d.freshness, bl = d.blog;
  const social = d.social || { hasAny:false, missingCore:[], platforms:[] };
  const ar = d.archive || {};
  const perf = psi && psi.scores ? psi.scores.performance : null;
  const platform = (d.platform && d.platform.detected) || [];

  /* Platforms where a rebuild is worth recommending on its own.
     Remove an entry here to stop auto-recommending a rebuild off it.
     `note` is the reason shown on the card. */
  const REBUILD_PLATFORMS = [
    { match:/wix/i,                       name:'Wix',
      note:'The site is built on Wix, so it cannot be moved elsewhere later without being rebuilt, and its SEO and speed are limited by the platform' },
    { match:/squarespace/i,               name:'Squarespace',
      note:'The site is built on Squarespace, which limits how far it can be extended or optimized compared with WordPress' },
    { match:/weebly/i,                    name:'Weebly',
      note:'The site is built on Weebly, a platform no longer actively developed, which leaves it increasingly dated' },
    { match:/duda/i,                      name:'Duda',
      note:'The site is built on Duda, so features and optimization are bounded by what the platform allows' },
    { match:/websites \+ marketing|godaddy website builder/i, name:'Websites + Marketing',
      note:'The site was built in Websites + Marketing by the owner, so the layout, the written content and the SEO structure are only as strong as the time they had to spend on it themselves' }
  ];

  const primary   = (d.platform && d.platform.primary) || null;
  const confident = !!(d.platform && d.platform.confident);
  const isWordPress = /wordpress/i.test(primary || '');
  // Only act on a platform-specific fingerprint, never a shared CDN guess.
  const builder = (confident && !isWordPress && primary)
    ? REBUILD_PLATFORMS.find(b => b.match.test(primary))
    : null;
  const onOtherBuilder = !!builder;

  const S = { design:{score:0, because:[]}, seo:{score:0, because:[]}, marketing:{score:0, because:[]} };
  const add = (k, pts, line) => { S[k].score += pts; if (line) S[k].because.push(line); };

  /* ── website redesign ── */
  // A confidently-detected non-WordPress builder is enough on its own to clear
  // the threshold, since a rebuild is the thing that changes it.
  if (builder) add('design', 6, builder.note);

  if (!ux.mobileReady) add('design', 5, 'The page has no mobile viewport setting, so it will not scale properly on phones');
  if (perf !== null && perf < 50) add('design', 4, `Google scores mobile performance at ${perf} out of 100`);
  else if (perf !== null && perf < 75) add('design', 2, `Mobile performance scores ${perf} out of 100`);
  if (!ux.forms && !ux.hasTelLink) add('design', 4, 'There is no form and no tappable phone number, so visitors have no easy way to make contact');
  else if (!ux.forms) add('design', 2, 'There is no contact form on the page');
  if (fr.daysSinceAnyUpdate != null && fr.daysSinceAnyUpdate > 730)
    add('design', 3, `Nothing on the site has changed in about ${Math.floor(fr.daysSinceAnyUpdate/365)} years`);
  if (ar.queried && ar.oldSnapshotYear)
    add('design', 2, `The Internet Archive shows the site looking much the same back in ${ar.oldSnapshotYear}`);
  if (seo.wordCount < 300) add('design', 2, `The homepage carries only about ${seo.wordCount} words of content`);
  if (ux.imageCount <= 5) add('design', 1, `Only ${ux.imageCount} image${ux.imageCount===1?'':'s'} on the page`);
  if (!ux.https) add('design', 4, 'The site is not served securely, so browsers warn visitors away');

  /* ── SEO services ── */
  if (!fr.sitemapFound) add('seo', 4, 'There is no XML sitemap, so search engines have to guess which pages exist');
  if (!seo.title || !seo.description) add('seo', 4, 'The page is missing its title or meta description, the two things Google shows in results');
  else if (seo.descriptionLength < 70 || seo.titleLength < 25) add('seo', 2, 'Title and description are too short to work hard in search results');
  if (seo.schemaBlocks === 0) add('seo', 3, 'No structured data, which is what produces rich results like ratings and business details');
  if (seo.h1Count !== 1) add('seo', 2, seo.h1Count === 0 ? 'The page has no main heading' : `The page has ${seo.h1Count} competing main headings`);
  if (bl.daysSinceLastPost === null && !bl.feedFound) add('seo', 4, 'There is no blog, so no new pages are being added for search engines to index');
  else if (bl.daysSinceLastPost > 180) add('seo', 3, `The blog stopped ${bl.daysSinceLastPost} days ago`);
  if (fr.pageCount && fr.staleOverYear / fr.pageCount > 0.7)
    add('seo', 2, `${fr.staleOverYear} of ${fr.pageCount} pages have not been touched in over a year`);
  if (seo.imagesMissingAlt > 0 && seo.imageCount > 0 && seo.imagesMissingAlt / seo.imageCount > 0.5)
    add('seo', 1, `${seo.imagesMissingAlt} of ${seo.imageCount} images have no alt text`);

  /* ── digital marketing ── */
  if (places && places.found === false) add('marketing', 5, 'No Google Business Profile could be found for this business');
  if (places && places.found){
    const n = places.reviewCount || 0, r = places.rating;
    if (n === 0) add('marketing', 5, 'The Google listing exists but has no reviews on it');
    else if (n < 25) add('marketing', 4, `Only ${n} Google review${n===1?'':'s'} so far`);
    if (r !== null && r < 4) add('marketing', 3, `The Google rating sits at ${r.toFixed(1)} stars`);
    if (places.websiteMatches === false) add('marketing', 3, 'The website listed on the Google profile points somewhere other than this site');
  }
  if (!social.hasAny) add('marketing', 5, 'The site links to no social accounts at all');
  else if (social.missingCore.length) add('marketing', 2, `No link to ${social.missingCore.join(' or ')}`);
  if (!ux.forms) add('marketing', 3, 'There is no signup or contact form, so there is no way to build an email list');
  if (ux.imageCount <= 5) add('marketing', 1, 'Very few photographs on the page');
  if (perf !== null && perf < 50) add('marketing', 1, 'Slow mobile performance, which also wastes paid traffic');

  const COPY = {
    design: {
      title: 'Website Design Services',
      lead: 'This site is working against the business rather than for it. A rebuild addresses the structural problems, not just the surface.',
      incl: 'Designers and copywriters build the site on WordPress, typically over about six to eight weeks. Plans cover a consultation, written content, on-page SEO structure, and a responsive layout for phones and tablets. Existing content can be migrated, and old URLs are redirected so current search rankings are carried across. Higher tiers add booking, client forms and an online store.',
      url: 'https://www.godaddy.com/websites/web-design',
      migrate: 'A redesign would also move the site onto WordPress, which is easier to extend, optimize and hand to any developer later. Existing text, images and posts can be carried over, and old page addresses are redirected so current search rankings follow across.'
    },
    seo: {
      title: 'SEO Services',
      lead: 'The site is technically invisible in places where it should be easy to find. These are fixable, and most of the work is ongoing rather than one-off.',
      incl: 'An SEO team reviews the site, researches keywords for the business and its area, then works on both on-page items (titles, descriptions, image alt text) and off-page ones (directory listings, links, published content). Progress is tracked in a dashboard with regular check-ins. On-page changes are sent for approval before they go live.',
      url: 'https://www.godaddy.com/online-marketing/seo-services',
      caveat: 'Search results depend on competition and the market, so no ranking outcome can be guaranteed. GoDaddy publishes its own figures on typical results.'
    },
    marketing: {
      title: 'Digital Marketing Services',
      lead: 'The website is only part of the problem here. The bigger gaps are outside it, in reputation and in the channels that bring people back.',
      incl: 'A managed service covering social posting and paid campaigns on Meta, Instagram and Google, reputation management responding to reviews on Google, Facebook and Yelp, social profile cleanup, and email marketing. The Premium plan also includes a professional photoshoot, a brand guide, quarterly SEO scans and ongoing site maintenance.',
      url: 'https://www.godaddy.com/online-marketing/digital-marketing-services'
    }
  };

  const ranked = Object.entries(S)
    .map(([k,v]) => ({ key:k, ...v }))
    .filter(x => x.score >= 5)
    .sort((a,b) => b.score - a.score)
    .slice(0, 2);

  // Even when nothing scores high enough, WDS still gets its mention.
  if (!ranked.length) return `<div class="fit" data-sec="fit">
    <header>
      <h3>Where we would start</h3>
      <p>Nothing urgent turned up in this scan.</p>
    </header>
    <div class="wdsline"><b>This site is in good shape.</b> If the business ever wants a
    refresh without doing the work themselves, Website Design Services has GoDaddy's
    designers and copywriters build it on WordPress, with consultation, written content
    and on-page SEO included, and existing content carried across.
    <a href="https://www.godaddy.com/websites/web-design" target="_blank" rel="noopener">See how it works</a></div>
    <div class="fitnote">This report comes from an automated scan and is a starting point for a conversation, not a quote, a commitment or a guarantee of results. GoDaddy services are provided by GoDaddy under their own terms; this report is independent and is not a GoDaddy product or offer.</div>
  </div>`;

  // WDS gets a mention on every report, even when the scan points elsewhere.
  const designAlreadyShown = ranked.some(x => x.key === 'design');
  const wdsAlways = designAlreadyShown ? '' : `<div class="wdsline">
    <b>Worth knowing about either way:</b> with Website Design Services, GoDaddy's
    designers and copywriters build the site for you on WordPress rather than you
    building it yourself. Consultation, written content and on-page SEO are part of
    the build, and an existing site can be redesigned with its content carried over.
    <a href="https://www.godaddy.com/websites/web-design" target="_blank" rel="noopener">See how it works</a>
  </div>`;

  const cards = ranked.map((x, i) => {
    const c = COPY[x.key];
    const reasons = x.because.slice(0, 4);
    return `<div class="fitcard">
      <span class="rank">${i === 0 ? 'Strongest fit' : 'Also worth discussing'}</span>
      <h4>${esc(c.title)}</h4>
      <div class="why">${esc(c.lead)}</div>
      <ul class="because">${reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul>
      <div class="incl"><b>What the service covers</b>${esc(c.incl)}${
        x.key === 'design' && onOtherBuilder ? ' ' + esc(c.migrate) : ''}</div>
      ${x.key === 'design' && builder ? `<p class="src">Detected platform: ${esc(builder.name)}.</p>` : ''}
      ${c.caveat ? `<p class="src">${esc(c.caveat)}</p>` : ''}
      ${forGuide === false ? `<div class="cta">
        ${bookCta(author)}
        <span>Ask your ${esc(roleWord(author))} for current pricing.</span>
      </div>` : ''}
    </div>`;
  }).join('');

  return `<div class="fit" data-sec="fit">
    <header>
      <h3>${forGuide === false ? 'Recommended solutions' : 'Where we would start'}</h3>
      <p>${forGuide === false
        ? 'Suggested by the review, matched to what it found. Nothing here is ordered or agreed.'
        : 'Based on what this scan found, matched to services that address it.'}</p>
    </header>
    ${cards}
    ${wdsAlways}
    <div class="fitnote">These suggestions come from an automated scan and are a starting point for a conversation, not a quote, a commitment or a guarantee of results. GoDaddy services are provided by GoDaddy under their own terms; this report is independent and is not a GoDaddy product or offer.</div>
  </div>`;
}

/* The call-to-action. Uses the scheduling link from sign-in when there is
   one, and falls back to email, then to plain words, so a customer-facing
   report never shows a button that goes nowhere. */
function bookCta(author, label){
  const a = author || {};
  const text = label || 'Book a call';
  const url = (a.booking || '').trim();
  if (/^https?:\/\//i.test(url))
    return `<a class="cta-book" href="${esc(url)}" target="_blank" rel="noopener">${esc(text)}</a>`;
  if ((a.email || '').trim())
    return `<a class="cta-book" href="mailto:${esc(a.email.trim())}?subject=${
      encodeURIComponent('Time to talk through my website report')}">${esc(text)}</a>`;
  return `<span class="cta-book off">${esc(text)}</span>`;
}

/* The masthead is sticky at top:0 too, so the bar has to pin below it
   rather than behind it. Its height changes when it wraps, so measure. */
function syncMastHeight(){
  const m = document.querySelector('.mast') || document.querySelector('.appbar');
  const h = m ? Math.round(m.getBoundingClientRect().height) : 0;
  document.documentElement.style.setProperty('--mast-h', h + 'px');
  // the workspace nav pins under the toolbar row, not the whole bar
  const row = document.querySelector('.ab-row');
  if (row) document.documentElement.style.setProperty('--ab-h',
    Math.round(row.getBoundingClientRect().height) + 'px');
}
if (typeof window !== 'undefined'){
  window.addEventListener('resize', syncMastHeight);
  window.addEventListener('load', syncMastHeight);
}

/* The one thing the guide reaches for mid-call, so it lives in the bar
   rather than at the foot of a long report. */
function shareLinkBarHtml(url){
  return url
    ? `<span class="tn-lnk" title="${esc(url)}">${esc(url.replace(/^https?:\/\//,''))}</span>
       <button type="button" class="tn-copy" id="tnCopy">Copy link</button>
       <a class="tn-open" href="${esc(url)}" target="_blank" rel="noopener">Open</a>`
    : `<button type="button" class="tn-save" id="tnSave">Save &amp; create link</button>`;
}

/* The customer page gets a proper header menu rather than a strip of
   numbers: three plain groups, each a dropdown of the sections inside it.
   Collapses to one "Jump to" menu on a phone. */
const NAV_GROUPS = [
  { key:'work',    label:'Pitch and send', secs:['pitch','mailer'], guideOnly:true },
  { key:'results', label:'Your results',   secs:['score','fixfirst','marketing'] },
  { key:'suggest', label:'What we suggest',secs:['fit','healthcare','quote','nextstep'] },
  { key:'tech',    label:'Technical detail',secs:['techhead','detail','seo','setup','speed'] }
];

/* The customer gets a flat anchor bar, not grouped menus: five destinations,
   each omitted when the section is not in this report. */
const CR_NAV = [
  { sec:'health',  label:'Overview' },
  { sec:'opps',    label:'Opportunities' },
  { sec:'fit',     label:'Recommendations' },
  { sec:'quote',   label:'Proposal' },
  { sec:'techhead',label:'Technical details' }
];

function buildCustomerNav(reportEl){
  if (!reportEl) return;
  document.querySelectorAll('.crnav').forEach(n => n.remove());
  const items = CR_NAV.filter(i => reportEl.querySelector(`[data-sec="${i.sec}"]`));
  if (items.length < 2) return;
  items.forEach(i => {
    const el = reportEl.querySelector(`[data-sec="${i.sec}"]`);
    if (el && !el.id) el.id = 'cr-' + i.sec;
  });
  const nav = document.createElement('nav');
  nav.className = 'crnav';
  nav.setAttribute('aria-label', 'Report sections');
  /* Customers read this on a phone, often in the evening, so the
     appearance control belongs here too. It does not affect the PDF. */
  nav.innerHTML = `<div class="crnav-in">${items.map(i =>
    `<a href="#${esc(reportEl.querySelector(`[data-sec="${i.sec}"]`).id)}"
        data-target="${esc(i.sec)}">${esc(i.label)}</a>`).join('')}</div>
    <div class="themesel crnav-theme noprint" role="group" aria-label="Appearance">
      <button type="button" data-theme-set="system" title="Follow your device setting">
        <span class="ts-i"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 1.8A6.2 6.2 0 0 1 8 14.2Z" fill="currentColor"/></svg></span><span class="ts-t">Auto</span></button>
      <button type="button" data-theme-set="light" title="Always light">
        <span class="ts-i"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="3.4" fill="currentColor"/><g stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 .9v1.8M8 13.3v1.8M.9 8h1.8M13.3 8h1.8M3 3l1.3 1.3M11.7 11.7L13 13M13 3l-1.3 1.3M4.3 11.7L3 13"/></g></svg></span><span class="ts-t">Light</span></button>
      <button type="button" data-theme-set="dark" title="Always dark">
        <span class="ts-i"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false"><path d="M13.3 10.1A5.6 5.6 0 0 1 6 2.7a5.9 5.9 0 1 0 7.3 7.4Z" fill="currentColor"/></svg></span><span class="ts-t">Dark</span></button>
    </div>`;
  reportEl.parentNode.insertBefore(nav, reportEl);

  nav.querySelectorAll('a').forEach(a => a.addEventListener('click', e => {
    e.preventDefault();
    const t = document.getElementById(a.getAttribute('href').slice(1));
    if (t) scrollToEl(t);
  }));

  if ('IntersectionObserver' in window){
    const seen = new Set();
    const io = new IntersectionObserver(entries => {
      entries.forEach(en => en.isIntersecting ? seen.add(en.target.dataset.sec)
                                              : seen.delete(en.target.dataset.sec));
      let active = null;
      items.forEach(i => { if (seen.has(i.sec) && !active) active = i.sec; });
      nav.querySelectorAll('a').forEach(a =>
        a.classList.toggle('here', a.dataset.target === active));
    }, { rootMargin: '-80px 0px -60% 0px' });
    items.forEach(i => io.observe(reportEl.querySelector(`[data-sec="${i.sec}"]`)));
  }
}
const NAV_NAMES = {
  pitch:'What to pitch', mailer:'Follow-up email',
  score:'Your score', fixfirst:'Fix these first', marketing:'Where marketing is leaking',
  fit:'What we would do', healthcare:'Email and compliance', quote:'What it costs',
  nextstep:'What happens next', techhead:'Overview', detail:'Everything we found',
  seo:'How Google sees the site', setup:'How the site is built', speed:'Speed and experience'
};

function buildTopNav(reportEl, mode, shareUrl){
  if (!reportEl) return;
  document.querySelectorAll('.topnav').forEach(n => n.remove());

  const present = new Map();
  reportEl.querySelectorAll('[data-sec]').forEach(el => {
    const k = el.dataset.sec;
    if (!present.has(k) && !el.classList.contains('excluded')) present.set(k, el);
  });

  const guide = mode === 'guide';
  const groups = NAV_GROUPS
    .filter(g => guide || !g.guideOnly)
    .map(g => ({ ...g, items: g.secs.filter(k => present.has(k)) }))
    .filter(g => g.items.length);
  if (groups.length < 2 && !guide) return;

  // stable anchors, without clobbering ids the page already relies on
  present.forEach((el, k) => { if (!el.id) el.id = 'sec-' + k; });

  const nav = document.createElement('nav');
  nav.className = 'topnav';
  nav.setAttribute('aria-label', 'Report sections');
  nav.innerHTML = `<div class="tn-in">
    <span class="tn-lede">Jump to</span>
    ${groups.map(g => `
      <div class="tn-g" data-g="${esc(g.key)}">
        <button type="button" class="tn-b" aria-expanded="false">${esc(g.label)}
          <span class="tn-car" aria-hidden="true"></span></button>
        <ul class="tn-m">${g.items.map(k =>
          `<li><a href="#${esc(present.get(k).id)}" data-target="${esc(k)}">${
            esc(NAV_NAMES[k] || k)}</a></li>`).join('')}</ul>
      </div>`).join('')}
    ${guide ? `<div class="tn-act" id="tnAct">${shareLinkBarHtml(shareUrl)}</div>` : ''}
  </div>`;
  reportEl.parentNode.insertBefore(nav, reportEl);
  syncMastHeight();

  const closeAll = () => nav.querySelectorAll('.tn-g.open').forEach(g => {
    g.classList.remove('open');
    g.querySelector('.tn-b').setAttribute('aria-expanded', 'false');
  });

  nav.querySelectorAll('.tn-b').forEach(btn => btn.addEventListener('click', e => {
    e.stopPropagation();
    const g = btn.closest('.tn-g');
    const wasOpen = g.classList.contains('open');
    closeAll();
    if (!wasOpen){ g.classList.add('open'); btn.setAttribute('aria-expanded', 'true'); }
  }));

  nav.querySelectorAll('.tn-m a').forEach(a => a.addEventListener('click', e => {
    e.preventDefault();
    closeAll();
    const t = document.getElementById(a.getAttribute('href').slice(1));
    if (t) scrollToEl(t);
  }));

  const act = nav.querySelector('#tnAct');
  if (act) wireShareBar(act);

  document.addEventListener('click', closeAll);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAll(); });

  /* highlight whichever group the reader is inside */
  const owner = new Map();
  groups.forEach(g => g.items.forEach(k => owner.set(present.get(k), g.key)));
  if ('IntersectionObserver' in window){
    const seen = new Set();
    const io = new IntersectionObserver(entries => {
      entries.forEach(en => en.isIntersecting ? seen.add(en.target) : seen.delete(en.target));
      let active = null;
      owner.forEach((key, el) => { if (seen.has(el) && !active) active = key; });
      nav.querySelectorAll('.tn-g').forEach(g =>
        g.classList.toggle('here', g.dataset.g === active));
    }, { rootMargin: '-72px 0px -55% 0px' });
    owner.forEach((_, el) => io.observe(el));
  }
}

/* Everything below this line is for whoever looks after the website.
   Saying so stops a non-technical reader feeling they have to understand it. */
function techHeadHtml(){
  return `<div class="techhead" data-sec="techhead">
    <h3>The technical detail</h3>
    <p>You do not need to read this part. It is here so whoever looks after your
       website can see exactly what was checked and what was found.</p>
  </div>`;
}


/* What to say, and what to ask. Presentation only: these never affect which
   products the scan suggests, and an opportunity with no evidence gets no
   card at all. */
const TALK = {
  'wds-wp': { say:'A rebuild on WordPress fixes the structure rather than papering over it, and everything you have now carries across.',
              ask:'When you look at the site today, what bothers you most about it?' },
  'wds-airo':{ say:'A professional build gets you something you are proud to send people to, without you having to maintain it.',
              ask:'Who built the site originally, and who keeps it up to date now?' },
  wsm:      { say:'If you would rather drive it yourself, the builder gets a tidy site live quickly.',
              ask:'Would you rather run the site yourself or have someone handle it?' },
  care:     { say:'Someone looks after the updates and the small changes so the site does not drift.',
              ask:'When something on the site needs changing, who does it at the moment?' },
  dms:      { say:'The website is only part of it. Most of the gap is in how people find you and what they see when they check you out.',
              ask:'How are people finding you at the moment?' },
  seo:      { say:'There are specific things search engines cannot read on the site today, and those are fixable.',
              ask:'When someone searches for what you do in your area, where do you come up?' },
  m365:     { say:'Email on your own domain, with the Office apps and a mailbox per person.',
              ask:'What are you using for email at the moment?' },
  ssl:      { say:'The certificate is what stops browsers showing a warning before anyone sees the site.',
              ask:'Has anyone mentioned seeing a security warning on your site?' },
  security: { say:'Daily scanning and a firewall, plus someone to clean it up if anything does get in.',
              ask:'If the site went down or got defaced tomorrow, who would you call?' },
  backup:   { say:'A daily copy you can roll back to, which matters most the week something breaks.',
              ask:'Do you know where a backup of the site lives right now?' },
  domainprot:{ say:'Keeps the registration private and stops the domain being moved without your say-so.',
              ask:'Who else has access to the domain account?' },
  brandtlds:{ say:'Registering the close variants keeps someone else from picking them up and sending your customers elsewhere.',
              ask:'Has anyone ever told you they went to the wrong website looking for you?' },
  domainrenew:{ say:'Worth getting the renewal on a longer term so it cannot lapse by accident.',
              ask:'Is the domain on auto-renew, and is the card on it current?' },
  mwp:      { say:'WordPress hosting with the updates, backups and caching handled for you.',
              ask:'Where is the site hosted at the moment?' },
  hosting:  { say:'Hosting with the usual bits included, and room for more than one site.',
              ask:'How is the hosting working out for you?' },
  wpsupport:{ say:'Someone on the end of the phone when WordPress does something unexpected.',
              ask:'When something breaks on the site, how do you usually get it sorted?' },
  store:    { say:'Selling online, with stock and payments in one place rather than bolted together.',
              ask:'Are you selling anything online today, or is it all over the phone?' },
  payments: { say:'Invoices that go out by email or a link, with card and bank payments built in.',
              ask:'How are you invoicing and getting paid at the moment?' },
  paylinks: { say:'A link or a QR code that takes payment, without needing a store at all.',
              ask:'How do people pay you today?' },
  pos:      { say:'The counter and the website share one catalogue, so stock stays straight.',
              ask:'What are you using at the counter at the moment?' },
  logo:     { say:'A proper logo and the files to use it everywhere, so everything matches.',
              ask:'Do you have the original logo files, or just the version on the site?' },
  phone:    { say:'A business number on the same handset, so personal and work calls stay apart.',
              ask:'Are business calls coming through to your personal mobile?' },
  vps:      { say:'A private server when a shared one stops keeping up.',
              ask:'Has the site been feeling slow or going down at busy times?' },
  nodejs:   { say:'Deploys the app straight from the repo, with the build handled for you.',
              ask:'Who is looking after the application side at the moment?' }
};

/* ── Overview: understand the customer in ten seconds ─────────────────
   Reads only what the scan already produced. Nothing here re-derives a
   score or invents a finding. */

function statTile(label, value, note, tone){
  return `<div class="stat ${tone || ''}">
    <div class="stat-v">${esc(String(value))}</div>
    <div class="stat-l">${esc(label)}</div>
    ${note ? `<div class="stat-n">${esc(note)}</div>` : ''}
  </div>`;
}

function glanceHtml(d, psi, places, suggested){
  const s = d.score || {};
  const tiles = [];
  if (typeof s.total === 'number')
    tiles.push(statTile('WebAuditNow health score', `${s.total}/100`,
      `Grade ${s.grade}. Our own scoring, not Google.`,
      s.total >= 80 ? 'good' : s.total >= 60 ? 'mid' : 'bad'));

  const sc = (psi && psi.scores) || {};
  if (sc.performance !== null && sc.performance !== undefined)
    tiles.push(statTile('Google Lighthouse, mobile speed', sc.performance,
      'Measured by Google', sc.performance >= 80 ? 'good' : sc.performance >= 50 ? 'mid' : 'bad'));
  if (sc.seo !== null && sc.seo !== undefined)
    tiles.push(statTile('Google Lighthouse, SEO', sc.seo,
      'Technical only, not rankings', sc.seo >= 80 ? 'good' : sc.seo >= 50 ? 'mid' : 'bad'));

  if (places && places.found){
    if (places.rating) tiles.push(statTile('Google rating', places.rating,
      places.reviews ? `${places.reviews} reviews` : 'Review count unavailable',
      places.rating >= 4.5 ? 'good' : places.rating >= 3.5 ? 'mid' : 'bad'));
    else tiles.push(statTile('Google listing', 'Found', 'No rating published'));
  } else if (places) {
    tiles.push(statTile('Google listing', 'Not found', 'Could not be matched automatically'));
  }

  const findings = (s.findings || []).length;
  if (findings) tiles.push(statTile('Findings', findings, 'Across all four areas'));
  const opps = Object.keys(suggested || {}).length;
  tiles.push(statTile('Suggested opportunities', opps,
    opps ? 'Review before quoting' : 'Nothing matched automatically'));

  return `<section class="ovsec" data-sec="glance">
    <h3>Customer at a glance</h3>
    <div class="stats">${tiles.join('')}</div>
  </section>`;
}

/* The three to lead with. Nothing is invented: a card only exists where the
   scan produced a reason, and the reason shown is the scan's own words. */
function startHereHtml(d, psi, places, suggested, picked){
  const ids = Object.keys(suggested || {});
  if (!ids.length) return `<section class="ovsec" data-sec="start">
    <h3>Start here</h3>
    <p class="ovnote">Nothing matched automatically on this scan. The full catalogue is
       in Sales opportunities, and the audit is worth a read before you pitch.</p>
  </section>`;

  const cards = ids.slice(0, 3).map(id => {
    const p = PRODUCTS.find(x => x.id === id);
    if (!p) return '';
    const t = TALK[id] || {};
    const on = picked && picked.has && picked.has(id);
    return `<article class="opp" data-id="${esc(id)}">
      <header>
        <div>
          <h4>${esc(p.name)}</h4>
          <span class="opp-cat">${esc(p.cat)}</span>
        </div>
        <button type="button" class="opp-add${on ? ' on' : ''}" data-add="${esc(id)}">
          ${on ? 'On the quote' : 'Add to quote'}</button>
      </header>
      <div class="opp-ev"><span class="opp-k">What the scan found</span>
        <p>${esc(suggested[id])}</p></div>
      ${t.say ? `<div class="opp-say"><span class="opp-k">Talking point</span>
        <p>${esc(t.say)}</p></div>` : ''}
      ${t.ask ? `<div class="opp-ask"><span class="opp-k">Ask them</span>
        <p>${esc(t.ask)}</p></div>` : ''}
      <footer>
        <button type="button" class="opp-ev-link" data-ev="${esc(id)}">View evidence</button>
        <a href="${esc(p.url)}" target="_blank" rel="noopener">What it includes</a>
      </footer>
    </article>`;
  }).join('');

  return `<section class="ovsec" data-sec="start">
    <h3>Start here</h3>
    <p class="ovnote">The ${Math.min(3, ids.length)} the scan ranked highest. Suggested, not selected:
       nothing reaches the customer until you add it to the quote.</p>
    <div class="opps">${cards}</div>
  </section>`;
}

/* What they already have. A guide needs this before recommending anything. */
function techProfileHtml(d){
  const inf = d.infra || {}, tls = d.tls || {}, st = d.stack || {}, dom = d.domain || {},
        br = d.brand || {}, pl = d.platform || {};

  /* The audit reports detected technology as stack.categories, an object
     keyed by category name. This used to read st.analytics, st.security,
     st.chat and so on, none of which the audit has ever returned, so every
     one of those rows said "Not detected" however much had been found and
     the detected technologies were never shown at all. */
  const cats = (st.categories && typeof st.categories === 'object') ? st.categories : {};
  const catList = k => Array.isArray(cats[k]) ? cats[k] : [];
  const techTotal = Object.values(cats).reduce((n, v) => n + (Array.isArray(v) ? v.length : 0), 0);

  const rows = [];
  const add = (k, v) => rows.push({ k, v: v || null });

  add('Website platform',
    catList('Platform').join(', ') ||
    (pl.detected && pl.detected.join(', ')) || pl.primary);
  add('Page builder', catList('Page builder').join(', '));
  add('Hosting', inf.hostingProvider || inf.networkOwner || inf.host);
  add('Domain registrar', dom.registrar || inf.registrar);
  add('DNS', inf.dnsProvider || (inf.nameservers || []).slice(0, 1).join(''));
  add('Email', inf.emailProvider || (inf.hasEmail ? 'Mail server present, provider unknown' : null));
  add('SSL certificate', tls.checked
    ? (tls.valid
        ? `Valid${tls.daysRemaining != null ? `, ${tls.daysRemaining} days left` : ''}${
            tls.issuerOrg ? ` (${tls.issuerOrg})` : ''}`
        : `Problem: ${tls.problem || 'not valid'}`)
    : null);
  add('CDN or proxy', inf.cdn);
  add('Domain registered', dom.created ? `${fmtDate(dom.created)}${
    dom.ageYears != null ? ` (${dom.ageYears} years old)` : ''}` : null);
  add('Domain expires', dom.expires ? `${fmtDate(dom.expires)}${
    dom.daysToExpiry != null ? ` (${dom.daysToExpiry} days)` : ''}` : null);
  if (br.checked) add('Matching extensions',
    `${br.owned.length} owned, ${br.taken.length} taken by someone else, ${br.available.length} available`);

  /* Every detected technology, grouped as the audit grouped it. Ordered so
     the categories a guide sells against come first. */
  const ORDER = ['Payments & store','Booking','Analytics','Advertising','Tag management',
    'Email marketing','CRM','Chat & support','Reviews','Security','Accessibility',
    'Maps & local','Framework'];
  const seen = new Set(['Platform','Page builder']);
  const groups = [];
  ORDER.forEach(k => { if (catList(k).length){ groups.push([k, catList(k)]); seen.add(k); } });
  Object.keys(cats).forEach(k => {
    if (!seen.has(k) && catList(k).length) groups.push([k, catList(k)]);
  });

  return `<section class="ovsec" data-sec="tech">
    <h3>What they already have</h3>
    <p class="ovnote">Detected automatically from the page and the domain\u2019s public
       records. Blank means not detected, which is not the same as not present,
       so ask before you assume.</p>
    <div class="techgrid">${rows.map(r => `
      <div class="techrow${r.v ? '' : ' none'}">
        <span class="tk">${esc(r.k)}</span>
        <span class="tv">${r.v ? esc(String(r.v)) : 'Not detected'}</span>
      </div>`).join('')}</div>

    ${groups.length ? `<div class="techstack">
      <h4>Tools on the site
        <span class="tscount">${techTotal} detected</span></h4>
      <div class="tsgroups">${groups.map(([cat, items]) => `
        <div class="tsgroup">
          <span class="tsc">${esc(cat)}</span>
          <ul>${items.map(t => `<li>${esc(t)}</li>`).join('')}</ul>
        </div>`).join('')}</div>
    </div>` : `<div class="techstack">
      <h4>Tools on the site</h4>
      <p class="ovnote">No third-party tools were identified on the page. On a simple
         brochure site that is normal, and it is also what a site with nothing
         measuring it looks like.</p>
    </div>`}
  </section>`;
}

/* Balance. A guide selling against a wall of red loses the room, and most
   sites do several things right. Only verified strengths appear here. */
function winsHtml(d, psi, places){
  const w = [];
  const s = d.score || {}, seo = d.seo || {}, ux = d.ux || {}, tls = d.tls || {},
        bl = d.blog || {}, st = d.stack || {};

  (s.breakdown || []).forEach(b => {
    if (b.score / b.max >= 0.85) w.push([`${b.area} is strong`, `${b.score} out of ${b.max}`]);
  });
  if (tls.checked && tls.valid)
    w.push(['Secure connection', `Valid certificate${tls.daysRemaining != null
      ? `, ${tls.daysRemaining} days remaining` : ''}`]);
  if (ux.mobileReady) w.push(['Works on phones', 'Mobile viewport is set correctly']);
  if (seo.title && seo.description) w.push(['Page metadata is complete', 'Title and description are both set']);
  if (seo.schemaBlocks > 0) w.push(['Structured data present', `${seo.schemaBlocks} block${
    seo.schemaBlocks > 1 ? 's' : ''} search engines can read`]);
  if (places && places.found){
    if (places.rating >= 4.5) w.push(['Strong Google rating', `${places.rating} from ${
      places.reviews || 'a number of'} reviews`]);
    else if (places.rating) w.push(['Google listing is live', `Rated ${places.rating}`]);
    else w.push(['Google listing is live', 'Found on Google Business Profile']);
  }
  const sc = (psi && psi.scores) || {};
  if (sc.accessibility >= 85) w.push(['Good accessibility', `Lighthouse scores ${sc.accessibility}`]);
  if (sc.performance >= 80) w.push(['Fast on mobile', `Lighthouse scores ${sc.performance}`]);
  if (bl.postsLast90 > 0) w.push(['Blog is active', `${bl.postsLast90} post${
    bl.postsLast90 > 1 ? 's' : ''} in the last 90 days`]);
  if (ux.hasTelLink || ux.forms > 0) w.push(['Easy to make contact',
    ux.forms > 0 ? 'A contact form is on the page' : 'The phone number is tappable']);
  if (st.hasStore) w.push(['Already selling online', 'A store is live on the site']);

  if (!w.length) return '';
  return `<section class="ovsec crsec" data-sec="wins">
    <h2>What is working well</h2>
    <div class="wins">${w.slice(0, 8).map(([t, n]) => `
      <div class="win"><span class="win-t">${esc(t)}</span>
        <span class="win-n">${esc(n)}</span></div>`).join('')}</div>
  </section>`;
}

/* The four areas, with a route into the full audit rather than a copy of it. */
function catSummaryHtml(d){
  const s = d.score || {};
  if (!(s.breakdown || []).length) return '';
  const counts = {};
  (s.findings || []).forEach(f => { counts[f.area] = (counts[f.area] || 0) + 1; });
  const AREA_KEY = { 'Search visibility':'SEO', 'Visitor experience':'UX',
                     'Site freshness':'Freshness', 'Blog activity':'Blog' };
  return `<section class="ovsec" data-sec="cats">
    <h3>The four areas</h3>
    <div class="cats">${s.breakdown.map(b => {
      const n = counts[AREA_KEY[b.area]] || 0;
      const pct = Math.round((b.score / b.max) * 100);
      const tone = pct >= 80 ? 'good' : pct >= 50 ? 'mid' : 'bad';
      return `<button type="button" class="cat ${tone}" data-goaudit="1">
        <span class="cat-a">${esc(b.area)}</span>
        <span class="cat-s">${b.score}<i>/${b.max}</i></span>
        <span class="cat-b"><i style="width:${pct}%"></i></span>
        <span class="cat-n">${n ? `${n} finding${n > 1 ? 's' : ''}` : 'Nothing flagged'}</span>
      </button>`;
    }).join('')}</div>
  </section>`;
}

/* The opportunities workspace. The grouping is presentation only: every
   product still appears exactly where its own trigger put it, and the full
   catalogue stays reachable whether or not anything matched. */
const OPP_GROUPS = [
  { key:'confirmed', label:'Confirmed issues',
    note:'The scan saw this directly on the site.' },
  { key:'growth', label:'Growth opportunities',
    note:'Nothing is broken; there is room to do more.' },
  { key:'discovery', label:'Worth asking about',
    note:'The scan cannot confirm this on its own. Ask before you pitch it.' },
  { key:'optional', label:'Optional extras',
    note:'Reasonable to mention if the conversation goes that way.' }
];

/* Which bucket a suggestion is shown in. Detection that cannot prove its
   case goes to discovery rather than being stated as fact. */
const DISCOVERY_IDS = ['m365','brandtlds','security','backup','domainprot','phone',
                       'payments','paylinks','pos','vps','nodejs','logo'];
const GROWTH_IDS    = ['dms','seo','store','care','wpsupport','hosting','mwp'];

function oppGroupOf(id, d){
  if (DISCOVERY_IDS.includes(id)) return 'discovery';
  if (GROWTH_IDS.includes(id))    return 'growth';
  if (/^wds-|^wsm$|^ssl$|^domainrenew$/.test(id)) return 'confirmed';
  return 'optional';
}

function oppCardHtml(p, why, picked, state, forGroup){
  const t = TALK[p.id] || {};
  const on = picked && picked.has && picked.has(p.id);
  const st = state && state[p.id];
  return `<article class="opp${st === 'dropped' ? ' dropped' : ''}${
      st === 'discussed' ? ' discussed' : ''}" data-id="${esc(p.id)}"
      data-search="${esc((p.name + ' ' + p.cat + ' ' + (why || '')).toLowerCase())}">
    <header>
      <div>
        <h4>${esc(p.name)}</h4>
        <span class="opp-cat">${esc(p.cat)}</span>
        ${st === 'discussed' ? '<span class="opp-flag">Discussed</span>' : ''}
        ${st === 'dropped' ? '<span class="opp-flag off">Not relevant</span>' : ''}
      </div>
      <button type="button" class="opp-add${on ? ' on' : ''}" data-add="${esc(p.id)}">
        ${on ? 'On the quote' : 'Add to quote'}</button>
    </header>

    ${why ? `<div class="opp-ev"><span class="opp-k">What triggered this</span>
      <p>${esc(why)}</p></div>` : `<div class="opp-ev none">
      <span class="opp-k">Not triggered by the scan</span>
      <p>Nothing on the site pointed to this. Add it only if the conversation does.</p></div>`}

    ${forGroup === 'discovery' ? `<p class="opp-limit">The scan cannot confirm this on its
      own. Treat it as a question, not a finding.</p>` : ''}

    ${t.say ? `<div class="opp-say"><span class="opp-k">Talking point</span><p>${esc(t.say)}</p></div>` : ''}
    ${t.ask ? `<div class="opp-ask"><span class="opp-k">Ask them</span><p>${esc(t.ask)}</p></div>` : ''}

    <details class="opp-more"><summary>Full service description</summary>
      <p>${esc(p.blurb)}</p>
      <a href="${esc(p.url)}" target="_blank" rel="noopener">Open the GoDaddy page</a>
    </details>

    <footer>
      <button type="button" class="opp-ev-link" data-ev="${esc(p.id)}">View evidence</button>
      <button type="button" class="opp-mark" data-talked="${esc(p.id)}">${
        st === 'discussed' ? 'Discussed' : 'Mark discussed'}</button>
      <button type="button" class="opp-mark" data-drop="${esc(p.id)}">${
        st === 'dropped' ? 'Bring it back' : 'Not relevant'}</button>
    </footer>
  </article>`;
}

function oppsWorkspaceHtml(suggested, picked, dismissed, state){
  const sug = suggested || {};
  const buckets = { confirmed:[], growth:[], discovery:[], optional:[] };
  Object.keys(sug).forEach(id => {
    const p = PRODUCTS.find(x => x.id === id);
    if (p) buckets[oppGroupOf(id)].push([p, sug[id]]);
  });

  const groups = OPP_GROUPS.map(g => {
    const list = buckets[g.key];
    if (!list.length) return '';
    return `<section class="oppgroup">
      <h3>${esc(g.label)}<span class="oppn">${list.length}</span></h3>
      <p class="ovnote">${esc(g.note)}</p>
      <div class="opps">${list.map(([p, why]) =>
        oppCardHtml(p, why, picked, state, g.key)).join('')}</div>
    </section>`;
  }).join('');

  const rest = PRODUCTS.filter(p => !sug[p.id]);
  const nSug = Object.keys(sug).length;

  return `<div class="oppshead">
      <div>
        <h2>Sales opportunities</h2>
        <p>${nSug ? `${nSug} matched by the scan.` : 'Nothing matched automatically on this scan.'}
           Suggested is not selected: a product only reaches the customer once you add it.</p>
      </div>
      <input type="search" id="oppSearch" placeholder="Search opportunities and products&hellip;">
    </div>
    ${groups || ''}
    <section class="oppgroup">
      <h3>The rest of the catalogue<span class="oppn">${rest.length}</span></h3>
      <p class="ovnote">Not triggered by this scan. Everything we sell stays available.</p>
      <div class="opps">${rest.map(p =>
        oppCardHtml(p, null, picked, state, 'optional')).join('')}</div>
    </section>`;
}

/* An include control on the block itself, rather than a list of names in
   another workspace. Each one says plainly where the block ends up. */
function injectSectionToggles(root, inc){
  if (!root) return;
  const byKey = new Map(SECTIONS.map(s => [s.key, s]));
  root.querySelectorAll('[data-sec]').forEach(el => {
    if (el.closest('.topnav') || el.querySelector(':scope > .secinc')) return;
    const key = el.dataset.sec;
    const def = byKey.get(key);
    if (!def) return;
    const on = !inc || inc[key] !== false;
    const wrap = document.createElement('label');
    wrap.className = 'secinc' + (on ? ' on' : '');
    wrap.innerHTML =
      `<input type="checkbox" class="secincbox" value="${esc(key)}"${on ? ' checked' : ''}>
       <span class="secinc-t">${on ? 'In the customer&rsquo;s report' : 'Hidden from the customer'}</span>
       <span class="secinc-n">${esc(def.label)}</span>`;
    el.insertBefore(wrap, el.firstChild);
  });
}

/* ══ Competitor comparison ═══════════════════════════════════════════
 * Never automatic. The guide types a competitor's domain and presses the
 * button, and nothing happens until they do.
 *
 * That is a deliberate constraint rather than a missing feature. Finding
 * competitors automatically would mean reading search results, which the
 * terms of the search engines forbid, so there is no discovery here at
 * all: the guide knows who the competitors are, or asks the customer.
 *
 * It reuses the same audit endpoint, so there is no new cost, no new
 * service, and the same checks are applied to both sites. Comparing a
 * site against a competitor audited a different way would be worthless.
 *
 * What it compares is two websites. It says so plainly, because a
 * competitor with a better website is not necessarily winning, and a
 * guide who implies otherwise will be corrected by a customer who knows
 * their own market.
 */
const CMP_ROWS = [
  { key:'score',   label:'Overall score',
    get:a => (a.score && a.score.total != null)
      ? a.score.total + ' / 100' + (a.score.grade ? ' (' + a.score.grade + ')' : '') : null,
    num:a => a.score ? a.score.total : null, higher:true },
  { key:'seo',     label:'Search visibility',
    get:a => catPct(a, 'Search visibility'), num:a => catNum(a, 'Search visibility'), higher:true },
  { key:'ux',      label:'Visitor experience',
    get:a => catPct(a, 'Visitor experience'), num:a => catNum(a, 'Visitor experience'), higher:true },
  { key:'fresh',   label:'Site freshness',
    get:a => catPct(a, 'Site freshness'), num:a => catNum(a, 'Site freshness'), higher:true },
  { key:'blogsc',  label:'Blog activity',
    get:a => catPct(a, 'Blog activity'), num:a => catNum(a, 'Blog activity'), higher:true },
  { key:'https',   label:'Served securely',
    get:a => a.ux ? (a.ux.https ? 'Yes' : 'No') : null, num:a => a.ux && a.ux.https ? 1 : 0, higher:true },
  { key:'mobile',  label:'Set up for phones',
    get:a => a.ux ? (a.ux.mobileReady ? 'Yes' : 'No') : null, num:a => a.ux && a.ux.mobileReady ? 1 : 0, higher:true },
  { key:'conv',    label:'Conversion readiness',
    get:a => a.conversion ? a.conversion.score + '%' : null,
    num:a => a.conversion ? a.conversion.score : null, higher:true },
  { key:'schema',  label:'Structured data',
    get:a => a.seo ? (a.seo.schemaBlocks ? a.seo.schemaBlocks + ' block' + (a.seo.schemaBlocks === 1 ? '' : 's') : 'None') : null,
    num:a => a.seo ? a.seo.schemaBlocks : null, higher:true },
  { key:'words',   label:'Words on the page',
    get:a => a.seo && a.seo.wordCount != null ? String(a.seo.wordCount) : null,
    num:a => a.seo ? a.seo.wordCount : null, higher:true },
  { key:'blog',    label:'Publishing anything',
    get:a => !a.blog ? null
      : (!a.blog.feedFound && !a.blog.blogUrlFound) ? 'No blog found'
      : a.blog.monthsSinceLast != null ? `Last post ~${Math.round(a.blog.monthsSinceLast)} months ago`
      : 'Blog found, no date',
    num:a => (a.blog && (a.blog.feedFound || a.blog.blogUrlFound)) ? 1 : 0, higher:true },
  { key:'plat',    label:'Built on',
    get:a => (a.platform && (a.platform.primary || (a.platform.detected || [])[0])) || 'Not identified',
    num:() => null },
  { key:'tech',    label:'Tools detected',
    get:a => { const n = techCount(a); return n != null ? String(n) : null; },
    num:a => techCount(a) }
];

/* The audit reports each area as points out of its own maximum, and the
   maximums differ (35, 30, 20, 15). Comparing raw points across sites
   would still be valid, but a percentage is what a guide can read out
   loud without doing arithmetic on a call. */
function cmpArea(a, name){
  const b = (a.score && a.score.breakdown) || [];
  return b.find(x => x.area === name) || null;
}
function catPct(a, name){
  const c = cmpArea(a, name);
  if (!c || !c.max) return null;
  return Math.round((c.score / c.max) * 100) + '%';
}
function catNum(a, name){
  const c = cmpArea(a, name);
  return (!c || !c.max) ? null : (c.score / c.max) * 100;
}
function techCount(a){
  const b = a.stack && a.stack.categories;
  if (!b || typeof b !== 'object') return null;
  return Object.values(b).reduce((n, v) => n + (Array.isArray(v) ? v.length : 0), 0);
}

/* Builds the panel. `rivals` is whatever the guide has actually run. */
function competitorHtml(mine, rivals, pending){
  const list = (rivals || []).filter(r => r && r.audit);
  const cols = [{ host: hostLabel(mine), audit: mine, you: true },
                ...list.map(r => ({ host: r.host, audit: r.audit }))];

  const form = `<form class="cmpadd" id="cmpAdd" autocomplete="off">
      <label for="cmpUrl">Compare against a competitor</label>
      <div class="cmpaddrow">
        <input type="text" id="cmpUrl" name="cmpUrl" inputmode="url"
               placeholder="competitor.com" aria-label="Competitor web address">
        <button type="submit" id="cmpGo"${pending ? ' disabled' : ''}>${pending ? 'Checking…' : 'Check'}</button>
      </div>
      <p class="cmphint">Nothing runs until you press Check. There is no automatic
      competitor lookup: finding them from search results is not something this
      tool is allowed to do, so ask the customer who they watch.</p>
      <p class="cmperr" id="cmpErr" role="alert"></p>
    </form>`;

  if (!list.length){
    return `<section class="ovsec nocust" data-sec="competitor" id="sec-competitor">
      <h2>Competitor comparison</h2>
      ${form}
    </section>`;
  }

  const rows = CMP_ROWS.map(r => {
    const vals = cols.map(c => r.get(c.audit));
    if (vals.every(v => v == null)) return '';
    let bestIdx = -1;
    if (r.num){
      const nums = cols.map(c => r.num(c.audit));
      const real = nums.filter(n => typeof n === 'number' && isFinite(n));
      if (real.length > 1){
        const best = r.higher ? Math.max(...real) : Math.min(...real);
        /* a tie is not a win, so it is left unmarked */
        if (real.filter(n => n === best).length === 1) bestIdx = nums.indexOf(best);
      }
    }
    return `<tr><th>${esc(r.label)}</th>${cols.map((c, i) =>
      `<td${i === bestIdx ? ' class="cmpbest"' : ''}>${esc(vals[i] == null ? '—' : vals[i])}</td>`
    ).join('')}</tr>`;
  }).join('');

  return `<section class="ovsec nocust" data-sec="competitor" id="sec-competitor">
    <h2>Competitor comparison</h2>
    <div class="cmpwrap">
      <table class="cmpt">
        <thead><tr><th>Measure</th>${cols.map(c =>
          `<th${c.you ? ' class="cmpyou"' : ''}>${esc(c.host)}${c.you ? '<span>this customer</span>' : ''}
           ${c.you ? '' : `<button type="button" class="cmpdrop" data-cmp-drop="${esc(c.host)}"
             title="Remove ${esc(c.host)}" aria-label="Remove ${esc(c.host)}">&times;</button>`}</th>`
        ).join('')}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    ${form}
    <p class="honest">This compares two websites, not two businesses. A
    competitor with a better-built site is not necessarily taking more work,
    and the one with a worse site may well be busier. Treat it as something
    to ask about rather than a conclusion.</p>
  </section>`;
}

function hostLabel(a){
  try { return new URL(a.finalUrl || a.url).hostname.replace(/^www\./, ''); }
  catch { return 'This site'; }
}

/* ══ Local listing consistency ═══════════════════════════════════════
 * Compares the name, address and phone number the site publishes about
 * itself against the Google listing.
 *
 * The one rule this module holds to: where the two disagree, it does not
 * decide which is right. It cannot know. The site markup might be stale,
 * or the listing might be, or a business might legitimately trade under
 * two names. Saying "your listing is wrong" to someone who corrected it
 * last week is worse than saying nothing, so a mismatch is reported as a
 * mismatch and turned into a question.
 */
function normPhone(v){
  const d = String(v || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : (d || null);
}
function normName(v){
  return String(v || '').toLowerCase()
    .replace(/\b(llc|l\.l\.c|inc|incorporated|ltd|limited|co|corp|corporation|company|pllc|pc|lp|llp)\b/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '');
}
/* Street types vary between a site and a listing far more often than the
   address itself does, so they are dropped before comparing. */
function normAddr(v){
  return String(v || '').toLowerCase()
    .replace(/\b(street|st|road|rd|avenue|ave|drive|dr|boulevard|blvd|lane|ln|court|ct|place|pl|suite|ste|unit|apt|floor|fl|north|n|south|s|east|e|west|w)\b/g, '')
    .replace(/\b(united states|usa|us)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function localConsistency(d, places){
  const p = (d && d.profile) || {};
  const pl = (places && places.found) ? places : null;
  const siteHas = !!(p.found);

  if (!pl){
    return { checkable:false, fields:[],
      why: 'No Google listing was matched, so there is nothing to compare the ' +
           'site against. That is not the same as them having no listing: the ' +
           'match is made by name and address, and it misses as often as not.',
      ask: 'Do you manage a Google business listing for this?' };
  }
  if (!siteHas){
    return { checkable:false, fields:[], listing: { name:pl.name, address:pl.address, phone:pl.phone },
      why: 'The site publishes no structured business details, so there is ' +
           'nothing on it to compare the listing against. The listing itself ' +
           'looks like this.',
      ask: 'Are the details on your Google listing still current?' };
  }

  const cmp = (label, site, listing, norm) => {
    if (!site && !listing) return { label, state:'absent',
      note:'Neither the site nor the listing publishes this.' };
    if (!site)    return { label, state:'site-missing', listing,
      note:'On the listing but not in the site’s markup.' };
    if (!listing) return { label, state:'listing-missing', site,
      note:'In the site’s markup but not on the listing.' };
    const same = norm(site) && norm(site) === norm(listing);
    return { label, state: same ? 'match' : 'differs', site, listing,
      note: same ? 'The same on both.' : 'These do not match.' };
  };

  const fields = [
    cmp('Business name', p.name, pl.name, normName),
    cmp('Address', p.address, pl.address, normAddr),
    cmp('Phone number', p.phone, pl.phone, normPhone)
  ];

  const differs = fields.filter(f => f.state === 'differs');
  const gaps    = fields.filter(f => f.state === 'site-missing' || f.state === 'listing-missing');

  return {
    checkable: true,
    confident: !!pl.confident,
    fields,
    differs: differs.length,
    gaps: gaps.length,
    verdict: differs.length ? 'differs' : gaps.length ? 'partial' : 'consistent',
    why: pl.confident
      ? 'The listing was matched by its website address, so this is the right business.'
      : 'The listing was matched by name and location rather than by website, ' +
        'so confirm it is the right one before reading anything into the comparison.',
    ask: differs.length
      ? 'Which of these is the one you want customers to see?'
      : gaps.length
        ? 'Worth getting the same details in both places, so search engines see one answer.'
        : null,
    limits: 'Where the two disagree this cannot tell you which is correct, only ' +
            'that they differ. Street types and company suffixes are ignored ' +
            'when comparing, so "St" against "Street" is not reported.'
  };
}

function localSeoHtml(d, places){
  const r = localConsistency(d, places);
  if (!r) return '';

  if (!r.checkable){
    return `<section class="ovsec" data-sec="localseo" id="sec-localseo">
      <h2>Site and Google listing</h2>
      <p class="muted">${esc(r.why)}</p>
      ${r.listing ? `<table class="kv">
        ${r.listing.name ? `<tr><th>Name on the listing</th><td>${esc(r.listing.name)}</td></tr>` : ''}
        ${r.listing.address ? `<tr><th>Address</th><td>${esc(r.listing.address)}</td></tr>` : ''}
        ${r.listing.phone ? `<tr><th>Phone</th><td>${esc(r.listing.phone)}</td></tr>` : ''}
      </table>` : ''}
      ${r.ask ? `<p class="ask"><strong>Worth asking:</strong> ${esc(r.ask)}</p>` : ''}
    </section>`;
  }

  const STATE = {
    match:           { cls:'ok',   word:'Same' },
    differs:         { cls:'bad',  word:'Different' },
    'site-missing':  { cls:'warn', word:'Not on the site' },
    'listing-missing':{cls:'warn', word:'Not on the listing' },
    absent:          { cls:'',     word:'Neither' }
  };
  const head = r.verdict === 'consistent'
    ? 'The site and the Google listing agree.'
    : r.verdict === 'differs'
      ? `${r.differs} detail${r.differs === 1 ? ' differs' : 's differ'} between the site and the Google listing.`
      : 'Some details appear in one place but not the other.';

  return `<section class="ovsec" data-sec="localseo" id="sec-localseo">
    <h2>Site and Google listing</h2>
    <p class="leadline">${esc(head)}</p>
    <table class="napt">
      <thead><tr><th>Detail</th><th>On the site</th><th>On Google</th><th>Status</th></tr></thead>
      <tbody>${r.fields.map(f => {
        const st = STATE[f.state] || STATE.absent;
        return `<tr class="nap-${st.cls}">
          <th>${esc(f.label)}</th>
          <td>${esc(f.site || '—')}</td>
          <td>${esc(f.listing || '—')}</td>
          <td class="napv">${esc(st.word)}</td></tr>`;
      }).join('')}</tbody>
    </table>
    <p class="small muted">${esc(r.why)}</p>
    ${r.ask ? `<p class="ask"><strong>${r.differs ? 'Worth asking' : 'Worth raising'}:</strong> ${esc(r.ask)}</p>` : ''}
    <p class="honest">${esc(r.limits)}</p>
  </section>`;
}

/* ══ Business summary ════════════════════════════════════════════════
 * A paragraph the guide can read before dialling.
 *
 * Deterministic templates, assembled only from what the scan actually
 * established. There is no model here and no inference: if the site does
 * not say it, the summary does not either. Anything the scan could not
 * establish is listed separately as a thing to ask, rather than guessed
 * at and stated, because reading an invented detail back to a business
 * owner is the fastest way to lose the call.
 */
function businessSummary(d, places){
  if (!d) return null;
  const p = d.profile || {}, c = d.conversion || null, inf = d.infra || {},
        st = d.stack || {}, plat = d.platform || {}, biz = d.business || {},
        seo = d.seo || {}, bl = d.blog || {};
  const pl = (places && places.found) ? places : null;

  const said = [];      /* sentences, each from an established fact */
  const unknown = [];   /* what to ask, because the scan could not tell */

  /* who they are */
  const name = (p.found && p.name) || (pl && pl.name) || biz.name || null;
  const kind = (p.found && p.types && p.types.length) ? p.types[0].replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
             : (pl && pl.category) ? String(pl.category).toLowerCase()
             : (c && c.businessKindLabel) ? c.businessKindLabel.toLowerCase()
             : null;
  const where = (p.found && p.addressParts && p.addressParts.city) ? p.addressParts.city
              : (pl && pl.address) ? String(pl.address).split(',').slice(-3, -2)[0] || null
              : null;

  if (name && kind && where) said.push(`${name} is a ${kind} in ${where.trim()}.`);
  else if (name && kind)     said.push(`${name} is a ${kind}.`);
  else if (name)             said.push(`The site belongs to ${name}.`);
  else                       unknown.push('what the business is called, since the page does not say it plainly');

  if (!kind) unknown.push('what they actually do, since nothing on the page states it');

  /* service area, which matters for anyone selling local visibility */
  if (p.found && p.areaServed && p.areaServed.length)
    said.push(`They say they serve ${listPhrase(p.areaServed.slice(0, 4))}.`);
  if (p.found && p.locations > 1)
    said.push(`The markup lists ${p.locations} locations.`);

  /* reputation, only where there is a listing to read it from */
  if (pl && pl.rating && pl.reviewCount)
    said.push(`Google shows ${pl.rating} stars from ${pl.reviewCount} reviews.`);
  else if (pl) said.push('They have a Google listing, but no rating was returned for it.');
  else unknown.push('whether they manage a Google business listing, since none was matched automatically');

  /* what the site runs on */
  const built = plat.primary || (plat.detected && plat.detected[0]) || null;
  if (built) said.push(`The site is built on ${built}.`);
  else unknown.push('what the site is built on, since nothing identifiable was found');

  if (inf.host) said.push(`It is hosted with ${inf.host}.`);
  if (inf.registrar) said.push(`The domain is registered with ${inf.registrar}.`);
  if (inf.hasEmail && inf.emailProvider) said.push(`Email runs through ${inf.emailProvider}.`);
  else if (!inf.hasEmail) said.push('No mail servers are published for the domain, so the domain itself is not set up to receive email.');

  /* how enquiries arrive, which is the part that sells */
  if (c){
    if (c.present.length)
      said.push(`The page already has ${listPhrase(c.present.map(x => article(convPhrase(x))))}.`);
    if (c.missing.length)
      said.push(`For ${kindPhrase(c.businessKindLabel)}, it has ${listPhrase(c.missing.map(x => 'no ' + convPhrase(x)))}.`);
  }

  /* marketing signals */
  const px = (st.advertising && st.advertising.pixels) || [];
  if (px.length) said.push(`Advertising tags are installed for ${listPhrase((st.advertising.platforms.length ? st.advertising.platforms : px).slice(0, 4))}, though whether any campaign is running cannot be told from the page.`);
  else unknown.push('whether they are spending anything on advertising, since no advertising tags are present');

  if (bl.feedFound || bl.blogUrlFound){
    if (bl.monthsSinceLast != null)
      said.push(bl.monthsSinceLast >= 12
        ? `There is a blog, but the most recent post is about ${Math.round(bl.monthsSinceLast)} months old.`
        : `There is a blog, last updated about ${Math.round(bl.monthsSinceLast)} months ago.`);
    else said.push('There is a blog, though no post date could be read.');
  }

  /* the one thing most worth opening on */
  const lead = openerFor(d, c, pl, inf);

  return {
    name, kind, where,
    lead,
    sentences: said,
    unknowns: unknown,
    note: 'Built only from what the scan could establish. Nothing here is ' +
          'inferred, so anything it does not mention is genuinely unknown ' +
          'rather than assumed to be fine.'
  };
}

/* The checklist labels are written to head a column, so they read badly in
   a sentence: "the page is missing tappable phone number". This maps each to
   a noun phrase that reads as English either way. */
const CONV_PHRASE = {
  'Tappable phone number'      : 'tappable phone number',
  'Contact form'               : 'contact form',
  'Online booking'             : 'online booking',
  'Online purchasing'          : 'way to buy online',
  'Business hours shown'       : 'opening hours',
  'Quote or estimate request'  : 'way to ask for a quote',
  'Menu'                       : 'menu',
  'Reviews or testimonials'    : 'reviews or testimonials',
  'A reasonable number of photos': 'real set of photos',
  'Site search'                : 'site search',
  'Service area stated'        : 'stated service area',
  'Credentials or trust signals': 'credentials or trust signals',
  'Address or map'             : 'address or map'
};
/* The business-kind labels are column headings too: "For a food and drink"
   is not a sentence. These are the forms that read correctly inline. */
const KIND_PHRASE = {
  'Food and drink'       : 'a food or drink business',
  'Lodging or rental'    : 'a place people book to stay',
  'Trade or home service': 'a trade or home service',
  'Professional service' : 'a professional service',
  'Retail'               : 'a shop',
  'Health or care'       : 'a health or care business',
  'General business'     : 'a business like this'
};
function kindPhrase(label){
  return KIND_PHRASE[label] || 'a ' + String(label || 'business').toLowerCase();
}

function convPhrase(label){
  return CONV_PHRASE[label] || lowerFirst(label);
}
/* "a menu", "an address or map". Plurals take no article. */
function article(phrase){
  const p = String(phrase);
  if (/^(reviews|credentials|opening hours|online booking|site search)/.test(p)) return p;
  return (/^[aeiou]/i.test(p) ? 'an ' : 'a ') + p;
}

function lowerFirst(s){
  const t = String(s || '');
  return t.charAt(0).toLowerCase() + t.slice(1);
}

/* Picks the single most defensible opening observation. Ordered by how
   hard the finding is, not by what is easiest to sell against. */
function openerFor(d, c, pl, inf){
  const ux = d.ux || {}, tls = d.tls || {}, dom = d.domain || {};
  if (dom.daysToExpiry != null && dom.daysToExpiry < 60)
    return `Their domain expires in ${dom.daysToExpiry} days, which is worth raising first.`;
  if (!ux.https)
    return 'The site is not served over HTTPS, which browsers now warn visitors about.';
  if (tls.checked && tls.valid === false)
    return 'There is a certificate problem, so some visitors are seeing a browser warning.';
  if (!inf.hasEmail)
    return 'The domain has no mail servers, so they are almost certainly using a free email address rather than one at their own domain.';
  if (!ux.mobileReady)
    return 'The site has no mobile viewport set, so it will not lay out properly on a phone.';
  if (c && c.missing.length >= 3)
    return `For ${kindPhrase(c.businessKindLabel)}, the page is missing most of what a visitor arrives looking for.`;
  if (!pl)
    return 'No Google listing was matched for them, which is worth confirming before anything else.';
  if (c && c.missing.length)
    return `The page is missing ${listPhrase(c.missing.map(lowerFirst))}, which is the most concrete thing to open on.`;
  return 'Nothing is obviously broken, so this is a conversation about growth rather than repair.';
}

/* The summary, as a panel. Guide-facing only: it names what is unknown,
   which is not something to put in front of a customer. */
function summaryHtml(sum){
  if (!sum) return '';
  return `<section class="ovsec nocust" data-sec="summary" id="sec-summary">
    <h2>Before you dial</h2>
    <p class="leadline">${esc(sum.lead)}</p>
    <ul class="sumlist">${sum.sentences.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
    ${sum.unknowns.length ? `<div class="sumask">
      <h3>The scan could not tell you</h3>
      <ul>${sum.unknowns.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
    </div>` : ''}
    <p class="small muted">${esc(sum.note)}</p>
  </section>`;
}

/* ══ Intelligence sections ═══════════════════════════════════════════ */

/* Business profile, read from the page's own structured data. Nothing here
   is inferred; if the markup does not say it, it is not shown. */
function profileHtml(d){
  const p = d.profile;
  if (!p) return '';
  if (!p.found){
    return `<section class="ovsec" data-sec="profile" id="sec-profile">
      <h2>Business profile</h2>
      <p class="muted">The site publishes no structured business data, so none of the
      details below could be read automatically. Search engines and AI assistants use
      exactly this markup to describe a business, so there is a real conversation here.</p>
      <p class="ask"><strong>Worth asking:</strong> when someone searches for you by name,
      what shows up in that panel on the right of the results?</p>
    </section>`;
  }
  const row = (k, v) => v ? `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>` : '';
  const list = a => (a && a.length) ? a.join(', ') : '';
  return `<section class="ovsec" data-sec="profile" id="sec-profile">
    <h2>Business profile</h2>
    <p class="muted">Read from the structured data the site publishes about itself.
    This is what search engines and AI assistants are given.</p>
    <table class="kv">
      ${row('Name', p.name)}
      ${row('Legal name', p.legalName)}
      ${row('Type', list(p.types))}
      ${row('Categories', list(p.categories))}
      ${row('Address', p.address)}
      ${row('Phone', p.phone)}
      ${row('Email', p.email)}
      ${row('Areas served', list(p.areaServed))}
      ${row('Opening hours', list(p.hours))}
      ${row('Price range', p.priceRange)}
      ${row('Locations listed', p.locations > 1 ? p.locations : '')}
      ${row('Founded', p.founded)}
      ${row('Linked profiles', list(p.sameAs))}
    </table>
  </section>`;
}

/* Conversion readiness, measured against what this kind of business needs
   rather than one generic checklist. */
function conversionHtml(d){
  const c = d.conversion;
  if (!c) return '';
  const chip = (t, on) =>
    `<li class="cchip ${on ? 'yes' : 'no'}"><span aria-hidden="true">${on ? '&#10003;' : '&#10007;'}</span>${esc(t)}</li>`;
  const cls = c.score >= 80 ? 'ok' : c.score >= 50 ? 'warn' : 'bad';
  return `<section class="ovsec" data-sec="conversion" id="sec-conversion">
    <h2>How ready the site is to turn visitors into customers</h2>
    <p class="muted">Judged as <strong>${esc(kindPhrase(c.businessKindLabel))}</strong>,
    because that changes what a visitor arrives looking for. A restaurant needs a menu
    and hours; a plumber needs a phone number and a service area.</p>
    <div class="convbar"><div class="convfill ${cls}" style="width:${c.score}%"></div></div>
    <p class="convnum"><strong>${c.score}%</strong> of what this kind of visitor expects
    is present on the page.</p>
    <ul class="cchips">
      ${c.present.map(t => chip(t, true)).join('')}
      ${c.missing.map(t => chip(t, false)).join('')}
    </ul>
    ${c.missing.length ? `<p class="ask"><strong>Worth asking:</strong> how do most
      enquiries reach you at the moment, and is anything slipping through?</p>` : ''}
    <p class="small muted">This reads the page's markup. Something present as an image,
    or behind a menu this check cannot open, may be missed.</p>
  </section>`;
}

/* Advertising. This section exists to prompt a question, never to claim a
   campaign is running, which cannot be established from a page. */
function advertisingHtml(d){
  const a = (d.stack || {}).advertising;
  if (!a) return '';
  const tags = [
    ['Advertising pixels', a.pixels],
    ['Tag managers', a.tagManagers],
    ['Analytics', a.measurement]
  ].filter(([, v]) => v && v.length);
  return `<section class="ovsec" data-sec="advertising" id="sec-advertising">
    <h2>Advertising and tracking</h2>
    ${tags.length ? `<table class="kv">${tags.map(([k, v]) =>
        `<tr><th>${esc(k)}</th><td>${esc(v.join(', '))}</td></tr>`).join('')}</table>`
      : '<p class="muted">No advertising or analytics tags were found on the page.</p>'}
    ${a.pixelWithoutMeasurement ? `<p class="flag"><strong>Worth noting.</strong>
      An advertising tag is installed with no analytics alongside it, so money may be
      going out without anything measuring what comes back. Worth confirming rather
      than asserting: a separate tool may be doing the measuring.</p>` : ''}
    <p class="honest"><strong>${esc(a.whyNot)}</strong></p>
    <p class="small">You can check by hand: ${a.checkLinks.map(l =>
      `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join(' &middot; ')}</p>
    <p class="ask"><strong>Worth asking:</strong> ${esc(a.ask)}</p>
  </section>`;
}

/* Email deliverability. SPF and DMARC are public; DKIM is not enumerable,
   and the section says so rather than implying it passed. */
function emailAuthHtml(d){
  const e = (d.infra || {}).email;
  if (!e) return '';
  const st = (ok, warn) => ok ? 'ok' : (warn ? 'warn' : 'bad');
  const spf = e.spf, dm = e.dmarc;
  const rows = [];

  rows.push(['SPF', spf.found ? st(!spf.multiple, false) : 'bad',
    !spf.found ? 'Not published. Receivers have nothing to check the sending server against.'
    : spf.multiple ? 'More than one SPF record is published. Receivers treat that as an error and may ignore both.'
    : spf.all === '-' ? 'Published, set to reject anything not listed.'
    : spf.all === '~' ? 'Published, set to mark anything not listed as suspicious.'
    : spf.all === '?' ? 'Published, but set to neutral, which asks receivers to do nothing.'
    : 'Published.']);

  rows.push(['DMARC', dm.found ? (dm.policy === 'none' ? 'warn' : 'ok') : 'bad',
    !dm.found ? 'Not published. Nothing tells receivers what to do with mail that fails the checks.'
    : dm.policy === 'none' ? 'Published, but set to monitor only, so failing mail is still delivered.'
    : dm.policy === 'quarantine' ? 'Published, set to quarantine failing mail.'
    : dm.policy === 'reject' ? 'Published, set to reject failing mail.'
    : 'Published.']);

  rows.push(['DKIM', '', e.dkim.note]);

  return `<section class="ovsec" data-sec="emailauth" id="sec-emailauth">
    <h2>Whether their email actually arrives</h2>
    <p class="muted">These are public records on the domain. They decide whether mail
    from this business reaches an inbox, a spam folder, or nowhere at all.</p>
    <ul class="authlist">
      ${rows.map(([k, cls, txt]) =>
        `<li class="${cls}"><strong>${esc(k)}</strong> ${esc(txt)}</li>`).join('')}
    </ul>
    <p class="small muted">A missing record is not proof of a delivery problem, and a
    present one is not proof of good delivery. They are the parts that can be checked
    from outside.</p>
  </section>`;
}

/* Security headers. Deliberately off by default and heavily qualified: a low
   grade is routine on small business sites and is not a breach. */
function headersHtml(obs){
  if (!obs) return '';
  if (!obs.available){
    return `<section class="ovsec" data-sec="headers" id="sec-headers">
      <h2>Security headers</h2>
      <p class="muted">${esc(obs.note || 'The header scanner could not be reached.')}</p>
    </section>`;
  }
  const g = String(obs.grade || '');
  const cls = /^A/.test(g) ? 'ok' : /^B/.test(g) ? 'ok' : /^C/.test(g) ? 'warn' : 'bad';
  return `<section class="ovsec" data-sec="headers" id="sec-headers">
    <h2>Security headers</h2>
    <p class="gradewrap"><span class="grade ${cls}">${esc(g || '?')}</span>
      <span class="gradesub">${obs.testsPassed != null
        ? esc(obs.testsPassed + ' of ' + obs.testsQuantity + ' checks passed')
        : ''}</span></p>
    ${obs.failed && obs.failed.length ? `<p class="small"><strong>Not passed:</strong>
      ${esc(obs.failed.map(f => f.name).join(', '))}</p>` : ''}
    <p class="honest">${esc(obs.limits)}</p>
    <p class="small muted">Graded by ${esc(obs.source)}.
      <a href="${esc(obs.sourceUrl)}" target="_blank" rel="noopener">See the full report</a>.
      Most small business sites score poorly here, so this is background rather than
      a headline.</p>
  </section>`;
}

/* The nine-area assessment. Guide-facing: it includes the questions to ask. */
function oppAssessHtml(a){
  if (!a) return '';
  const order = { high:0, potential:1, discovery:2, none:3, unknown:4 };
  const areas = a.areas.slice().sort((x, y) => order[x.level] - order[y.level]);
  return `<section class="ovsec" data-sec="oppassess" id="sec-oppassess">
    <h2>Digital opportunity areas</h2>
    <p class="muted">Nine areas, each labelled by what the scan could actually
    establish. This is separate from the health score and does not feed into it.</p>
    <div class="oppgrid">
      ${areas.map(o => `<div class="oppa lvl-${o.level}">
        <h3>${esc(o.label)}<span class="lvl">${esc(o.levelLabel)}</span></h3>
        <ul>${o.reasons.map(r => `<li>${esc(r)}</li>`).join('')}</ul>
        ${o.ask ? `<p class="ask">${esc(o.ask)}</p>` : ''}
      </div>`).join('')}
    </div>
    <p class="small muted">${esc(a.method)} Coverage: ${a.coverage}% of areas had
    enough data to assess.</p>
  </section>`;
}

/* ══ Digital opportunity assessment ═══════════════════════════════════
 * A second, separate framework. The website health score is untouched and
 * is not an input here.
 *
 * Deliberately not a number. The brief asked for explainable categories
 * instead of an invented purchase-probability, and a number built from
 * partly-missing evidence would imply a precision none of it has. Each
 * category states what it saw, and missing data lowers coverage rather
 * than counting against the business.
 */
const OPP_AREAS = [
  { key:'website',   label:'Website and conversion' },
  { key:'local',     label:'Local visibility' },
  { key:'reputation',label:'Reputation' },
  { key:'ads',       label:'Advertising and tracking' },
  { key:'social',    label:'Social media' },
  { key:'seo',       label:'SEO and content' },
  { key:'email',     label:'Professional email' },
  { key:'security',  label:'Security' },
  { key:'domain',    label:'Domain and brand' }
];

const REL = { high:'High relevance', potential:'Potential relevance',
              discovery:'Discovery required', none:'Nothing to raise',
              unknown:'Not enough data' };

function assessOpportunities(d, psi, places, obs){
  const out = [];
  const add = (key, level, reasons, ask) => out.push({
    key, label: (OPP_AREAS.find(a => a.key === key) || {}).label || key,
    level, levelLabel: REL[level], reasons, ask: ask || null
  });

  const conv = d.conversion || null;
  const seo  = d.seo || {}, ux = d.ux || {}, stack = d.stack || {},
        tls  = d.tls || {}, inf = d.infra || {}, brand = d.brand || {},
        soc  = d.social || {}, prof = d.profile || null, bl = d.blog || {};

  /* website and conversion */
  if (conv){
    const r = conv.missing.map(m => `No ${m.toLowerCase()} found on the page`);
    if (!ux.mobileReady) r.unshift('No mobile viewport tag');
    add('website', r.length >= 3 ? 'high' : r.length ? 'potential' : 'none', r,
        r.length ? `For ${kindPhrase(conv.businessKindLabel)}, how do most enquiries reach you at the moment?` : null);
  } else add('website', 'unknown', ['The page could not be read in enough detail'], null);

  /* local visibility */
  {
    const r = [];
    if (places && places.found === false) r.push('No Google listing was matched automatically');
    if (prof && !prof.address && (!places || !places.found))
      r.push('No business address published in the page markup');
    if (prof && prof.found && !prof.hours.length) r.push('No opening hours in the page markup');
    if (places && places.found && prof && prof.address && places.address &&
        !sameish(prof.address, places.address))
      r.push('The address on the site and the address on the listing do not match');
    const level = !places ? 'unknown' : r.length >= 2 ? 'high' : r.length ? 'potential' : 'none';
    add('local', level, r.length ? r : ['Listing and site details line up as far as can be checked'],
        r.length ? 'How are you managing your Google business listing?' : null);
  }

  /* reputation */
  {
    const r = [];
    let level = 'unknown';
    if (places && places.found){
      if (places.rating) r.push(`Rated ${places.rating} from ${places.reviewCount || 'an unknown number of'} reviews`);
      if (places.reviewCount != null && places.reviewCount < 25)
        { r.push(`${places.reviewCount} reviews published`); level = 'potential'; }
      else level = places.rating >= 4.3 ? 'none' : 'potential';
      if (places.sentiment && places.sentiment.available)
        r.push(`Sampled reviews read ${places.sentiment.overall}`);
    } else if (places) { r.push('No listing matched, so reviews could not be read'); level = 'discovery'; }
    add('reputation', level, r,
        'How are you asking customers for reviews at the moment?');
  }

  /* advertising and tracking */
  {
    const ad = stack.advertising || null;
    const r = [];
    if (ad && ad.pixels.length) r.push(`Advertising tags present: ${ad.platforms.join(', ') || ad.pixels.join(', ')}`);
    else r.push('No advertising tags found on the page');
    if (ad && ad.pixelWithoutMeasurement) r.push('An advertising tag is installed with no analytics alongside it');
    r.push('Whether any campaign is actually running cannot be confirmed automatically');
    add('ads', 'discovery', r, ad ? ad.ask : 'Are you running any paid advertising at the moment?');
  }

  /* social */
  {
    const linked = (soc.platforms || []).length;
    add('social', linked ? 'potential' : 'discovery',
      linked ? [`${linked} profile${linked === 1 ? '' : 's'} linked from the site`]
             : ['No social profiles are linked from the site',
                'That is not evidence that none exist; many businesses simply do not link them'],
      linked ? 'Which of these are you actively posting to?' : 'Do you have social profiles we should be linking to?');
  }

  /* seo and content */
  {
    const r = [];
    if (!seo.title) r.push('No page title');
    if (!seo.description) r.push('No meta description');
    if (seo.schemaBlocks === 0) r.push('No structured data');
    if ((seo.wordCount || 0) < 300) r.push(`About ${seo.wordCount || 0} words of content on the page`);
    if (!bl.feedFound && !bl.blogUrlFound) r.push('No blog or news section found');
    add('seo', r.length >= 3 ? 'high' : r.length ? 'potential' : 'none',
        r.length ? r : ['The on-page basics are in place'],
        r.length ? 'When someone searches for what you do locally, where do you come up?' : null);
  }

  /* professional email */
  {
    const em = inf.email || null;
    const r = [];
    let level = 'discovery';
    if (!inf.hasEmail){ r.push('No mail servers published for the domain'); level = 'high'; }
    else {
      r.push(`Mail handled by ${inf.emailProvider || 'a provider that could not be identified'}`);
      if (em && !em.spf.found){ r.push('No SPF record published'); level = 'potential'; }
      if (em && em.spf.multiple){ r.push('More than one SPF record, which receivers treat as an error'); level = 'high'; }
      if (em && !em.dmarc.found){ r.push('No DMARC record published'); level = 'potential'; }
      else if (em && em.dmarc.policy === 'none') r.push('DMARC is published but set to monitor only');
      if (em) r.push(em.dkim.note);
    }
    add('email', level, r, 'What are you using for email, and how is that working out?');
  }

  /* security */
  {
    const r = [];
    let level = 'none';
    if (tls.checked && !tls.valid){ r.push(`Certificate problem: ${tls.problem || 'not valid'}`); level = 'high'; }
    else if (tls.checked && tls.daysRemaining != null && tls.daysRemaining < 30)
      { r.push(`Certificate expires in ${tls.daysRemaining} days`); level = 'high'; }
    else if (tls.checked) r.push('Certificate is valid');
    if (obs && obs.available){
      r.push(`Security headers graded ${obs.grade} by MDN HTTP Observatory`);
      if (obs.failed && obs.failed.length)
        { r.push(`${obs.failed.length} header checks not passed`); if (level === 'none') level = 'potential'; }
    } else r.push('Security headers were not checked');
    r.push('None of this is evidence that a site has been compromised');
    add('security', level, r, 'Who looks after the site if something goes wrong with it?');
  }

  /* domain and brand */
  {
    const r = [];
    let level = 'none';
    const dom = d.domain || {};
    if (dom.daysToExpiry != null && dom.daysToExpiry < 60)
      { r.push(`Domain expires in ${dom.daysToExpiry} days`); level = 'high'; }
    if (brand.checked){
      if (brand.taken.length){ r.push(`${brand.taken.length} matching extension${brand.taken.length === 1 ? ' is' : 's are'} registered to someone else`);
        if (level === 'none') level = 'discovery'; }
      if (brand.available.length) r.push(`${brand.available.length} matching extension${brand.available.length === 1 ? '' : 's'} appear unregistered`);
      r.push('A registered alternative extension is not in itself a threat');
    } else r.push('Matching extensions were not checked');
    add('domain', level, r, 'Which domains do you own besides this one?');
  }

  const known = out.filter(o => o.level !== 'unknown').length;
  return {
    areas: out,
    coverage: Math.round((known / out.length) * 100),
    method: 'Explainable categories rather than a score. Missing evidence lowers ' +
            'coverage; it never counts against the business. This is separate ' +
            'from the website health score and does not feed into it.'
  };
}

/* Loose address comparison: enough to spot a genuine mismatch without
   flagging "St" against "Street". */
function sameish(a, b){
  const norm = x => String(x || '').toLowerCase()
    .replace(/\b(street|st|road|rd|avenue|ave|drive|dr|suite|ste|unit)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
  const A = norm(a), B = norm(b);
  if (!A || !B) return true;
  return A.includes(B.slice(0, 12)) || B.includes(A.slice(0, 12));
}

/* ══ Customer report ═══════════════════════════════════════════════════
   Everything below renders only from the saved record. Nothing internal
   is read here, and nothing is invented to fill a gap. */

function initials(name){
  return String(name || '').trim().split(/\s+/).map(w => w[0] || '')
    .join('').slice(0, 2).toUpperCase() || '?';
}

function custHeaderHtml(d, author, savedAt, business){
  const a = author || {};
  const host = (() => { try { return new URL(d.finalUrl).hostname.replace(/^www\./,''); }
                        catch { return business || ''; } })();
  const prepared = savedAt
    ? new Date(savedAt).toLocaleDateString(undefined,{year:'numeric',month:'long',day:'numeric'})
    : null;
  const checked = d.scannedAt
    ? new Date(d.scannedAt).toLocaleDateString(undefined,{year:'numeric',month:'long',day:'numeric'})
    : null;

  return `<header class="crhead" data-sec="intro">
    <div class="crhead-main">
      <p class="crbrand">WebAuditNow<span>Independent review</span></p>
      <h1>Your website and digital marketing review</h1>
      <p class="crsub">A look at ${business ? `${esc(business)}&rsquo;s` : 'your'} website, how the
         business shows up online, and where there may be room to grow.</p>
      <dl class="crmeta">
        ${host ? `<div><dt>Website reviewed</dt><dd>${esc(host)}</dd></div>` : ''}
        ${checked ? `<div><dt>Reviewed on</dt><dd>${esc(checked)}</dd></div>` : ''}
        ${prepared && prepared !== checked ? `<div><dt>Prepared</dt><dd>${esc(prepared)}</dd></div>` : ''}
      </dl>
    </div>

    <aside class="repcard">
      <div class="rep-top">
        <span class="rep-av" aria-hidden="true">${esc(initials(a.name))}</span>
        <div>
          <span class="rep-n">${esc(a.name || 'Your representative')}</span>
          ${a.title ? `<span class="rep-t">${esc(a.title)}</span>` : ''}
        </div>
      </div>
      <ul class="rep-c">
        ${a.email ? `<li><a href="mailto:${esc(a.email)}">${esc(a.email)}</a></li>` : ''}
        ${a.phone ? `<li><a href="tel:${esc(a.phone.replace(/[^0-9+]/g,''))}">${esc(a.phone)}</a></li>` : ''}
      </ul>
      ${bookCta(a, 'Schedule a conversation')}
      <button type="button" class="rep-pdf" onclick="window.print()">Save as PDF</button>
    </aside>
  </header>`;
}

/* Plain language, read in about ten seconds, and only ever a description of
   what the review actually produced. */
function execSummaryHtml(d, psi, places){
  const s = d.score || {};
  if (typeof s.total !== 'number') return '';
  const strong = (s.breakdown || []).filter(b => b.score / b.max >= 0.8).map(b => b.area.toLowerCase());
  const weak   = (s.breakdown || []).filter(b => b.score / b.max < 0.5).map(b => b.area.toLowerCase());

  const opening = s.total >= 80
    ? 'Your website has a solid foundation and does several important things well.'
    : s.total >= 60
      ? 'Your website works, and there are a few areas where it could be doing more for you.'
      : 'The review found a number of areas where your website could be working harder for the business.';

  const good = strong.length
    ? ` It scored well on ${listPhrase(strong)}.`
    : '';
  const room = weak.length
    ? ` There is most room to improve in ${listPhrase(weak)}.`
    : ' Nothing stood out as needing urgent attention.';

  const gr = places && places.found && places.rating
    ? ` Your Google listing shows a ${places.rating} rating${
        places.reviews ? ` from ${places.reviews} review${places.reviews === 1 ? '' : 's'}` : ''}.`
    : '';

  return `<section class="crsum" data-sec="summary">
    <p>${esc(opening + good + room + gr)}</p>
    <p class="crsum-n">The pages below explain what was found, what it may mean for your
       business, and what we would suggest looking at first.</p>
  </section>`;
}

function listPhrase(items){
  if (!items.length) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/* The score, explained. Same number, same grade, same breakdown. */
/* The internal verdict is written for a guide on a call. The customer gets
   the same assessment without the sales framing. */
function custVerdict(total){
  if (total >= 90) return 'Your website is in good shape. The review found little that needs attention.';
  if (total >= 80) return 'Your website has a solid foundation, with a few areas worth strengthening.';
  if (total >= 65) return 'Your website is working, and there are some clear opportunities to get more from it.';
  if (total >= 50) return 'The review found several areas where your website could be doing more for the business.';
  return 'The review found a number of things worth addressing, most of them straightforward to put right.';
}

function healthHtml(d, psi){
  const s = d.score || {};
  if (!(s.breakdown || []).length) return '';
  const pct = Math.round((s.total / 100) * 100);
  const tone = s.total >= 80 ? 'good' : s.total >= 60 ? 'mid' : 'bad';

  const lh = (psi && psi.scores) || {};
  const lhTiles = [];
  if (lh.performance !== null && lh.performance !== undefined)
    lhTiles.push(['Speed on mobile', lh.performance]);
  if (lh.seo !== null && lh.seo !== undefined) lhTiles.push(['Technical SEO', lh.seo]);
  if (lh.accessibility !== null && lh.accessibility !== undefined)
    lhTiles.push(['Accessibility', lh.accessibility]);

  return `<section class="crsec" data-sec="health">
    <h2>How your website is performing</h2>
    <div class="crscore">
      <div class="crs-num ${tone}">
        <span class="crs-v">${s.total}</span><span class="crs-d">/100</span>
        <span class="crs-g">Grade ${esc(s.grade)}</span>
      </div>
      <div class="crs-say">
        <p>${esc(custVerdict(s.total))}</p>
        <p class="crs-note">This is the WebAuditNow score, our own measure across the four
           areas below. It is not a Google score and it does not predict where you rank.</p>
      </div>
    </div>

    <div class="crbars">
      ${s.breakdown.map(b => {
        const p = Math.round((b.score / b.max) * 100);
        const t = p >= 80 ? 'good' : p >= 50 ? 'mid' : 'bad';
        return `<div class="crbar">
          <div class="crbar-h"><span>${esc(b.area)}</span>
            <b>${b.score} <i>of ${b.max}</i></b></div>
          <div class="crbar-t"><i class="${t}" style="width:${p}%"></i></div>
          <p>${esc(glanceSay(b.area, b.score, b.max))}</p>
        </div>`;
      }).join('')}
    </div>

    ${lhTiles.length ? `<div class="crlh">
      <h3>Measured separately by Google</h3>
      <p class="crlh-n">These come from Google Lighthouse, which tests the page directly.
         They are separate from the score above.</p>
      <div class="crlh-g">${lhTiles.map(([l, v]) => `
        <div class="crlh-t"><span class="v ${v >= 80 ? 'good' : v >= 50 ? 'mid' : 'bad'}">${v}</span>
          <span class="l">${esc(l)}</span></div>`).join('')}</div>
    </div>` : ''}
  </section>`;
}

/* Opportunities, as the customer reads them: what was found, why it may
   matter, what to do. Built from the scan's own findings, with the related
   service named only where a trigger already linked one. */
const WHY_IT_MATTERS = {
  'No page title':'This is the headline people see in search results.',
  'No meta description':'Without one, Google writes its own summary of your business.',
  'No H1 heading':'The main subject of the page is not marked up for search engines.',
  'No structured data':'This is what produces star ratings and business details in results.',
  'No XML sitemap found':'Search engines have to guess which pages exist.',
  'Not served over HTTPS':'Browsers show a security warning to every visitor.',
  'No mobile viewport tag':'The site may not scale properly on phones.',
  'No obvious way to make contact':'A visitor ready to get in touch has nowhere obvious to go.',
  'No blog or news section found':'New pages are one of the steadier ways to be found for more searches.',
  'No update dates published':'Search engines cannot tell what has changed recently.'
};

function custOppsHtml(d, places, picked){
  const s = d.score || {};
  const all = s.findings || [];
  const crit = all.filter(f => f.severity === 'critical');
  const warn = all.filter(f => f.severity === 'warn');
  const show = (crit.length ? crit : warn).slice(0, 5);
  if (!show.length) return '';

  const linked = PRODUCTS.filter(p => (picked || []).includes(p.id));
  /* Name a service at most once across the cards. Repeating the same one
     under every finding reads as a sales list rather than a connection. */
  const used = new Set();
  const svcFor = area => {
    const map = { SEO:['seo','dms'], UX:['wds-wp','wds-airo','care','phone'],
                  Freshness:['care','wds-airo','wds-wp'], Blog:['dms','seo'] };
    const ids = map[area] || [];
    const hit = linked.find(p => ids.includes(p.id) && !used.has(p.id));
    if (hit) used.add(hit.id);
    return hit || null;
  };

  return `<section class="crsec" data-sec="opps">
    <h2>Where there is room to improve</h2>
    <p class="crlead">Each of these came directly out of the review. They are starting
       points for a conversation, not a verdict on the business.</p>
    <div class="cropps">${show.map(f => {
      const svc = svcFor(f.area);
      const why = WHY_IT_MATTERS[f.label] || f.detail;
      return `<article class="cropp">
        <h3>${esc(f.label)}</h3>
        <div class="cropp-r"><span class="cropp-k">What the review found</span>
          <p>${esc(f.detail)}</p></div>
        ${why && why !== f.detail ? `<div class="cropp-r"><span class="cropp-k">Why it may matter</span>
          <p>${esc(why)}</p></div>` : ''}
        ${svc ? `<p class="cropp-svc">Related service in your proposal:
          <b>${esc(svc.name)}</b></p>` : ''}
      </article>`;
    }).join('')}</div>
  </section>`;
}

/* Where to begin, in order. Built from what the representative actually put
   in the proposal, so it never promotes something that was not discussed. */
function actionPlanHtml(d, picked, quote){
  const ids = picked || [];
  if (!ids.length) return '';
  const chosen = PRODUCTS.filter(p => ids.includes(p.id));
  if (!chosen.length) return '';
  const steps = chosen.slice(0, 3);
  const LABEL = ['First', 'Next', 'Later'];

  return `<section class="crsec" data-sec="plan">
    <h2>Where we would suggest starting</h2>
    <p class="crlead">An order of play, not a commitment. We can change any of it
       when we next speak.</p>
    <ol class="crplan">${steps.map((p, i) => {
      const t = TALK[p.id] || {};
      return `<li>
        <span class="crplan-w">${LABEL[i]}</span>
        <div>
          <h3>${esc(withTier(p.id, p.name, quote))}</h3>
          <p>${esc(t.say || firstSentence(p.blurb))}</p>
        </div>
      </li>`;
    }).join('')}</ol>
    ${chosen.length > 3 ? `<p class="crplan-n">The remaining ${chosen.length - 3} item${
      chosen.length - 3 === 1 ? ' is' : 's are'} in the proposal below.</p>` : ''}
  </section>`;
}

/* A single, clear closing action. */
function custNextHtml(author){
  const a = author || {};
  const first = (a.name || '').split(' ')[0] || 'your representative';
  return `<section class="crnext" data-sec="next">
    <h2>Let&rsquo;s discuss your next steps</h2>
    <p>We can go through these together, work out which of them make sense for your
       business, and confirm the options and current pricing. Nothing here is ordered,
       and nothing is charged until you say so.</p>
    <div class="crnext-a">
      ${bookCta(a, 'Schedule a conversation')}
      <div class="crnext-c">
        <span class="crnext-n">${esc(a.name || '')}${a.title ? `, ${esc(a.title)}` : ''}</span>
        ${a.email ? `<a href="mailto:${esc(a.email)}">${esc(a.email)}</a>` : ''}
        ${a.phone ? `<a href="tel:${esc(a.phone.replace(/[^0-9+]/g,''))}">${esc(a.phone)}</a>` : ''}
      </div>
    </div>
  </section>`;
}

/* ── Deeper SEO detail ────────────────────────────────────────────────── */
function seoDetailHtml(d, crawl){
  const lo = d.local || {}, co = d.content || {}, ix = d.indexability || {};
  const seo = d.seo || {};

  /* what the page is actually about */
  const themes = (co.topWords || []).slice(0,6)
    .map(t => `<span class="chip">${esc(t.word)} &middot; ${t.count}</span>`).join('');
  const topicWarn = co.titleMissesTopic || co.genericTitle;
  const topicLine = co.genericTitle
    ? `The title is just &ldquo;${esc(seo.title || '')}&rdquo;, which tells a search engine nothing about the business.`
    : co.titleMissesTopic
      ? `The page is mostly about ${esc((co.mainThemes||[]).slice(0,3).join(', '))}, but none of those words appear in the title tag.`
      : `The title picks up ${esc((co.themesInTitle||[]).slice(0,3).join(', '))}, which matches what the page is about.`;

  /* local search */
  const localRows = [
    row('Local business schema', lo.localSchema ? yn(true, esc(lo.schemaType || 'Present')) : yn(false)),
    row('Phone on the page', lo.phoneOnPage ? esc(lo.phoneOnPage) : yn(false)),
    row('Tap to call', yn(!!lo.phoneTappable)),
    row('Address on the page', lo.addressOnPage ? esc(lo.addressOnPage) : yn(false)),
    row('Town in the title tag', lo.city ? yn(!!lo.cityInTitle) : '—'),
    row('Town in the main heading', lo.city ? yn(!!lo.cityInH1) : '—'),
    row('Opening hours', yn(!!lo.hasOpeningHours)),
    row('Map embedded', yn(!!lo.hasMapEmbed))
  ].join('');

  const napWarn = (lo.napIssues || []).length
    ? `<div class="napwarn">${lo.napIssues.map(x => `<div>${esc(x)}</div>`).join('')}</div>` : '';

  /* indexability */
  const ixRows = [
    row('Page allows indexing', ix.noindex ? yn(false,'','Blocked by noindex') : yn(true)),
    row('Canonical tag', ix.canonicalTarget
        ? (ix.canonicalSelf === false
            ? `<span class="no">Points elsewhere</span>`
            : yn(true,'Points to itself'))
        : yn(false)),
    row('www and non-www', ix.wwwDuplicate === true
        ? `<span class="no">Both load, no redirect</span>`
        : ix.wwwDuplicate === false ? yn(true,'Redirects to one') : '—'),
    row('http redirects to https', ix.httpsRedirect === null ? '—' : yn(!!ix.httpsRedirect)),
    row('robots.txt blocks everything', ix.disallowAll ? yn(false,'','Yes, blocked') : yn(true,'No')),
    row('Paths blocked in robots.txt', (ix.disallowedPaths||[]).length
        ? esc(ix.disallowedPaths.slice(0,4).join(', ')) : 'None')
  ].join('');

  /* across the site */
  let siteBlock = '';
  if (crawl && crawl.error){
    siteBlock = `<p class="src" style="color:var(--crit)">${esc(crawl.error)}</p>`;
  } else if (crawl && crawl.pagesChecked){
    const issues = (crawl.issues || []).map(i =>
      `<div class="finding ${i.sev === 'high' ? 'critical' : 'warn'}"><div class="tick"></div>
        <div class="body"><div class="label">${esc(i.label)}</div>
        <div class="detail">${esc(i.detail)}</div></div></div>`).join('');

    const rows = (crawl.pages || []).map(p => `<tr>
      <td class="pth">${esc(p.path)}</td>
      <td>${p.title ? esc(p.title.slice(0,54)) : '<span class="no">none</span>'}</td>
      <td class="num">${p.description ? p.descriptionLength : '<span class="no">0</span>'}</td>
      <td class="num${p.words < 250 ? ' bad' : ''}">${p.words}</td>
      <td class="num${p.h1Count !== 1 ? ' bad' : ''}">${p.h1Count}</td>
    </tr>`).join('');

    const pg = crawl.pages || [];
    const coverage = pg.length ? `<div class="vgrid">
        ${vizSplit('Pages with a title', pg.filter(x => x.title).length, pg.length, 'have one', 'missing')}
        ${vizSplit('Pages with a meta description', pg.filter(x => x.description).length, pg.length, 'have one', 'missing')}
        ${vizSplit('Pages with one main heading', pg.filter(x => x.h1Count === 1).length, pg.length, 'correct', 'wrong')}
        ${vizSplit('Pages with enough content', pg.filter(x => x.words >= 250).length, pg.length, 'pass', 'thin')}
      </div>
      ${vizMatrix(pg)}` : '';

    siteBlock = `${coverage}
      ${issues || '<p class="clean">Nothing flagged across the pages checked.</p>'}
      <details class="fold" style="margin-top:10px"><summary>Page detail<span class="count">${crawl.pagesChecked} checked${
        crawl.pagesAvailable > crawl.pagesChecked ? ` of ${crawl.pagesAvailable}` : ''}</span></summary>
      <div class="inner"><div class="ptable"><table>
        <thead><tr><th>Page</th><th>Title</th><th class="num">Desc</th><th class="num">Words</th><th class="num">H1</th></tr></thead>
        <tbody>${rows}</tbody></table></div></div></details>`;
  } else {
    siteBlock = `<div class="pending"><span class="dot"></span>Checking the rest of the site&hellip;</div>`;
  }

  return `<div class="folds" data-sec="seo" style="margin-top:34px">
    <h3>Search engine detail</h3>

    <details class="fold" open><summary>Across the site${
      crawl && crawl.issues ? `<span class="count${crawl.issues.some(i=>i.sev==='high')?' warn':''}">${crawl.issues.length} issue${crawl.issues.length===1?'':'s'}</span>` : ''
    }</summary><div class="inner">${siteBlock}</div></details>

    <details class="fold"><summary>What this page is about${topicWarn ? '<span class="count warn">mismatch</span>' : ''}</summary>
      <div class="inner">
        <p class="topicline${topicWarn ? ' warn' : ''}">${topicLine}</p>
        <div class="chips" style="margin-top:10px">${themes}</div>
        <p class="src">Most used words on the page, ignoring navigation and common filler.</p>
        <div class="vgrid" style="margin-top:16px">
          ${vizSplit('Images with alt text', Math.max(0, (seo.imageCount||0) - (seo.imagesMissingAlt||0)),
             seo.imageCount || 0, 'described', 'missing')}
          ${vizBar('Words of content on this page', Math.min(seo.wordCount || 0, 1000), 1000,
             { right: String(seo.wordCount || 0),
               band: (seo.wordCount||0) >= 500 ? 'good' : (seo.wordCount||0) >= 250 ? 'mid' : 'bad',
               note: (seo.wordCount||0) < 250 ? 'Thin. Aim for 500 or more.' : 'Measured against a 500+ word target.' })}
        </div>
      </div></details>

    <details class="fold"><summary>Local search${
      (lo.napIssues||[]).length ? '<span class="count warn">mismatch</span>' : ''
    }</summary><div class="inner">${napWarn}<div class="grid">${localRows}</div></div></details>

    <details class="fold"><summary>Indexing and duplicates${
      (ix.noindex || ix.disallowAll || ix.wwwDuplicate === true) ? '<span class="count warn">check</span>' : ''
    }</summary><div class="inner"><div class="grid">${ixRows}</div></div></details>
  </div>`;
}

async function fetchCrawl(url, sitemapUrl){
  try {
    const res = await fetch(CRAWL_ENDPOINT, {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ url, sitemapUrl: sitemapUrl || null })
    });
    return await res.json();
  } catch { return { error:'Could not reach the crawl service.' }; }
}

/* ── PageSpeed ── */
function psiHtml(p){
  if (!p) return '';
  if (p.error) return `<div class="sect" data-sec="speed"><h3>Speed and experience, measured by Google</h3>
    <p class="pending" style="color:var(--crit)">${esc(p.error)}</p></div>`;

  const cards = [
    ['Performance', p.scores.performance], ['Accessibility', p.scores.accessibility],
    ['Best practices', p.scores.bestPractices], ['SEO', p.scores.seo]
  ].map(([l,n]) => vizGauge(n, l)).join('');

  const f = p.field;
  const fieldInner = f ? `
    <div class="grid">
      ${row('Overall verdict', esc(f.overall || '—'))}
      ${row('Largest paint (LCP)', f.lcp ? `${f.lcp.value}${f.lcp.unit} <span style="color:var(--muted);font-weight:400">${esc(f.lcp.rating)}</span>` : '—')}
      ${row('Responsiveness (INP)', f.inp ? `${f.inp.value}${f.inp.unit} <span style="color:var(--muted);font-weight:400">${esc(f.inp.rating)}</span>` : '—')}
      ${row('Layout shift (CLS)', f.cls ? `${f.cls.value} <span style="color:var(--muted);font-weight:400">${esc(f.cls.rating)}</span>` : '—')}
    </div>
    <p class="src">From the Chrome User Experience Report, based on real Chrome users over the last 28 days. This is the data that feeds Google's page experience signals.</p>` : '';

  const opps = p.opportunities || [];
  const oppInner = opps.length
    ? `<ul class="opp">${opps.map(o => {
        const save = o.savingsMs ? `${(o.savingsMs/1000).toFixed(1)}s` : `${o.savingsKb} KB`;
        return `<li><span>${esc(o.title)}</span><span class="save">saves ${esc(save)}</span></li>`;
      }).join('')}</ul>` : '';

  // The speed wins are the persuasive part, so they open by default.
  return `<div class="folds" data-sec="speed" style="margin-top:38px">
    <h3>Speed and experience, measured by Google</h3>
    <div class="vgauges" style="margin-bottom:6px">${cards}</div>
    <p class="src" style="margin-bottom:14px">Scored by Google Lighthouse on a simulated mobile device. 90 and above is good, below 50 is poor.</p>

    ${opps.length ? `<details class="fold" open><summary>Biggest speed wins<span class="count">${opps.length}</span></summary>
      <div class="inner">${oppInner}</div></details>` : ''}

    ${f ? `<details class="fold"><summary>What real visitors experienced<span class="count">${esc(f.overall || 'field data')}</span></summary>
      <div class="inner">${fieldInner}</div></details>` : ''}

    <details class="fold"><summary>Lab timings</summary><div class="inner">
      <div class="grid">
        ${row('Largest paint', esc(p.lab.lcp || '—'))}
        ${row('Layout shift', esc(p.lab.cls || '—'))}
        ${row('Blocking time', esc(p.lab.tbt || '—'))}
        ${row('First paint', esc(p.lab.fcp || '—'))}
        ${row('Speed index', esc(p.lab.speedIndex || '—'))}
      </div>
    </div></details>
  </div>`;
}

/* Runs Lighthouse from the browser. Netlify functions cap at 10s on most plans
   and Lighthouse often needs 30, so this cannot go through the server. */
async function fetchPsi(url){
  if (!PSI_KEY) return { error: 'Performance checks are not set up. Add your PageSpeed API key in app.js.' };

  const api = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed');
  api.searchParams.set('url', url);
  api.searchParams.set('strategy', 'mobile');
  ['performance','accessibility','best-practices','seo'].forEach(c => api.searchParams.append('category', c));
  api.searchParams.set('key', PSI_KEY);

  try {
    const res = await fetch(api.href, { signal: AbortSignal.timeout(90000) });
    const j = await res.json();
    if (j.error){
      const m = j.error.message || '';
      if (/API key not valid/i.test(m)) return { error: 'The PageSpeed API key is not valid. Check it is enabled in Google Cloud Console.' };
      if (/referer|referrer|blocked/i.test(m)) return { error: 'Google rejected the key for this site. Add this domain under Application restrictions.' };
      if (/quota|rate/i.test(m)) return { error: 'PageSpeed quota reached. Wait a moment and try again.' };
      if (/lighthouse|DOCUMENT_REQUEST|ERRORED/i.test(m)) return { error: 'Google could not load that page. The site may be blocking automated requests.' };
      return { error: m || 'The performance check failed.' };
    }

    const lr = j.lighthouseResult || {};
    const c  = lr.categories || {};
    const dv = k => (lr.audits && lr.audits[k] && lr.audits[k].displayValue) || null;

    return {
      scores: {
        performance: pct(c.performance && c.performance.score),
        accessibility: pct(c.accessibility && c.accessibility.score),
        bestPractices: pct(c['best-practices'] && c['best-practices'].score),
        seo: pct(c.seo && c.seo.score)
      },
      lab: { lcp:dv('largest-contentful-paint'), cls:dv('cumulative-layout-shift'),
             tbt:dv('total-blocking-time'), fcp:dv('first-contentful-paint'),
             speedIndex:dv('speed-index') },
      field: readField(j.loadingExperience) || readField(j.originLoadingExperience),
      opportunities: readOpportunities(lr.audits)
    };
  } catch (err) {
    return { error: err.name === 'TimeoutError'
      ? 'Google took too long to analyze that page.'
      : 'Could not reach the PageSpeed service: ' + (err.message || 'unknown error') };
  }
}

function readField(exp){
  if (!exp || !exp.metrics) return null;
  const m = exp.metrics;
  const pick = (key, divide, unit) => {
    const d = m[key];
    if (!d) return null;
    return { value:+(d.percentile/divide).toFixed(divide===1?0:2), unit,
             rating: d.category ? d.category.toLowerCase().replace(/_/g,' ') : '' };
  };
  return {
    overall: exp.overall_category ? exp.overall_category.toLowerCase().replace(/_/g,' ') : null,
    lcp: pick('LARGEST_CONTENTFUL_PAINT_MS',1000,'s'),
    inp: pick('INTERACTION_TO_NEXT_PAINT',1,'ms'),
    cls: pick('CUMULATIVE_LAYOUT_SHIFT_SCORE',100,'')
  };
}

function readOpportunities(audits){
  if (!audits) return [];
  const out = [];
  for (const id in audits){
    const a = audits[id];
    if (!a || a.score === null || a.score === undefined || a.score >= 0.9) continue;
    const ms = a.details && a.details.overallSavingsMs;
    const by = a.details && a.details.overallSavingsBytes;
    if (!ms && !by) continue;
    out.push({ title:a.title, savingsMs: ms?Math.round(ms):null, savingsKb: by?Math.round(by/1024):null });
  }
  return out.sort((a,b)=>(b.savingsMs||0)-(a.savingsMs||0)||(b.savingsKb||0)-(a.savingsKb||0)).slice(0,6);
}

/* ── the legal block, identical everywhere ── */
function disclaimerHtml(hasQuote){
  return `<details class="disclaimer" id="legal"><summary style="cursor:pointer;font-weight:700;font-size:.95rem">Important: please read before relying on this report</summary><div style="margin-top:10px">
    <p><strong>This is not a GoDaddy tool.</strong> This Website Health Check is an independent personal project. It was created and is operated solely by its author, who is employed by GoDaddy Inc. but who built and runs this tool on personal time, using personal resources, and outside the scope of their employment. GoDaddy Inc. and its affiliates did not create, commission, review, approve, endorse, sponsor, license or authorize this tool or this report. No statement, score, finding or recommendation here is made by, on behalf of, or attributable to GoDaddy, and nothing here should be read as a GoDaddy assessment, quote, offer, commitment or official communication. The author is not acting as a representative or agent of GoDaddy in providing this report. Any reference to GoDaddy is for identification only, and all GoDaddy trademarks and brand names remain the property of their owner.</p>
    <p><strong>The results are automated estimates, not a professional audit.</strong> This tool reads publicly available information from the address entered at a single moment in time and applies its own scoring. It is informational only. It is not a professional SEO audit, security assessment, accessibility conformance evaluation or compliance review, and it is not legal, financial, technical, regulatory or business advice. The scores and grades are the author's own weighting. They are not produced by, affiliated with or validated by Google or any other search engine, and they do not measure or forecast how any search engine will rank, index or treat a website. No guarantee is made regarding rankings, traffic, conversions or revenue.</p>
    <p><strong>Results may be incomplete or wrong.</strong> Websites that block automated requests, build content with JavaScript, sit behind a login or firewall, or change after the scan may produce misleading results. Absence of a finding does not mean absence of a problem. This report is provided "as is" and "as available", without warranty of any kind, express or implied, including any implied warranty of accuracy, completeness, merchantability, fitness for a particular purpose or non-infringement. You are solely responsible for independently verifying any finding before acting on it. To the fullest extent permitted by law, the author disclaims all liability for any loss or damage arising from use of, or reliance on, this tool or this report.</p>
    <p><strong>Permitted use.</strong> Run this tool only on websites you own or have explicit permission to test.</p>
    ${hasQuote ? `<p><strong>About the pricing shown.</strong> Any prices in this document were entered by the person who prepared it, as an indication at the time of preparation. They are not generated by this tool, are not a binding offer or contract, and do not reserve or lock any rate. Current pricing, promotional terms, contract length and renewal rates are set by GoDaddy and confirmed at checkout.</p>` : ''}
  </div></details>`;
}
