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
  // Replacement must be a FUNCTION: app.js and the stylesheet contain $' and $&,
  // which String.replace would interpret as substitution patterns and corrupt.
  const app = fs.readFileSync(path.join(PUB, 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(PUB, 'styles.css'), 'utf8');
  return fs.readFileSync(path.join(PUB, name), 'utf8')
    // a dummy key so the PageSpeed path runs; the stub intercepts the call
    .replace('<script src="/config.js"></script>', () => '<script>window.PSI_KEY="TEST_KEY";</script>')
    .replace('<script src="/app.js"></script>',    () => '<script>' + app + '</script>')
    .replace('<link rel="stylesheet" href="/styles.css">', () => '<style>' + css + '</style>');
}

const savedRecord = JSON.parse(fs.readFileSync(path.join(__dirname,'sample-report.json'),'utf8'));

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
    // the customer page: without this it only ever rendered "Report unavailable"
    if (u.includes('/functions/report'))   return body(savedRecord);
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
    if (process.env.DEBUG_FIT){
      const fit = d.querySelector('.fit');
      console.log('        .fit prev sibling:', fit && fit.previousElementSibling
        ? fit.previousElementSibling.outerHTML.slice(0,200) : '(none)');
      console.log('        .fit opens with:', fit ? fit.outerHTML.slice(0,320) : '(no .fit)');
    }
    if (process.env.DEBUG_IDS) console.log('        ids in #report:',
      [...d.querySelectorAll('#report [id]')].map(e=>e.id).join(',') || '(none)',
      '| data-sec:', [...d.querySelectorAll('#report [data-sec]')].map(e=>e.dataset.sec).join(','));
    if (!d.querySelector('.vgauges')){
      const ps = d.getElementById('psiSlot');
      console.log('        psiSlot was:', ps ? JSON.stringify(ps.textContent.trim().slice(0,150)) : 'NO #psiSlot');
      console.log('        AbortSignal.timeout:', typeof w.AbortSignal.timeout);
    }
    check('psi gauges rendered', !!d.querySelector('.vgauges'));
    check('crawl section rendered', (r && r.textContent.includes('Across the site')));
    check('workspace nav replaces the in-report menu',
      !!d.querySelector('#wsnav button') && !d.querySelector('#report .topnav'));
    const cb = d.querySelector('.pchk');
    if (cb){ cb.checked = !cb.checked; cb.dispatchEvent(new w.Event('change')); }
    await wait(150);
    /* the rebuilt panel: search, quantities, custom lines, section toggles */
    { const search = d.getElementById('pSearch');
      search.value = 'zzzzznomatch';
      search.dispatchEvent(new w.Event('input', { bubbles:true }));
      check('search filters the catalog',
        d.getElementById('pCat').classList.contains('empty') ||
        [...d.querySelectorAll('#pCat .prow')].every(r => r.hidden));
      search.value = 'email';
      search.dispatchEvent(new w.Event('input', { bubbles:true }));
      check('search finds the email products',
        [...d.querySelectorAll('#pCat .prow')].some(r => !r.hidden));
      search.value = '';
      search.dispatchEvent(new w.Event('input', { bubbles:true }));
    }

    { // a countable product, so the quantity blanks are the ones on screen
      d.getElementById('pShowAll').dispatchEvent(new w.MouseEvent('click', { bubbles:true }));
      const row = d.querySelector('#pCat .prow[data-id="m365"]:not(.on)')
               || d.querySelector('#pCat .prow:not(.on)');
      if (row) row.dispatchEvent(new w.MouseEvent('click', { bubbles:true }));
      check('a catalog row adds a quote line', !!d.querySelector('.pline'));
      // scope to one known line: other suggested lines are countable too
      const pl = d.querySelector('.pline[data-id="m365"]') || d.querySelector('.pline');
      const qty = pl && pl.querySelector('.pl-qty');
      const price = pl && pl.querySelector('.pl-price');
      if (qty && price){
        price.value = '9.99';
        price.dispatchEvent(new w.Event('input', { bubbles:true }));
        qty.value = '3';
        qty.dispatchEvent(new w.Event('input', { bubbles:true }));
        const tot = pl.querySelector('.pl-tot');
        check('quantity multiplies the line total',
          !!tot && tot.textContent.includes('29.97'), tot && tot.textContent);
        if (process.env.DEBUG_TERM){
          const sel = pl.querySelector('.pl-term');
          console.log('        term select value:', JSON.stringify(sel && sel.value),
            '| defaultTerm:', typeof w.defaultTerm === 'function' ? w.defaultTerm('m365') : 'NOT GLOBAL');
        }
        check('term defaults to how the product is sold',
          !/term not set/i.test(d.getElementById('ptotals').textContent),
          d.getElementById('ptotals').textContent.trim());
        check('running total shown',
          d.getElementById('ptotals').textContent.includes('29.97'),
          d.getElementById('ptotals').textContent.trim());
      } else check('quantity multiplies the line total', false, 'no qty/price field');
    }

    { const cb = d.querySelector('.sectog input[value="speed"]');
      if (cb){
        cb.checked = false;
        cb.dispatchEvent(new w.Event('change', { bubbles:true }));
        const block = d.querySelector('[data-sec="speed"]');
        check('excluding a section marks it, does not delete it',
          !!block && block.classList.contains('excluded'));
        cb.checked = true;
        cb.dispatchEvent(new w.Event('change', { bubbles:true }));
        check('re-including clears the mark',
          !d.querySelector('[data-sec="speed"]').classList.contains('excluded'));
      } else check('excluding a section marks it, does not delete it', false, 'no toggle');
    }

    { // unticking a scan suggestion has to stick across the re-render
      const on = d.querySelector('#pCat .prow.on');
      if (on){
        const id = on.dataset.id;
        on.dispatchEvent(new w.MouseEvent('click', { bubbles:true }));
        const after = d.querySelector(`#pCat .prow[data-id="${id}"]`);
        check('unticking a suggested product sticks', after && !after.classList.contains('on'));
        check('and its quote line goes', !d.querySelector(`.pline[data-id="${id}"]`));
        after.dispatchEvent(new w.MouseEvent('click', { bubbles:true }));
        check('and it can be ticked back on',
          d.querySelector(`#pCat .prow[data-id="${id}"]`).classList.contains('on'));
      } else check('unticking a suggested product sticks', false, 'nothing was suggested');
    }

    { const line = d.querySelector('.pline:not([data-custom])');
      if (line){
        const id = line.dataset.id;
        line.querySelector('.pl-rm').dispatchEvent(new w.MouseEvent('click', { bubbles:true }));
        check('Remove takes the line off the quote', !d.querySelector(`.pline[data-id="${id}"]`));
      } else check('Remove takes the line off the quote', false, 'no product line');
    }

    { // the Remove check above took the line off, and nothing is auto-selected now
      const row = d.querySelector('#pCat .prow[data-id="m365"]:not(.on)');
      if (row) row.dispatchEvent(new w.MouseEvent('click', { bubbles:true }));
    }
    check('every quote line has a plan/tier box',
      [...d.querySelectorAll('.pline')].every(l => l.querySelector('.pl-tier')),
      d.querySelectorAll('.pline').length + ' lines');
    check('known plans are offered for Microsoft 365',
      !!d.querySelector('#tiers-m365 option'));
    check('domain products take the exact domains',
      !!d.querySelector('.pline[data-id="brandtlds"] .pl-detail') ||
      !d.querySelector('.pline[data-id="brandtlds"]'));

    { const btn = d.getElementById('pAddCustom');
      if (btn) btn.dispatchEvent(new w.MouseEvent('click', { bubbles:true }));
      check('custom item adds an editable row, no dialog',
        !!d.querySelector('.pline[data-custom] .pl-cname'));
      const rm = d.querySelector('.pline[data-custom] .pl-rm');
      if (rm) rm.dispatchEvent(new w.MouseEvent('click', { bubbles:true }));
      check('a quote line can be removed', !d.querySelector('.pline[data-custom]'));
    }

    check('Save and create link is in the toolbar', !!d.querySelector('#abLink #tnSave'));
    check('the toolbar control is reachable from every workspace',
      !d.getElementById('abLink').hidden);
    // the shell: four workspaces, one visible, state kept across switches
    check('four workspaces exist', !!(d.getElementById('ws-overview') &&
      d.getElementById('ws-opps') && d.getElementById('report') && d.getElementById('ws-send')));
    check('workspace nav has four entries', d.querySelectorAll('#wsnav button').length === 4,
      [...d.querySelectorAll('#wsnav button')].map(b => b.textContent.trim().split('\n')[0]).join(' | '));
    check('overview is the landing workspace', !d.getElementById('ws-overview').hidden);
    check('the pitch panel lives in Quote and send',
      !!d.querySelector('#ws-send .pitch'));
    check('the audit workspace holds the technical detail',
      !!d.querySelector('#report [data-sec="detail"]'));

    { // everything gathered is on the Full audit tab, each with its own toggle
      const want = ['fit','marketing','wins','tech','score','fixfirst','detail','seo','setup','speed'];
      const have = want.filter(k => d.querySelector('#report [data-sec="' + k + '"]'));
      check('Full audit carries every gathered section', have.length === want.length,
        'missing: ' + want.filter(k => !have.includes(k)).join(', '));
      const boxes = d.querySelectorAll('#report .secincbox');
      check('each section has an include checkbox', boxes.length >= want.length,
        boxes.length + ' checkboxes for ' + have.length + ' sections');

      const box = d.querySelector('#report [data-sec="seo"] .secincbox');
      if (box){
        box.checked = false;
        box.dispatchEvent(new w.Event('change', { bubbles:true }));
        const blk = d.querySelector('#report [data-sec="seo"]');
        check('unchecking marks the block as hidden from the customer',
          blk.classList.contains('excluded'));
        check('but the guide can still read it', !blk.hidden &&
          blk.textContent.trim().length > 50);
        check('the summary list in Quote and send follows',
          d.querySelector('.sectogbox[value="seo"]') &&
          !d.querySelector('.sectogbox[value="seo"]').checked);
        box.checked = true;
        box.dispatchEvent(new w.Event('change', { bubbles:true }));
      } else check('unchecking marks the block as hidden from the customer', false, 'no checkbox');
    }

    { // Start Here, built only from what the scan produced
      check('overview shows the glance tiles', !!d.querySelector('#ws-overview .stats .stat'));
      check('overview shows Start here cards', !!d.querySelector('#ws-overview .opp'));
      check('each card carries a talking point and a question',
        !!d.querySelector('#ws-overview .opp .opp-say') &&
        !!d.querySelector('#ws-overview .opp .opp-ask'));
      check('technology profile is on the overview', !!d.querySelector('#ws-overview .techgrid'));
    }

    { // switching must not reset anything
      const before = d.querySelectorAll('#ws-send .pline').length;
      const nav = [...d.querySelectorAll('#wsnav button')];
      nav.find(b => b.dataset.ws === 'opps').dispatchEvent(new w.MouseEvent('click', { bubbles:true }));
      check('switching shows the opportunities workspace', !d.getElementById('ws-opps').hidden);
      check('opportunities are grouped', d.querySelectorAll('#ws-opps .oppgroup').length >= 2,
        d.querySelectorAll('#ws-opps .oppgroup').length + ' groups');
      check('the whole catalogue is still reachable',
        d.querySelectorAll('#ws-opps .opp').length >= 24,
        d.querySelectorAll('#ws-opps .opp').length + ' cards');
      nav.find(b => b.dataset.ws === 'send').dispatchEvent(new w.MouseEvent('click', { bubbles:true }));
      check('the quote survived the switch',
        d.querySelectorAll('#ws-send .pline').length === before,
        before + ' lines before, ' + d.querySelectorAll('#ws-send .pline').length + ' after');
      nav.find(b => b.dataset.ws === 'overview').dispatchEvent(new w.MouseEvent('click', { bubbles:true }));
    }
    check('no prepared-by card on the guide view', !d.querySelector('.byline'));
    check('no customer booking button anywhere on the guide view',
      !d.querySelector('.cta-book'),
      [...d.querySelectorAll('.cta-book')].map(e => e.textContent.trim()).join(' | '));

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
  { const { d, w, errors } = open('report.html', 'https://webauditnow.com/r/abc12345');
    await wait(700);
    check('no errors', errors.length === 0, errors.join('; '));

    const r = d.getElementById('report');
    check('section nav built', !!d.querySelector('.crnav a'));
    check('nav lists the report sections', d.querySelectorAll('.crnav a').length >= 3,
      [...d.querySelectorAll('.crnav a')].map(a => a.textContent.trim()).join(' | '));
    check('every nav link points at a section that exists',
      [...d.querySelectorAll('.crnav a')].every(a => d.getElementById(a.getAttribute('href').slice(1))));

    // the new customer structure
    check('personalized header', !!d.querySelector('.crhead h1'));
    check('representative card with initials', !!d.querySelector('.repcard .rep-av'));
    check('executive summary before any technical term', !!d.querySelector('.crsum p'));
    check('health overview with category bars', d.querySelectorAll('.crbars .crbar').length >= 2);
    check('strengths section', !!d.querySelector('[data-sec="wins"]'));
    check('opportunity cards', !!d.querySelector('.cropp h3'));
    check('marketing section renamed for the customer',
      /Your online presence/.test(r ? r.textContent : ''));
    check('a service is named once at most across the opportunity cards',
      (() => { const names = [...d.querySelectorAll('.cropp-svc b')].map(e => e.textContent);
               return new Set(names).size === names.length; })());

    // the three-times-over problem: each product should appear once
    const txt = r ? r.textContent : '';
    // the old failure was three full copies of the same product block
    check('the product is not described three times over',
      d.querySelectorAll('.recs').length === 0 &&
      (txt.match(/A team runs the marketing month to month/g) || []).length <= 1);
    check('the duplicate recommendations block is gone', !d.querySelector('.recs'));
    check('ends with one clear action', !!d.querySelector('.crnext'));
    check('the closing action is a real destination',
      !!d.querySelector('.crnext .cta-book[href]'));
    check('technical detail is set apart', !!d.querySelector('.techhead'));
    check('no struck-through social names', !d.querySelector('.chip.off'));

    // nothing built for the guide may ever reach a customer
    check('who prepared it is on the customer page', !!d.querySelector('.repcard .rep-n'));
    check('no guide sidebar on the customer page', !d.querySelector('.secnav'));
    check('no report-link box on the customer page', !d.getElementById('snShare'));
    check('no save button in the customer menu', !d.getElementById('tnSave'));
    check('no affiliation pill in the customer masthead', !d.querySelector('.masthead .by'));
    check('the standing disclaimer is still there', !!d.querySelector('.disclaimer'));
    check('no pitch panel on the customer page', !d.querySelector('.pitch'));
    check('no email composer on the customer page', !d.querySelector('.mailer'));
    check('no save bar on the customer page', !d.getElementById('saveBtn'));

    // and calling the guide builders directly must still refuse
    w.buildSectionNav(d.getElementById('report'), 'https://example.com/r/x');
    w.showShareLink('https://example.com/r/x');
    check('guide builders refuse to run here',
      !d.querySelector('.secnav') && !d.getElementById('snShare'));
    check('no pitch entry in the customer menu',
      ![...d.querySelectorAll('.topnav .tn-m a')].some(a => a.dataset.target === 'pitch')); }

  /* ── Intelligence sections ─────────────────────────────────────────
     These are pure functions, so they are exercised directly rather than
     through a full page load. The point of each check is the honesty of
     the output as much as its presence. */
  {
    const { JSDOM } = require('jsdom');
    const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
    const w = dom.window;
    w.eval(require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'app.js'), 'utf8'));

    const trade = {
      profile:{ found:true, types:['Plumber'], name:"Joe's Plumbing", legalName:'',
        categories:[], address:'12 Main St, Las Vegas, NV', phone:'7025551234', email:'',
        areaServed:['Las Vegas'], hours:['Monday 08:00-17:00'], priceRange:'',
        locations:1, founded:'', sameAs:[] },
      conversion:{ businessKind:'trades', businessKindLabel:'Trade or home service',
        expected:['Quote or estimate request','Tappable phone number','Contact form'],
        present:['Quote or estimate request'],
        missing:['Tappable phone number','Contact form'], extras:[], score:33, note:'x' },
      stack:{ advertising:{ pixels:['Meta Pixel'], platforms:['Meta'], tagManagers:[],
        measurement:[], campaignVerified:false, verificationAvailable:false,
        whyNot:'Advertising activity cannot be confirmed automatically.',
        checkLinks:[{label:'Meta Ad Library',url:'https://www.facebook.com/ads/library/'}],
        ask:'Are you running any paid advertising at the moment?',
        pixelWithoutMeasurement:true }},
      infra:{ hasEmail:true, emailProvider:'Google Workspace', email:{
        spf:{found:true,multiple:true,all:'~'}, dmarc:{found:true,policy:'none'},
        dkim:{checked:false,note:'Not checked. A DKIM record can only be found if the selector is already known.'} }},
      seo:{}, ux:{}, tls:{}, brand:{}, social:{}, blog:{}, domain:{}
    };

    const conv = w.conversionHtml(trade);
    check('conversion section names the business kind',
      /trade or home service/i.test(conv));
    check('conversion section does not claim a generic checklist',
      !/every (website|business) (needs|should)/i.test(conv));
    check('conversion section states what it cannot see',
      /markup|may be missed/i.test(conv));

    const food = JSON.parse(JSON.stringify(trade));
    food.conversion = { businessKind:'food', businessKindLabel:'Food or drink venue',
      expected:['Menu','Business hours shown'], present:['Business hours shown'],
      missing:['Menu'], extras:[], score:50, note:'' };
    const chips = html => (html.match(/class="cchip[^"]*"[^>]*><span[^>]*>[^<]*<\/span>([^<]*)/g) || [])
      .map(x => x.replace(/.*<\/span>/, '').trim());
    check('the checklist differs by business kind',
      chips(w.conversionHtml(food)).includes('Menu') &&
      !chips(conv).includes('Menu') &&
      chips(conv).includes('Tappable phone number'),
      'trade: ' + chips(conv).join('/') + ' | food: ' + chips(w.conversionHtml(food)).join('/'));

    const ad = w.advertisingHtml(trade);
    check('advertising section never claims a campaign is running',
      !/(is|are) (currently )?running (a|an|ads|campaigns)/i.test(ad));
    check('advertising section says verification is not possible',
      /cannot be confirmed automatically/i.test(ad));
    check('advertising section links a manual check',
      /ads\/library|adstransparency/.test(ad));
    check('a pixel with no analytics is raised as a question, not a fact',
      /worth confirming rather\s+than asserting/i.test(ad));

    const em = w.emailAuthHtml(trade);
    check('DKIM is reported as not checked, not as passing',
      /not checked/i.test(em) && !/dkim[^<]*(valid|pass|ok\b)/i.test(em));
    check('a duplicate SPF record is called out',
      /more than one SPF/i.test(em));
    check('a monitor-only DMARC policy is not treated as protection',
      /monitor only/i.test(em));
    check('email section does not overclaim from a missing record',
      /not proof of a delivery problem/i.test(em));

    const hdr = w.headersHtml({ available:true, grade:'D', score:40, testsPassed:5,
      testsQuantity:12, failed:[{name:'content-security-policy'}], passed:[],
      source:'MDN HTTP Observatory', sourceUrl:'https://x',
      limits:'Grades HTTP security headers only. It does not test the server.' });
    check('a poor header grade is not presented as a breach',
      !/(hacked|compromised|breach|infected)/i.test(hdr.replace(/not .{0,40}compromised/i,'')));
    check('the header grade states what it does not cover',
      /does not test the server/i.test(hdr));
    check('an unavailable header scan says so rather than scoring zero',
      /could not be reached/i.test(w.headersHtml({ available:false,
        note:'The header scanner could not be reached.' })));

    const assess = w.assessOpportunities(trade, null, null, null);
    check('the assessment covers nine areas', assess.areas.length === 9);
    check('the assessment is not a single score', assess.score === undefined);
    check('missing data lowers coverage rather than scoring badly',
      assess.coverage <= 100 && assess.areas.some(a => a.level === 'unknown' || a.level === 'discovery'));
    check('advertising is always discovery, never asserted',
      assess.areas.find(a => a.key === 'ads').level === 'discovery');
    check('the assessment says it is separate from the health score',
      /separate from the website health score/i.test(assess.method));
    check('a duplicate SPF record reaches the email area',
      /more than one SPF/i.test(assess.areas.find(a => a.key === 'email').reasons.join(' ')));

    const oa = w.oppAssessHtml(assess);
    check('every assessment area is labelled with what was established',
      (oa.match(/class="lvl"/g) || []).length === 9);

    /* each new section must carry an include checkbox so it can be hidden */
    const host = dom.window.document.createElement('div');
    host.innerHTML = w.profileHtml(trade) + w.conversionHtml(trade) +
      w.advertisingHtml(trade) + w.emailAuthHtml(trade) + oa;
    w.injectSectionToggles(host, {});
    check('each new section can be hidden from the customer',
      host.querySelectorAll('.secinc').length === 5,
      String(host.querySelectorAll('.secinc').length) + ' of 5');

    /* the guide's own questions must not appear in customer-facing output */
    const custSections = w.conversionHtml(trade) + w.advertisingHtml(trade);
    check('internal questions are marked as such, not presented as findings',
      !/class="ask"[^>]*>(?!\s*<strong>Worth asking)/.test(custSections));
  }

  /* ── Appearance ────────────────────────────────────────────────────
     The theme is applied by an inline script in <head> so the page never
     paints the wrong one first, which means it has to be tested by loading
     the document rather than by calling a function. */
  {
    const fs2 = require('fs'), path2 = require('path');
    const { JSDOM } = require('jsdom');
    const shell = fs2.readFileSync(path2.join(__dirname, '..', 'public', 'index.html'), 'utf8');

    const boot = (prefersDark, stored) => new JSDOM(shell, {
      runScripts:'dangerously', pretendToBeVisual:true,
      beforeParse(w){
        const store = {};
        if (stored !== undefined) store['wan-theme'] = stored;
        Object.defineProperty(w, 'localStorage', { value:{
          getItem: k => (k in store ? store[k] : null),
          setItem: (k,v) => { store[k] = String(v); },
          removeItem: k => { delete store[k]; } }});
        w.matchMedia = q => ({ matches: /dark/.test(q) && prefersDark,
          addEventListener(){}, removeEventListener(){}, media:q });
        w.__store = store;
      }
    });
    const theme = d => d.window.document.documentElement.dataset.theme;
    const pref  = d => d.window.document.documentElement.dataset.themePref;

    check('a light device with no choice saved gets light', theme(boot(false)) === 'light');
    check('a dark device with no choice saved gets dark',   theme(boot(true))  === 'dark');
    check('the default is recorded as following the device', pref(boot(false)) === 'system');
    check('choosing light overrides a dark device', theme(boot(true,  'light')) === 'light');
    check('choosing dark overrides a light device', theme(boot(false, 'dark'))  === 'dark');
    check('a corrupt saved value falls back to light', theme(boot(false, 'nonsense')) === 'light');

    const d2 = boot(false);
    const hit = sel => d2.window.document.querySelector(sel)
      .dispatchEvent(new d2.window.MouseEvent('click', { bubbles:true }));
    check('the appearance control is in the app bar',
      !!d2.window.document.querySelector('.appbar .themesel'));
    check('all three options are offered',
      d2.window.document.querySelectorAll('.appbar [data-theme-set]').length === 3);
    hit('[data-theme-set="dark"]');
    check('picking dark switches the page', theme(d2) === 'dark');
    check('and the choice survives a reload', d2.window.__store['wan-theme'] === 'dark');
    hit('[data-theme-set="system"]');
    check('going back to automatic follows the device again', theme(d2) === 'light');

    /* the customer page builds its own control, so it needs its own check */
    check('the customer report offers the control too',
      /data-theme-set="dark"/.test(fs2.readFileSync(
        path2.join(__dirname, '..', 'public', 'app.js'), 'utf8')));

    /* the two things that would be wrong to theme */
    const css = fs2.readFileSync(path2.join(__dirname, '..', 'public', 'styles.css'), 'utf8');

    /* The labels were hidden below 760px, which left three small glyphs in a
       crowded bar. On a phone that is not a control anyone finds, and this
       is what "I still don't see a dark mode option" turned out to be. */
    check('the option is labelled in words at every screen width',
      !/\.themesel[^{}]*\.ts-t\s*\{[^}]*(clip-path|display:\s*none|visibility:\s*hidden)/.test(css),
      'ts-t is not visually hidden anywhere');
    check('each option says what it is',
      ['Auto','Light','Dark'].every(w =>
        new RegExp('class="ts-t">' + w + '<').test(shell)));
    check('the icons are inline SVG rather than font glyphs',
      /<span class="ts-i"><svg/.test(shell) && !/&#978[08];|&#9671;/.test(shell),
      'glyph fonts render inconsistently and sometimes not at all');

    check('printed output is forced back to light whatever the screen theme',
      /@media print\{[\s\S]{0,400}?html\[data-theme="dark"\][\s\S]{0,600}?--paper:#ffffff/.test(css));
    check('the control itself is never printed',
      /@media print\{\s*\.themesel\{display:none !important\}\s*\}/.test(css));
    check('inverted components do not reuse the text colour as a background',
      !/background(-color)?:\s*var\(--ink\)/.test(css));
    /* The real requirement is not a rule count, it is that the dark theme
       redefines tokens rather than restyling components, and that it covers
       every token. A token left out of the dark block keeps its light value,
       which is how the whole application shell stayed light the first time
       this shipped: --app-surface and friends live in a separate :root block
       further down the file and were simply missed. */
    const blocks = [...css.matchAll(/(:root|html\[data-theme="dark"\])\s*\{([^{}]*)\}/g)];
    const propsOf = body => new Set((body.match(/--[a-z0-9-]+(?=\s*:)/g) || []));
    const lightTokens = new Set();
    const darkTokens  = new Set();
    blocks.forEach(b => {
      const target = b[1] === ':root' ? lightTokens : darkTokens;
      propsOf(b[2]).forEach(t => target.add(t));
    });
    /* these carry no colour, so they have nothing to re-state in dark */
    const COLOURLESS = new Set(['--font','--r','--app-max','--shadow','--shadow-soft']);
    const uncovered = [...lightTokens].filter(t => !COLOURLESS.has(t) && !darkTokens.has(t));
    check('every colour token has a dark value', uncovered.length === 0,
      uncovered.join(', ') || 'all covered');

    /* color-scheme is allowed and wanted: it is what makes native
       scrollbars, form controls and the caret render dark. Anything else
       would mean the theme had started restyling components, which is the
       pattern this check exists to prevent. */
    const darkBodies = [...css.matchAll(/html\[data-theme="dark"\]\s*\{([^{}]*)\}/g)].map(m => m[1]);
    const strayProps = darkBodies.flatMap(b => {
      const rest = b.replace(/\/\*[\s\S]*?\*\//g, '')
                    .replace(/--[a-z0-9-]+\s*:[^;]*;?/g, '')
                    .replace(/color-scheme\s*:[^;]*;?/g, '');
      return (rest.match(/[a-z-]+(?=\s*:)/g) || []);
    });
    check('the dark theme only redefines tokens, it does not restyle components',
      strayProps.length === 0,
      strayProps.join(', ') || darkBodies.length + ' token blocks, tokens only');

    /* every token actually referenced must exist somewhere */
    /* var(--x, fallback) is fine; var(--x) with nothing to fall back on is
       not, and silently renders as no value at all. Two of these are set at
       runtime by syncMastHeight and both carry fallbacks. */
    const bare = new Set((css.match(/var\(\s*--[a-z0-9-]+\s*\)/g) || [])
      .map(x => x.replace(/var\(\s*/, '').replace(/\s*\)/, '')));
    const undefinedTokens = [...bare].filter(t => !lightTokens.has(t));
    check('no rule reads a token that is neither defined nor given a fallback',
      undefinedTokens.length === 0, undefinedTokens.join(', ') || 'none');

    /* the specific trap that shipped a half-dark page: a hardcoded white
       behind the pinned menus, which no token could reach */
    check('no opaque white is hardcoded as a background outside print',
      !/background(-color)?:\s*(rgba\(\s*255\s*,\s*255\s*,\s*255|#fff(f{3})?\b)/.test(
        css.replace(/@media\s+print\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, '')
           .replace(/(:root|html\[data-theme="dark"\])\s*\{[^{}]*\}/g, '')),
      'found: ' + (css.replace(/@media\s+print\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, '')
           .replace(/(:root|html\[data-theme="dark"\])\s*\{[^{}]*\}/g, '')
           .match(/background(-color)?:\s*(rgba\(\s*255\s*,\s*255\s*,\s*255[^;)]*\)|#fff(f{3})?\b)/g) || []).join(' '));
  }

  /* The detected-technology list read keys the audit has never returned
     (st.analytics, st.security, st.chat), so every one of those rows said
     "Not detected" however much was found, and the detected tools were not
     shown at all. Both now read stack.categories, which is what the audit
     emits. */
  {
    const { JSDOM } = require('jsdom');
    const dom5 = new JSDOM('<!doctype html><body></body>', { runScripts:'outside-only' });
    dom5.window.eval(require('fs').readFileSync(
      require('path').join(__dirname, '..', 'public', 'app.js'), 'utf8'));
    const w5 = dom5.window;
    const stacked = {
      stack:{ count:5, categories:{
        'Platform':['WordPress'], 'Analytics':['Google Analytics 4'],
        'Advertising':['Meta Pixel','TikTok Pixel'], 'Booking':['Calendly'] } },
      infra:{}, tls:{}, domain:{}, platform:{}, brand:{ checked:false }
    };
    const html5 = w5.techProfileHtml(stacked);
    check('the overview lists the technologies the audit detected',
      /Google Analytics 4/.test(html5) && /Meta Pixel/.test(html5) &&
      /TikTok Pixel/.test(html5) && /Calendly/.test(html5));
    check('and groups them by category',
      /Advertising/.test(html5) && /Booking/.test(html5));
    check('and counts them', /5 detected|4 detected/.test(html5));
    check('the platform comes from the detected stack',
      /WordPress/.test(html5));
    check('a site with no tools says so rather than showing an empty list',
      /No third-party tools were identified/.test(
        w5.techProfileHtml({ stack:{}, infra:{}, tls:{}, domain:{}, platform:{}, brand:{} })));
    check('the competitor comparison counts the same technologies',
      w5.techCount(stacked) === 5, String(w5.techCount(stacked)));
    check('nothing still reads the key the audit never emitted',
      !/byCategory/.test(require('fs').readFileSync(
        require('path').join(__dirname, '..', 'public', 'app.js'), 'utf8')));
  }

  /* ── Guide-only material must not reach the customer ──────────────
     Checked at the source rather than in the rendered page, because the
     point is that the markup is never generated, not that it is hidden. */
  {
    const fs3 = require('fs'), path3 = require('path');
    const reportSrc = fs3.readFileSync(path3.join(__dirname, '..', 'public', 'report.html'), 'utf8');
    const appSrc    = fs3.readFileSync(path3.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    const saveSrc   = fs3.readFileSync(path3.join(__dirname, '..', 'netlify', 'functions', 'save.mjs'), 'utf8');

    check('the customer page never builds the pre-call summary',
      !/\bsummaryHtml\s*\(/.test(reportSrc));
    check('the customer page never builds the competitor comparison',
      !/\bcompetitorHtml\s*\(/.test(reportSrc));
    check('the competitor audit is never sent to the server',
      !/rivals/.test(saveSrc) && !/\brivals\b/.test(reportSrc));
    check('the guide\u2019s questions are stripped from every saved record',
      /delete a\.stack\.advertising\.ask/.test(saveSrc));
    check('the assessment is rebuilt without its questions rather than trimmed',
      /o\.ask is deliberately not carried through/.test(saveSrc));
    check('guide-only sections are marked so they can also be hidden',
      /class="ovsec nocust"/.test(appSrc));

    /* the comparison is only ever started by a person */
    const shellSrc = fs3.readFileSync(path3.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const rivalCalls = (shellSrc.match(/runRival\s*\(/g) || []).length;
    check('the competitor check is called from exactly one place, a submit handler',
      rivalCalls === 2, rivalCalls + ' references (definition + submit)');
    check('nothing auto-discovers competitors',
      !/search\?q=|google\.com\/search|bing\.com\/search|serp/i.test(shellSrc + appSrc));

    /* the listing comparison must not pick a winner */
    const dom3 = new (require('jsdom').JSDOM)('<!doctype html><body></body>', { runScripts:'outside-only' });
    dom3.window.eval(appSrc);
    const w3 = dom3.window;
    const r3 = w3.localConsistency(
      { profile:{ found:true, name:'A Ltd', address:'12 Main Street, Reno, NV', phone:'(702) 555-1234' } },
      { found:true, confident:true, name:'A', address:'12 Main St, Reno, NV', phone:'702-555-1234' });
    check('a company suffix does not count as a mismatch',
      r3.fields[0].state === 'match');
    check('a street-type abbreviation does not count as a mismatch',
      r3.fields[1].state === 'match');
    check('phone formatting does not count as a mismatch',
      r3.fields[2].state === 'match');
    const r4 = w3.localConsistency(
      { profile:{ found:true, name:'A', address:'12 Main St', phone:'7025551234' } },
      { found:true, confident:true, name:'A', address:'12 Main St', phone:'7025559999' });
    check('a real mismatch is reported', r4.fields[2].state === 'differs');
    check('but it never says which source is correct',
      /cannot tell you which is correct/.test(r4.limits) &&
      !/(your|the) listing is (wrong|out of date|incorrect)/i.test(JSON.stringify(r4)));
    check('an unmatched listing is not treated as having no listing',
      /not the same as them having no listing/.test(
        w3.localConsistency({ profile:{ found:true } }, { found:false }).why));
  }

  console.log(failures ? `\n${failures} FAILED\n` : '\nall checks passed\n');
  process.exit(failures ? 1 : 0);
})();
