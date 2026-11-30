/* Renders the real popup against a real audit record, in jsdom, with the
 * chrome APIs stubbed. Catches the failure that matters most: the popup
 * throwing on a shape the audit actually produces, which in a real browser
 * shows as a blank panel with no error anywhere the guide can see.
 *
 * It does not prove the popup looks right, and it does not exercise Chrome.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT  = path.join(__dirname, '..');
const DIST  = path.join(ROOT, 'dist');
const AUDIT = JSON.parse(fs.readFileSync(
  path.join(ROOT, '..', 'test', 'sample-audit.json'), 'utf8'));
AUDIT.finalUrl = 'https://joesplumbing.com/';

let pass = 0, fail = 0;
const ok = (n, c, note) => { if (c){ pass++; console.log('  PASS  ' + n); }
  else { fail++; console.log('  FAIL  ' + n + (note ? '  ' + note : '')); } };

function boot(auditResult, settings){
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { if (!/CSS/.test(e.message)) errors.push(e.message); });

  let html = fs.readFileSync(path.join(DIST, 'popup.html'), 'utf8')
    .replace('<script src="lib/engine.js"></script>',
      () => '<script>' + fs.readFileSync(path.join(DIST,'lib','engine.js'),'utf8') + '</script>')
    .replace('<script src="popup.js"></script>',
      () => '<script>' + fs.readFileSync(path.join(DIST,'popup.js'),'utf8') + '</script>')
    .replace('<link rel="stylesheet" href="popup.css">', () => '');

  const dom = new JSDOM(html, { runScripts:'dangerously', virtualConsole:vc,
                                beforeParse(w){
    w.chrome = {
      runtime: {
        sendMessage: (msg, cb) => {
          if (msg.type === 'settings') return cb({ scanOnOpen:true, useCache:true,
            defaultTab:'overview', ...(settings || {}) });
          if (msg.type === 'audit') return cb(auditResult);
          cb({});
        },
        openOptionsPage(){}, getManifest: () => ({ version:'2.0.0' })
      },
      tabs: {
        query: (q, cb) => { const r = [{ id:1, url:'https://joesplumbing.com/',
          title:'Joe', favIconUrl:'' }];
          return cb ? cb(r) : Promise.resolve(r); },
        create(){}, update(){}
      },
      windows: { update(){} }
    };
    w.close = () => {};
  }});
  return { dom, d: dom.window.document, w: dom.window, errors };
}

const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
console.log('\npopup against a real audit record');
{
  const { d, w, errors } = boot({ state:'complete', target:'joesplumbing.com',
                                  at: Date.now(), audit: AUDIT });
  await wait(400);
  ok('renders without throwing', errors.length === 0, errors.join('; '));
  ok('shows the domain', d.getElementById('dom').textContent === 'joesplumbing.com',
     d.getElementById('dom').textContent);
  ok('reports the scan status', /Scan complete/.test(d.getElementById('stat').textContent),
     d.getElementById('stat').textContent);
  ok('overview has metric tiles', d.querySelectorAll('#pane-overview .tile').length >= 2);
  ok('the health score is labelled as ours, not Google’s',
     /WebAuditNow health/.test(d.getElementById('pane-overview').textContent));
  ok('overview lists technology', !!d.querySelector('#pane-overview .kv-r'));
  ok('technologies tab is grouped', d.querySelectorAll('#pane-tech .tg').length >= 2,
     d.querySelectorAll('#pane-tech .tg').length + ' groups');
  ok('opportunities come from the real engine',
     d.querySelectorAll('#pane-opps .oc').length > 0,
     d.querySelectorAll('#pane-opps .oc').length + ' cards');
  ok('each opportunity carries its finding',
     !!d.querySelector('#pane-opps .oc-f'));
  ok('discovery items say the scan cannot confirm them',
     !!d.querySelector('#pane-opps .oc-l'));
  ok('the handoff button is enabled once there is a result',
     d.getElementById('openFull').disabled === false);

  // switching tabs must not rescan or lose anything
  const before = d.getElementById('pane-opps').innerHTML.length;
  d.querySelector('.tabs button[data-tab="tech"]')
   .dispatchEvent(new w.MouseEvent('click', { bubbles:true }));
  ok('switching shows the other pane', !d.getElementById('pane-tech').hidden);
  ok('and keeps what was already rendered',
     d.getElementById('pane-opps').innerHTML.length === before);
}

console.log('\nunsupported page');
{
  const { d, errors } = boot({ state:'unsupported', reason:'scheme',
    message:'This is a browser page, not a website. Open a customer site and try again.' });
  await wait(300);
  ok('renders without throwing', errors.length === 0, errors.join('; '));
  ok('explains why', /browser page/.test(d.getElementById('stateD').textContent));
  ok('the handoff stays disabled', d.getElementById('openFull').disabled === true);
}

console.log('\nbackend failure');
{
  const { d, errors } = boot({ state:'failed', kind:'rate',
    message:'WebAuditNow is rate limiting requests. Wait a minute and try again.' });
  await wait(300);
  ok('renders without throwing', errors.length === 0, errors.join('; '));
  ok('names the rate limit', /Rate limited/.test(d.getElementById('stateT').textContent),
     d.getElementById('stateT').textContent);
  ok('offers a retry', d.getElementById('stateBtn').hidden === false);
}

console.log('\nan audit with almost nothing in it');
{
  const thin = { finalUrl:'https://quiet.com/', scannedAt:new Date().toISOString(),
                 score:{ total:92, grade:'A', breakdown:[], findings:[] } };
  const { d, errors } = boot({ state:'complete', target:'quiet.com', at:Date.now(), audit:thin });
  await wait(400);
  ok('renders without throwing', errors.length === 0, errors.join('; '));
  // The engine may still match on a sparse record, which is its business.
  // What matters is that nothing is shown without the engine's own reason.
  const reasons = [...d.querySelectorAll('#pane-opps .oc-f')]
    .map(e => e.textContent.replace(/^Finding/, '').trim());
  ok('no opportunity is shown without a stated finding',
     reasons.every(t => t.length > 0), JSON.stringify(reasons.slice(0, 3)));
  ok('a high score reads as a good result',
     /\b92\b/.test(d.getElementById('pane-overview').textContent));
  ok('and does not show a missing score as zero',
     !/\b0\b\s*\/\s*100/.test(d.getElementById('pane-overview').textContent));
}

console.log(fail ? `\n${fail} FAILED\n` : `\nall ${pass} checks passed\n`);
process.exit(fail ? 1 : 0);
})();
