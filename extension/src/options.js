/* Settings. Everything lives in chrome.storage.local; the representative
   profile is deliberately not duplicated here. */
const DEFAULTS = { scanOnOpen:true, useCache:true, defaultTab:'overview',
                   ttlMinutes:60, showBadge:true };
const BOOLS = ['scanOnOpen','useCache','showBadge'];
const PICKS = ['defaultTab','ttlMinutes'];

async function load(){
  const { settings } = await chrome.storage.local.get('settings');
  const s = { ...DEFAULTS, ...(settings || {}) };
  BOOLS.forEach(k => { document.getElementById(k).checked = !!s[k]; });
  PICKS.forEach(k => { document.getElementById(k).value = String(s[k]); });
  document.getElementById('ver').textContent =
    'Version ' + chrome.runtime.getManifest().version;
  countCache();
}

async function save(){
  const s = {};
  BOOLS.forEach(k => { s[k] = document.getElementById(k).checked; });
  PICKS.forEach(k => {
    const v = document.getElementById(k).value;
    s[k] = /^\d+$/.test(v) ? parseInt(v, 10) : v;
  });
  await chrome.storage.local.set({ settings: s });
}

async function countCache(){
  const all = await chrome.storage.local.get(null);
  const n = Object.keys(all).filter(k => k.startsWith('audit:')).length;
  document.getElementById('cacheNote').textContent = n
    ? `${n} site${n === 1 ? '' : 's'} cached in this browser.`
    : 'Nothing cached.';
}

document.addEventListener('change', e => {
  if (e.target.matches('input,select')) save();
});
document.getElementById('clear').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type:'clearCache' });
  countCache();
});
load();
