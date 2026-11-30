/* Loads the real pages in a browser engine and drives them.
   Catches the things node --check cannot: functions lost to a bad patch,
   [hidden] overridden by CSS, and anything that throws mid-scan.
   Run: npm i -D jsdom && node test/smoke.js */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const PUB = path.join(__dirname, '..', 'public');
const audit = JSON.parse(fs.readFileSync(path.join(__dirname, 'sample-audit.json'), 'utf8'));
const places = { found:true, reviewCount:7, rating:3.6, status:'OPERATIONAL', websiteMatches:true };
const crawl = { pagesChecked:2, pagesAvailable:9, pages:[
  {path:'/',title:'Home',description:null,descriptionLength:0,words:180,h1Count:1,images:4,imagesNoAlt:3,schema:0,noindex:false},
  {path:'/about',title:'Home',description:null,descriptionLength:0,words:140,h1Count:0,images:1,imagesNoAlt:1,schema:0,noindex:false}],
  dupTitles:[], dupDescs:[], missingTitle:[], missingDesc:['/','/about'], thin:[], noH1:['/about'],
  multiH1:[], noindexed:[], issues:[{sev:'high',label:'2 pages share a title tag',detail:'x'}] };
const psi = { lighthouseResult:{ categories:{ performance:{score:0.31}, accessibility:{score:0.72},
  'best-practices':{score:0.84}, seo:{score:0.65} }, audits:{} }, loadingExperience:null };
const prospect = { checkedAt:new Date().toISOString(), name:"Joe's Plumbing", city:'Las Vegas, NV',
  ownsDomain:false, domain:null, domainResolves:null, hasEmail:false, mxHosts:[], emailProvider:null,
  suggestions:[{name:'joesplumbing.com',available:true},{name:'joesplumbing.net',available:true}],
  anyAvailable:true, note:null };

function page(name){
  return fs.readFileSync(path.join(PUB, name), 'utf8')
    // a dummy key so the PageSpeed path runs; the stub intercepts the call
    .replace('<script src="/config.js"></script>', '<script>window.PSI_KEY="TEST_KEY";</script>')
    .replace('<script src="/app.js"></script>',    '<script>' + fs.readFileSync(path.join(PUB,'app.js'),'utf8')    + '</script>')
    .replace('<link rel="stylesheet" href="/styles.css">', '<style>' + fs.readFileSync(path.join(PUB,'styles.css'),'utf8') + '</style>');
}

function stubFetch(){
  return (url, opt) => {
    const u = String(url);
    const body = o => Promise.resolve({ ok:true, status:200,
      text:()=>Promise.resolve(JSON.stringify(o)), json:()=>Promise.resolve(o) });
    if (u.includes('/functions/audit'))    return body(audit);
    if (u.includes('/functions/places'))   return body(places);
    if (u.includes('/functions/crawl'))    return body(crawl);
    if (u.includes('/functions/prospect')) return body(prospect);
    if (u.includes('/functions/save'))     return body({ id:'abc12345', savedAt:new Date().toISOString() });
    if (u.includes('pagespeedonline'))     return body(psi);
    return body({});
  };
}

function open(name, url, who){
  const errors = [];
  const dom = new JSDOM(page(name), { runScripts:'dangerously', pretendToBeVisual:true, url,
    beforeParse(w){
      w.addEventListener('error', e => errors.push((e.error && e.error.message) || e.message));
      w.fetch = stubFetch();
      if (!w.AbortSignal.timeout) w.AbortSignal.timeout = () => new w.AbortController().signal;
      if (who) w.localStorage.setItem('whc.author', JSON.stringify(who));
    }});
  return { dom, errors, d: dom.window.document, w: dom.window };
}

const wait = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, extra) => {
  if (!ok) failures++;
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (extra ? '  ' + extra : ''));
};

(async () => {
  const who = { name:'Athena Kavis', title:'Care Guide', email:'a@godaddy.com',
                phone:'(480) 555-0123', booking:'calendly.com/a' };

  /* 1. signed out: the sign-in screen must appear */
  console.log('\nindex.html, signed out');
  { const { d, errors } = open('index.html', 'https://webauditnow.com/');
    await wait(400);
    check('no boot errors', errors.length === 0, errors.join('; '));
    const g = d.getElementById('gate');
    check('sign-in screen visible', g && !g.hasAttribute('hidden'));
    check('title field present', !!d.getElementById('ti'));
    check('scheduling field present', !!d.getElementById('bk')); }

  /* 2. signed in: nothing hidden should be laid out */
  console.log('\nindex.html, signed in');
  const ctx = open('index.html', 'https://webauditnow.com/', who);
  await wait(400);
  { const { d, w, errors } = ctx;
    check('no boot errors', errors.length === 0, errors.join('; '));
    const t = d.getElementById('tool');
    check('tool visible', t && !t.hasAttribute('hidden'));
    for (const sel of ['form[name="tool-feedback"]', '#pform', '#gate']){
      const el = d.querySelector(sel);
      const disp = el ? w.getComputedStyle(el).display : 'missing';
      check('hidden: ' + sel, disp === 'none', 'display=' + disp);
    }
    check('feedback button present', !!d.getElementById('fbOpen')); }

  /* 3. a full scan, which is where a missing function shows up */
  console.log('\nrunning a scan');
  { const { d, w, errors } = ctx;
    d.getElementById('url').value = 'joesplumbing.com';
    d.getElementById('form').dispatchEvent(new w.Event('submit', { bubbles:true, cancelable:true }));
    await wait(1200);
    check('no errors during scan', errors.length === 0, errors.join('; '));
    const errBox = d.getElementById('error');
    check('no error shown to the user', !errBox.classList.contains('on'), errBox.textContent.trim());
    const r = d.getElementById('report');
    check('report rendered', r && r.classList.contains('on'));
    check('pitch panel built', !!d.getElementById('pitchCount'));
    check('quote rendered', !!d.querySelector('.quote, #quoteSlot'));
    check('email composer built', !!d.getElementById('mBody'));
    if (!d.querySelector('.vgauges')){
      const ps = d.getElementById('psiSlot');
      console.log('        psiSlot was:', ps ? JSON.stringify(ps.textContent.trim().slice(0,150)) : 'NO #psiSlot');
      console.log('        AbortSignal.timeout:', typeof w.AbortSignal.timeout);
    }
    check('psi gauges rendered', !!d.querySelector('.vgauges'));
    check('crawl section rendered', (r && r.textContent.includes('Across the site')));
    check('section nav built', !!d.querySelector('.secnav'));
    const cb = d.querySelector('.pchk');
    if (cb){ cb.checked = !cb.checked; cb.dispatchEvent(new w.Event('change')); }
    await wait(150);
    check('ticking a product does not throw', errors.length === 0, errors.join('; ')); }

  /* 4. the no-website path */
  console.log('\nno-website flow');
  { const { d, w, errors } = open('index.html', 'https://webauditnow.com/', who);
    await wait(400);
    d.getElementById('noSiteToggle').dispatchEvent(new w.Event('click'));
    const pf = d.getElementById('pform');
    check('prospect form shown on toggle', pf && !pf.hasAttribute('hidden'));
    d.getElementById('pName').value = "Joe's Plumbing";
    d.getElementById('pform').dispatchEvent(new w.Event('submit', { bubbles:true, cancelable:true }));
    await wait(900);
    check('no errors building a proposal', errors.length === 0, errors.join('; '));
    const eb = d.getElementById('error');
    check('no error shown to the user', !eb.classList.contains('on'), eb.textContent.trim());
    const r = d.getElementById('report');
    if (!(r && r.textContent.includes('has no website')))
      console.log('        report text was:', r ? JSON.stringify(r.textContent.trim().slice(0,160)) : 'NO #report');
    check('prospect report rendered', r && r.textContent.includes('has no website')); }

  /* 5. the customer-facing page */
  console.log('\nreport.html');
  { const { d, errors } = open('report.html', 'https://webauditnow.com/r/abc12345');
    await wait(500);
    check('no errors', errors.length === 0, errors.join('; ')); }

  console.log(failures ? `\n${failures} FAILED\n` : '\nall checks passed\n');
  process.exit(failures ? 1 : 0);
})();
