/* Competitor comparison, exercised through the real page.
 *
 * Loaded as a document rather than by calling functions directly, because
 * the thing worth proving is that no scan starts on its own. The scripts
 * are inlined in the order the browser loads them so the top-level `let`
 * declarations behave as they do in production.
 *
 * Note the replacer functions in the two .replace calls below. app.js
 * contains the two characters $' which a string replacement would read as
 * a substitution pattern, silently corrupting the bundle; that produced a
 * bare "Invalid or unexpected token" the first time this was written.
 */
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const appjs = fs.readFileSync('public/app.js', 'utf8');
let html = fs.readFileSync('public/index.html', 'utf8')
  .replace('<script src="/config.js"></script>', () => '<script>window.PSI_KEY="";</script>')
  .replace('<script src="/app.js"></script>',    () => '<script>' + appjs + '</script>');
const vc = new VirtualConsole();
vc.on('jsdomError', e => console.log('SCRIPT ERROR:', e.message.split('\n')[0]));
const mine = JSON.parse(fs.readFileSync('test/sample-audit.json', 'utf8'));
const dom = new JSDOM(html, { runScripts:'dangerously', pretendToBeVisual:true,
  url:'https://webauditnow.com/', virtualConsole: vc,
  beforeParse(w){
    const store = {};
    Object.defineProperty(w, 'localStorage', { value:{
      getItem:k=>store[k]??null, setItem:(k,v)=>{store[k]=v}, removeItem:k=>{delete store[k]} }});
    w.matchMedia = q => ({ matches:false, addEventListener(){}, removeEventListener(){}, media:q });
  }});
const w = dom.window;
w.eval('author = { name:"Cole", title:"Care Guide", email:"c@x.com", phone:"", booking:"" };');
w.eval('lastAudit = ' + JSON.stringify(mine) + ';');
let fetched = [];
w.fetch = async (u, o) => { fetched.push(JSON.parse(o.body).url);
  const r = JSON.parse(JSON.stringify(mine)); r.finalUrl = 'https://rival.com/'; r.score.total = 80;
  return { ok:true, status:200, async json(){ return r; }, async text(){ return JSON.stringify(r); } }; };
let fails = 0;
const t = (l, v) => { if (!v) fails++; console.log((v ? '  ok  ' : ' FAIL ') + l); };
const err = () => (w.document.querySelector('#cmpErr') || {}).textContent || '';
(async () => {
 try {
  t('nothing is fetched before the button is pressed', fetched.length === 0);
  await w.runRival('rival.com');
  t('one request after pressing Check', fetched.length === 1);
  t('the request went to the competitor domain', fetched[0] === 'https://rival.com');
  t('the competitor was recorded', w.eval('rivals.length') === 1);
  t('the comparison table appeared', !!w.document.querySelector('table.cmpt'));
  t('the better score is marked as better',
    (w.document.querySelectorAll('td.cmpbest').length > 0));
  fetched = []; await w.runRival('rival.com');
  t('a duplicate is refused with no request',
    fetched.length === 0 && /Already in the comparison/.test(err()));
  fetched = []; await w.runRival('joesplumbing.com');
  t('the customer’s own domain is refused',
    fetched.length === 0 && /already looking at/.test(err()));
  fetched = []; await w.runRival('not a url');
  t('junk input is refused with no request', fetched.length === 0);
  fetched = []; await w.runRival('localhost');
  t('a single-label host is refused', fetched.length === 0);
  w.eval('rivals=[{host:"a.com",audit:lastAudit},{host:"b.com",audit:lastAudit},{host:"c.com",audit:lastAudit}]');
  fetched = []; await w.runRival('d.com');
  t('a fourth competitor is refused',
    fetched.length === 0 && /Three competitors/.test(err()));
  w.eval('rivals=[]'); w.renderLive(true);
  t('with no competitor the panel is just the form, no table',
    !w.document.querySelector('table.cmpt') && !!w.document.querySelector('#cmpAdd'));
  console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed');
  process.exit(fails ? 1 : 0);
 } catch (e) { console.log('THREW:', e.message); process.exit(1); }
})();
