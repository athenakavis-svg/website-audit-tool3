/* Popup. Renders whatever the service worker already knows, asks it to scan
 * when told to, and never scans on its own.
 *
 * The recommendation rules are not reimplemented here: lib/engine.js is the
 * application's own app.js, so PRODUCTS, TALK, matchProducts and oppGroupOf
 * are the same code that runs in the full tool. The build fails if the two
 * ever differ.
 */
(function(){
'use strict';

const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s)
  .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
  .replace(/"/g,'&quot;').replace(/'/g,'&#39;');

let current = null;          // { target, audit, state, at }
let tabInfo = null;          // { id, url }
let settings = { defaultTab:'overview', scanOnOpen:true };

/* ── chrome plumbing ─────────────────────────────────────────────── */
const send = msg => new Promise(res => chrome.runtime.sendMessage(msg, res));

async function activeTab(){
  const [t] = await chrome.tabs.query({ active:true, currentWindow:true });
  return t ? { id:t.id, url:t.url || '', title:t.title || '', favIconUrl:t.favIconUrl || '' } : null;
}

/* ── status line ─────────────────────────────────────────────────── */
const STATUS = {
  idle:     'Ready to scan',
  scanning: 'Checking website…',
  cached:   'Cached results',
  complete: 'Scan complete',
  failed:   'Scan failed',
  unsupported: 'Not a website'
};

function setStatus(state, at){
  $('#stat').textContent = STATUS[state] || state;
  $('#stat').className = 'hd-stat s-' + state;
  if ((state === 'cached' || state === 'complete') && at){
    const mins = Math.round((Date.now() - at) / 60000);
    $('#stat').textContent = STATUS[state] +
      (mins < 1 ? ', just now' : mins < 60 ? `, ${mins} min ago` : `, ${Math.round(mins/60)} h ago`);
  }
}

function showState(title, detail, btnLabel, btnFn){
  $('#state').hidden = false;
  document.querySelectorAll('.pane').forEach(p => p.hidden = true);
  $('#stateT').textContent = title;
  $('#stateD').textContent = detail || '';
  const b = $('#stateBtn');
  if (btnLabel){ b.hidden = false; b.textContent = btnLabel; b.onclick = btnFn; }
  else b.hidden = true;
}

function showPanes(){
  $('#state').hidden = true;
  const want = $('.tabs button.sel').dataset.tab;
  document.querySelectorAll('.pane').forEach(p =>
    p.hidden = (p.id !== 'pane-' + want));
}

/* ── derived views ───────────────────────────────────────────────── */
function metricTiles(a){
  const s = a.score || {};
  const t = [];
  if (typeof s.total === 'number')
    t.push({ v:`${s.total}`, s:'/100', l:'WebAuditNow health', n:`Grade ${s.grade}`,
             tone: s.total >= 80 ? 'good' : s.total >= 60 ? 'mid' : 'bad' });
  const p = a.places || null;
  if (p && p.found && p.rating)
    t.push({ v:String(p.rating), l:'Google rating',
             n: p.reviews ? `${p.reviews} reviews` : 'Reviews unavailable',
             tone: p.rating >= 4.5 ? 'good' : p.rating >= 3.5 ? 'mid' : 'bad' });
  const crit = ((s.findings) || []).filter(f => f.severity === 'critical').length;
  t.push({ v:String(crit), l:'Confirmed issues', n:'Marked critical by the scan',
           tone: crit === 0 ? 'good' : crit > 3 ? 'bad' : 'mid' });
  const dom = a.domain || {};
  if (dom.ageYears != null)
    t.push({ v:String(dom.ageYears), l:'Domain age', n:'years registered' });
  return t;
}

function overviewHtml(a, sug){
  const tiles = metricTiles(a);
  const top = Object.keys(sug).slice(0, 3).map(id => {
    const p = PRODUCTS.find(x => x.id === id);
    return p ? { p, why: sug[id] } : null;
  }).filter(Boolean);

  const inf = a.infra || {}, tls = a.tls || {}, pl = a.platform || {}, dm = a.domain || {};
  const rows = [
    ['Platform', (pl.detected && pl.detected.join(', ')) || pl.primary],
    ['Hosting', inf.hostingProvider || inf.networkOwner],
    ['Registrar', dm.registrar || inf.registrar],
    ['Email', inf.emailProvider || (inf.hasEmail ? 'Mail server present' : null)],
    ['SSL', tls.checked ? (tls.valid
        ? `Valid${tls.daysRemaining != null ? `, ${tls.daysRemaining}d left` : ''}`
        : (tls.problem || 'Not valid')) : null],
    ['CDN', inf.cdn]
  ];

  const wins = [];
  ((a.score && a.score.breakdown) || []).forEach(b => {
    if (b.score / b.max >= 0.85) wins.push(`${b.area}: ${b.score}/${b.max}`);
  });
  if (tls.checked && tls.valid) wins.push('Valid SSL certificate');
  if (a.ux && a.ux.mobileReady) wins.push('Mobile viewport set');
  if (a.seo && a.seo.title && a.seo.description) wins.push('Page metadata complete');

  return `
  <div class="tiles">${tiles.map(t => `
    <div class="tile ${t.tone || ''}">
      <span class="tile-v">${esc(t.v)}${t.s ? `<i>${esc(t.s)}</i>` : ''}</span>
      <span class="tile-l">${esc(t.l)}</span>
      ${t.n ? `<span class="tile-n">${esc(t.n)}</span>` : ''}
    </div>`).join('')}</div>
  <p class="hint">The health score is ours. Google Lighthouse figures are in the full
     application, which has the key for them.</p>

  <h3>Top opportunities</h3>
  ${top.length ? `<div class="rows">${top.map(({p, why}) => `
    <button type="button" class="row" data-goopp="${esc(p.id)}">
      <span class="row-m"><b>${esc(p.name)}</b><span>${esc(why)}</span></span>
      <span class="row-c">${esc(oppGroupLabel(p.id))}</span>
    </button>`).join('')}</div>`
   : `<p class="empty">Nothing matched automatically. That is a result, not a gap:
      this site may simply be in good order.</p>`}

  <h3>Technology at a glance</h3>
  <div class="kv">${rows.map(([k, v]) => `
    <div class="kv-r${v ? '' : ' none'}"><span>${esc(k)}</span>
      <b>${v ? esc(String(v)) : 'Not detected'}</b></div>`).join('')}</div>

  ${wins.length ? `<h3>What is working well</h3>
  <ul class="wins">${wins.slice(0,5).map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}`;
}

function oppGroupLabel(id){
  const k = typeof oppGroupOf === 'function' ? oppGroupOf(id) : 'optional';
  return { confirmed:'Confirmed', growth:'Growth', discovery:'Ask about it', optional:'Optional' }[k] || 'Optional';
}

function techHtml(a){
  const inf = a.infra || {}, tls = a.tls || {}, st = a.stack || {},
        pl = a.platform || {}, dm = a.domain || {}, br = a.brand || {}, soc = a.social || {};
  const G = [];
  const g = (name, items) => {
    const live = items.filter(i => i[1]);
    if (live.length) G.push([name, live]);
  };

  g('Website and CMS', [
    ['Platform', (pl.detected && pl.detected.join(', ')) || pl.primary],
    ['Store', st.hasStore ? ((st.ecommerce || []).join(', ') || 'Detected') : null]
  ]);
  g('Hosting and infrastructure', [
    ['Hosting', inf.hostingProvider], ['Network', inf.networkOwner],
    ['CDN or proxy', inf.cdn], ['DNS', inf.dnsProvider],
    ['Nameservers', (inf.nameservers || []).slice(0,2).join(', ')]
  ]);
  g('Domain', [
    ['Registrar', dm.registrar], ['Registered', dm.created],
    ['Expires', dm.expires], ['Age', dm.ageYears != null ? dm.ageYears + ' years' : null],
    ['Matching extensions', br.checked
      ? `${br.owned.length} owned, ${br.taken.length} taken, ${br.available.length} available` : null]
  ]);
  g('Professional email', [
    ['Provider', inf.emailProvider],
    ['Mail servers', (inf.mxHosts || []).slice(0,2).join(', ')]
  ]);
  g('Security', [
    ['Certificate', tls.checked ? (tls.valid ? 'Valid' : (tls.problem || 'Not valid')) : null],
    ['Issuer', tls.issuerOrg], ['Expires in', tls.daysRemaining != null ? tls.daysRemaining + ' days' : null],
    ['Protocol', tls.protocol], ['Security tools', (st.security || []).join(', ')]
  ]);
  g('Analytics and marketing', [
    ['Analytics', (st.analytics || []).join(', ')],
    ['Marketing', (st.marketing || []).join(', ')],
    ['Social links', (soc.platforms || []).join(', ')]
  ]);
  g('Business functionality', [
    ['Booking', st.booking ? ((st.bookingTools || []).join(', ') || 'Detected') : null],
    ['Chat', (st.chat || []).join(', ')],
    ['Contact form', a.ux && a.ux.forms > 0 ? `${a.ux.forms} on the homepage` : null]
  ]);

  if (!G.length) return `<p class="empty">The scan did not identify any technology on this
    site. That can happen with heavily scripted pages; it does not mean nothing is there.</p>`;

  return G.map(([name, items]) => `
    <section class="tg">
      <h3>${esc(name)}</h3>
      <div class="kv">${items.map(([k, v]) =>
        `<div class="kv-r"><span>${esc(k)}</span><b>${esc(String(v))}</b></div>`).join('')}</div>
    </section>`).join('') +
    `<p class="hint">Only what the scan could confirm is listed. A tool that is not shown
      may still be in use: absence here is not proof of absence.</p>`;
}

function oppsHtml(a, sug){
  const ids = Object.keys(sug);
  if (!ids.length) return `<p class="empty">Nothing was triggered on this site. Worth saying
    so on the call: it is a good sign, not an empty result.</p>`;

  const GROUPS = [['confirmed','Confirmed issues'], ['growth','Growth opportunities'],
                  ['discovery','Worth asking about'], ['optional','Optional extras']];
  const bucket = {};
  ids.forEach(id => { const k = oppGroupOf(id); (bucket[k] = bucket[k] || []).push(id); });

  return GROUPS.map(([k, label]) => {
    const list = bucket[k] || [];
    if (!list.length) return '';
    return `<section class="og"><h3>${esc(label)}<span>${list.length}</span></h3>
      ${list.map(id => {
        const p = PRODUCTS.find(x => x.id === id);
        if (!p) return '';
        const t = (typeof TALK === 'object' && TALK[id]) || {};
        return `<details class="oc">
          <summary><b>${esc(p.name)}</b><span>${esc(p.cat)}</span></summary>
          <div class="oc-b">
            <p class="oc-f"><em>Finding</em> ${esc(sug[id])}</p>
            ${k === 'discovery' ? `<p class="oc-l">The scan cannot confirm this on its own.
              Treat it as a question, not a finding.</p>` : ''}
            ${t.say ? `<p><em>What to say</em> ${esc(t.say)}</p>` : ''}
            ${t.ask ? `<p class="oc-a"><em>Ask</em> ${esc(t.ask)}</p>` : ''}
            <button type="button" class="oc-go" data-goopp="${esc(id)}">View full evidence</button>
          </div>
        </details>`;
      }).join('')}
    </section>`;
  }).join('');
}

/* ── render ──────────────────────────────────────────────────────── */
function render(){
  if (!current || !current.audit) return;
  const a = current.audit;
  const sug = (typeof matchProducts === 'function') ? matchProducts(a, null, null) : {};

  $('#pane-overview').innerHTML = overviewHtml(a, sug);
  $('#pane-tech').innerHTML     = techHtml(a);
  $('#pane-opps').innerHTML     = oppsHtml(a, sug);

  const n = Object.keys(sug).length;
  $('#oppN').textContent = n || '';
  $('#openFull').disabled = false;
  showPanes();

  document.querySelectorAll('[data-goopp]').forEach(el =>
    el.addEventListener('click', () => openFull()));
}

/* ── the handoff ─────────────────────────────────────────────────── */
/* Only the public website target crosses over. No audit payload, no
 * representative details, no report id. The application then uses its own
 * cache or rescans, and says which it did. */
function openFull(){
  if (!current || !current.target) return;
  const url = 'https://webauditnow.com/?url=' + encodeURIComponent(current.target) + '&from=ext';
  chrome.tabs.query({ url: 'https://webauditnow.com/*' }, tabs => {
    if (tabs && tabs.length){
      chrome.tabs.update(tabs[0].id, { url, active:true });
      chrome.windows.update(tabs[0].windowId, { focused:true });
    } else {
      chrome.tabs.create({ url });
    }
    window.close();
  });
}

/* ── scan flow ───────────────────────────────────────────────────── */
async function load(force){
  if (!tabInfo){ showState('No tab open', 'Open a customer website and try again.'); return; }

  setStatus('scanning');
  showState(force ? 'Rescanning…' : 'Checking website…',
            'Reading the page the way a search engine does.');

  const res = await send({ type:'audit', rawUrl: tabInfo.url, force: !!force, tabId: tabInfo.id });

  if (!res){ setStatus('failed'); showState('No response', 'The extension could not reach its background worker. Reopen the popup.'); return; }

  if (res.state === 'unsupported'){
    setStatus('unsupported');
    showState('Nothing to audit here', res.message);
    $('#openFull').disabled = true;
    return;
  }
  if (res.state === 'failed'){
    setStatus('failed');
    showState(res.kind === 'rate' ? 'Rate limited' : 'That scan did not finish',
      res.message, 'Try again', () => load(true));
    return;
  }

  current = res;
  setStatus(res.state, res.at);
  render();
}

/* ── boot ────────────────────────────────────────────────────────── */
(async function init(){
  settings = await send({ type:'settings' }) || settings;

  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('sel', x === b));
    if (current && current.audit) showPanes();     // switching never rescans
  }));
  const pre = document.querySelector(`.tabs button[data-tab="${settings.defaultTab}"]`);
  if (pre){ document.querySelectorAll('.tabs button').forEach(x => x.classList.remove('sel'));
            pre.classList.add('sel'); }

  $('#settings').addEventListener('click', () => chrome.runtime.openOptionsPage());
  $('#rescan').addEventListener('click', () => load(true));
  $('#openFull').addEventListener('click', openFull);

  tabInfo = await activeTab();
  if (tabInfo){
    const host = (() => { try { return new URL(tabInfo.url).hostname.replace(/^www\./,''); }
                          catch { return ''; } })();
    $('#dom').textContent = host || 'No site open';
    // the tab's own favicon, supplied by Chrome; no third-party favicon service
    if (tabInfo.favIconUrl && /^https:/.test(tabInfo.favIconUrl)){
      const img = new Image();
      img.src = tabInfo.favIconUrl; img.alt = '';
      img.onerror = () => { $('#fav').textContent = (host[0] || '?').toUpperCase(); };
      $('#fav').appendChild(img);
    } else {
      $('#fav').textContent = (host[0] || '?').toUpperCase();
    }
  }

  if (settings.scanOnOpen) load(false);
  else showState('Ready when you are', 'Press the refresh icon to audit this site.',
                 'Scan this site', () => load(false));
})();

})();
