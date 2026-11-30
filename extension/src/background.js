/* Service worker: owns scanning, caching and the badge.
 *
 * MV3 workers are stopped whenever Chrome feels like it, so nothing lives in
 * memory across calls. State goes to chrome.storage. The one exception is the
 * in-flight map, which exists only to collapse duplicate requests inside a
 * single worker lifetime; if the worker dies mid-scan the fetch dies with it
 * and the next open starts again, which is correct rather than unfortunate.
 */
import { classifyUrl, normalizeTarget, scanUrl } from './lib/target.js';

const API = 'https://webauditnow.com';
const AUDIT = API + '/.netlify/functions/audit';
const CACHE_PREFIX = 'audit:';
const DEFAULT_TTL_MIN = 60;

const inflight = new Map();

/* ── settings ───────────────────────────────────────────────────────── */
const DEFAULTS = {
  scanOnOpen: true,
  useCache: true,
  defaultTab: 'overview',
  ttlMinutes: DEFAULT_TTL_MIN,
  showBadge: true
};

export async function getSettings(){
  const got = await chrome.storage.local.get('settings');
  return { ...DEFAULTS, ...(got.settings || {}) };
}

/* ── cache ──────────────────────────────────────────────────────────── */
async function readCache(target){
  const key = CACHE_PREFIX + target;
  const got = await chrome.storage.local.get(key);
  const rec = got[key];
  if (!rec) return null;
  const { ttlMinutes } = await getSettings();
  const age = Date.now() - rec.at;
  if (age > ttlMinutes * 60_000) return null;
  return rec;
}

async function writeCache(target, audit){
  await chrome.storage.local.set({
    [CACHE_PREFIX + target]: { at: Date.now(), target, audit }
  });
}

export async function clearCache(){
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter(k => k.startsWith(CACHE_PREFIX));
  if (keys.length) await chrome.storage.local.remove(keys);
  return keys.length;
}

/* ── badge ──────────────────────────────────────────────────────────── */
/* Only ever set for the tab the result belongs to, so a count can never be
 * read against the wrong site. */
async function setBadge(tabId, count){
  const { showBadge } = await getSettings();
  const text = (showBadge && count > 0) ? String(count) : '';
  try {
    await chrome.action.setBadgeText({ tabId, text });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#007F78' });
  } catch { /* the tab may have gone */ }
}

/* Leaving a site must clear its badge, or the number follows the user. */
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.url) chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
});

/* ── scanning ───────────────────────────────────────────────────────── */
async function runAudit(url){
  const res = await fetch(AUDIT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url })
  });
  const text = await res.text();
  if (res.status === 429)
    throw Object.assign(new Error('WebAuditNow is rate limiting requests. Wait a minute and try again.'),
      { kind:'rate' });
  if (!text.trim())
    throw Object.assign(new Error('WebAuditNow did not respond. It may be busy; try again.'),
      { kind:'empty' });
  let data;
  try { data = JSON.parse(text); }
  catch { throw Object.assign(new Error('WebAuditNow returned something unreadable.'), { kind:'parse' }); }
  if (data.error) throw Object.assign(new Error(data.error), { kind:'backend' });
  return data;
}

/* The one entry point the popup uses. Returns a status object every time
 * rather than throwing, so the popup always has something to render. */
export async function getAudit({ rawUrl, force = false, tabId = null }){
  const cls = classifyUrl(rawUrl);
  if (!cls.ok) return { state:'unsupported', reason: cls.reason, message: cls.message };

  const target = normalizeTarget(rawUrl);
  const url = scanUrl(rawUrl);
  const { useCache } = await getSettings();

  if (!force && useCache){
    const hit = await readCache(target);
    if (hit){
      if (tabId) setBadge(tabId, countOpportunities(hit.audit));
      return { state:'cached', target, at: hit.at, audit: hit.audit };
    }
  }

  if (inflight.has(target)){
    try { const audit = await inflight.get(target);
          return { state:'complete', target, at: Date.now(), audit }; }
    catch (e) { return { state:'failed', target, message: e.message, kind: e.kind }; }
  }

  const p = runAudit(url);
  inflight.set(target, p);
  try {
    const audit = await p;
    await writeCache(target, audit);
    if (tabId) setBadge(tabId, countOpportunities(audit));
    return { state:'complete', target, at: Date.now(), audit };
  } catch (e) {
    return { state:'failed', target, message: e.message, kind: e.kind };
  } finally {
    inflight.delete(target);
  }
}

/* Counts only findings the audit itself marked critical. The badge must not
 * invent a number, and must not count "info" notes as problems. */
export function countOpportunities(audit){
  const f = (audit && audit.score && audit.score.findings) || [];
  return f.filter(x => x.severity === 'critical').length;
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    try {
      if (msg.type === 'audit')    reply(await getAudit(msg));
      else if (msg.type === 'clearCache') reply({ cleared: await clearCache() });
      else if (msg.type === 'settings')   reply(await getSettings());
      else reply({ error: 'Unknown request.' });
    } catch (e) {
      reply({ state:'failed', message: e.message || 'Something went wrong.' });
    }
  })();
  return true;            // keeps the channel open for the async reply
});
