/* Scans the site in the current tab and shows what it points to.
   Deliberately skips PageSpeed: Lighthouse takes 15-30s and this popup is
   meant to be read while the customer is still talking. The full report
   button opens the site, which runs it there. */

const SITE = 'https://webauditnow.com';
const $ = s => document.querySelector(s);
const out = $('#out');

const SKIP = /^(chrome|chrome-extension|about|edge|devtools|file|view-source):/i;

function esc2(s){ return String(s ?? '').replace(/[&<>"']/g,
  c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

function fail(msg, url){
  out.innerHTML = `<div class="err">${esc2(msg)}</div>` +
    (url ? `<div class="btns"><button class="ghost" id="open">Open the full tool</button></div>` : '');
  const b = $('#open');
  if (b) b.addEventListener('click', () => chrome.tabs.create({ url: SITE }));
}

function band(n){ return n >= 80 ? 'good' : n >= 60 ? 'mid' : 'bad'; }

function verdictShort(t){
  if (t >= 90) return 'In good shape';
  if (t >= 80) return 'Solid, a few gaps';
  if (t >= 70) return 'Leaving traffic on the table';
  if (t >= 55) return 'Several issues holding it back';
  return 'Needs attention';
}

function render(d, places){
  const s = d.score;
  const suggested = matchProducts(d, null, places);
  const byCat = {};
  for (const [id, why] of Object.entries(suggested)){
    const p = PRODUCTS.find(x => x.id === id);
    if (p) (byCat[p.cat] ||= []).push([p, why]);
  }
  const ORDER = ['Email','Domains','Websites','Marketing','Security','Hosting','Commerce','Brand'];
  const cats = Object.keys(byCat).sort((a,b) =>
    (ORDER.indexOf(a)+99)%99 - (ORDER.indexOf(b)+99)%99);

  const list = cats.map(c => `<h2>${esc2(c)}</h2>` + byCat[c].map(([p, why]) =>
    `<div class="p"><span class="d"></span><span><span class="n">${esc2(p.name)}</span>
      <span class="w">${esc2(why)}</span></span></div>`).join('')).join('');

  // quick-glance facts worth saying out loud
  const t = d.tls || {}, i = d.infra || {}, b = d.brand || {}, st = d.stack || {};
  const flags = [];
  if (t.daysRemaining !== null && t.daysRemaining < 30)
    flags.push([`SSL ${t.daysRemaining < 0 ? 'expired' : t.daysRemaining + 'd left'}`, false]);
  if (d.domain && d.domain.daysToExpiry !== null && d.domain.daysToExpiry < 60)
    flags.push([`Domain ${d.domain.daysToExpiry}d`, false]);
  if (i.emailProvider) flags.push([i.emailProvider, /microsoft 365/i.test(i.emailProvider)]);
  else if (i.hasEmail === false) flags.push(['No email', false]);
  if (i.registrar) flags.push([i.registrar.replace(/,?\s*(inc|llc|ltd)\.?$/i,''), /godaddy/i.test(i.registrar)]);
  if (b.checked && b.taken.length) flags.push([`${b.taken.length} TLD taken`, false]);
  if (!st.hasAnalytics) flags.push(['No analytics', false]);
  if (places && places.found && places.reviewCount !== undefined)
    flags.push([`${places.reviewCount} reviews`, (places.reviewCount || 0) >= 25]);
  else if (places && places.found === false) flags.push(['No Google listing', false]);

  const plat = (d.platform && d.platform.primary) || null;

  out.innerHTML = `
    <div class="scorerow">
      <span class="sc ${band(s.total)}">${s.total}</span>
      <span class="sm"><b>Grade ${esc2(s.grade)}</b>${esc2(verdictShort(s.total))}</span>
      ${plat ? `<span class="plat">${esc2(plat)}</span>` : ''}
    </div>
    ${flags.length ? `<div class="flags">${flags.map(([txt, ok]) =>
      `<span class="f${ok ? ' ok' : ''}">${esc2(txt)}</span>`).join('')}</div>` : ''}
    ${list || '<h2>Nothing matched</h2><div class="p"><span><span class="w">The scan found no obvious product fit.</span></span></div>'}
    <div class="btns">
      <button id="full">Full report</button>
      <button class="ghost" id="copy">Copy pitch list</button>
    </div>
    <div class="foot">Independent tool. Not a GoDaddy product.</div>`;

  $('#full').addEventListener('click', () =>
    chrome.tabs.create({ url: `${SITE}/?url=${encodeURIComponent(d.finalUrl)}` }));

  $('#copy').addEventListener('click', async () => {
    const txt = [`${new URL(d.finalUrl).hostname} — ${s.total}/100 (${s.grade})`]
      .concat(cats.flatMap(c => byCat[c].map(([p, why]) => `• ${p.name}: ${why}`))).join('\n');
    try { await navigator.clipboard.writeText(txt); $('#copy').textContent = 'Copied'; }
    catch { $('#copy').textContent = 'Copy failed'; }
    setTimeout(() => { $('#copy').textContent = 'Copy pitch list'; }, 1600);
  });
}

(async function(){
  let tab;
  try { [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); }
  catch { return fail('Could not read the current tab.', true); }

  if (!tab || !tab.url) return fail('Could not read the current tab.', true);
  if (SKIP.test(tab.url)) return fail('Open a customer website first, then click the icon.', true);

  let host = '';
  try { host = new URL(tab.url).hostname; } catch { return fail('That tab is not a website.', true); }
  $('#host').textContent = host;

  try {
    const res = await fetch(`${SITE}/.netlify/functions/audit`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: tab.url })
    });
    const text = await res.text();
    if (!text.trim()) return fail('The scan service did not respond. Try again.', true);

    let d;
    try { d = JSON.parse(text); }
    catch { return fail('The scan service returned something unexpected.', true); }
    if (d.error) return fail(d.error, true);

    // Google listing is quick and is usually the strongest outbound hook.
    let places = null;
    try {
      const pr = await fetch(`${SITE}/.netlify/functions/places`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(d.business || {})
      });
      places = await pr.json();
      if (places && places.error) places = null;
    } catch {}

    render(d, places && places.found !== undefined ? places : null);
  } catch (e) {
    fail('Could not reach the scan service: ' + (e.message || 'unknown error'), true);
  }
})();
