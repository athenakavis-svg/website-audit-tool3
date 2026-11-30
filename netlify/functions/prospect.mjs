// prospect — build what we can when there is no website to scan.
// Works from a business name, optionally a town and a domain they already own.
// Everything here is free: RDAP for registration, DNS for email and whether a
// domain resolves at all, and RDAP again for which matching extensions are free.

import dns from 'node:dns/promises';
import net from 'node:net';

const UA = 'QuixSiteAudit/1.0 (+site audit tool; respects robots)';
const BUDGET_MS = 8000;
let DEADLINE = Infinity;
const msLeft = () => DEADLINE - Date.now();
const outOfTime = () => msLeft() <= 300;

const hits = new Map();
function rateLimited(ip){
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < 60_000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 500){
    for (const [k,v] of hits) if (!v.some(t => now - t < 60_000)) hits.delete(k);
  }
  return list.length > 6;
}

const json = (status, obj) => new Response(JSON.stringify(obj), {
  status,
  headers:{ 'Content-Type':'application/json','Access-Control-Allow-Origin':'*',
            'Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'POST, OPTIONS' }
});

function isPrivateIp(ip){
  if (net.isIPv4(ip)){
    const p = ip.split('.').map(Number);
    return p[0]===10||p[0]===127||p[0]===0||(p[0]===169&&p[1]===254)
      ||(p[0]===172&&p[1]>=16&&p[1]<=31)||(p[0]===192&&p[1]===168)
      ||(p[0]===100&&p[1]>=64&&p[1]<=127)||p[0]>=224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateIp(v.replace('::ffff:',''));
  return v==='::1'||v==='::'||v.startsWith('fc')||v.startsWith('fd')||v.startsWith('fe80');
}

/* "Joe's Plumbing & Heating, LLC" -> "joesplumbingheating" */
/* A couple of shorter forms, because the exact string is often taken. */
function nameWords(name){
  return String(name).toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['\u2019]/g, '')                       // joe's -> joes, not joe + s
    .replace(/\b(llc|l\.l\.c|inc|ltd|co|corp|corporation|company|the)\b/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function nameVariants(name){
  const words = nameWords(name);
  const meaty = words.filter(w => !['and','of','for','at','on'].includes(w));
  const out = new Set();

  const full = words.join('');
  if (full) out.add(full.slice(0, 40));
  if (meaty.length >= 2) out.add(meaty.slice(0, 2).join('').slice(0, 40));
  if (meaty.length >= 3) out.add((meaty[0] + meaty[meaty.length - 1]).slice(0, 40));

  return [...out].filter(s => s.length >= 4).slice(0, 3);
}

const TLDS = ['com','net','org','co','biz','us','shop','online'];

async function rdapDomain(name){
  if (outOfTime()) return null;
  try {
    const res = await fetch(`https://rdap.org/domain/${encodeURIComponent(name)}`, {
      redirect:'follow', headers:{ 'User-Agent':UA, 'Accept':'application/rdap+json' },
      signal: AbortSignal.timeout(Math.min(3000, Math.max(400, msLeft())))
    });
    if (res.status === 404) return { name, available:true };
    if (!res.ok) return null;
    const j = await res.json();
    const out = { name, available:false, registrar:null, created:null, expires:null };
    for (const e of (j.events || [])){
      if (/registration/i.test(e.eventAction)) out.created = e.eventDate;
      if (/expiration/i.test(e.eventAction)) out.expires = e.eventDate;
    }
    for (const ent of (j.entities || [])){
      const roles = (ent.roles || []).map(r => r.toLowerCase());
      const fn = (ent.vcardArray?.[1] || []).find(f => f[0] === 'fn')?.[3];
      if (roles.includes('registrar') && fn) out.registrar = fn;
    }
    return out;
  } catch { return null; }
}

async function resolves(host){
  try {
    const r = await dns.resolve4(host);
    return !!(r && r.length);
  } catch { return false; }
}

export default async (req) => {
  if (req.method === 'OPTIONS') return json(204, {});
  if (req.method !== 'POST')    return json(405, { error:'Use POST.' });

  const ip = req.headers.get('x-nf-client-connection-ip')
    || (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
  if (rateLimited(ip)) return json(429, { error:'Too many lookups. Wait a minute.' });

  let body = {};
  try { body = await req.json(); } catch {}
  const name   = String(body.name || '').trim().slice(0, 90);
  const city   = String(body.city || '').trim().slice(0, 60);
  const domain = String(body.domain || '').trim().toLowerCase()
    .replace(/^https?:\/\//,'').replace(/\/.*$/,'').replace(/^www\./,'').slice(0,100);

  if (!name && !domain) return json(400, { error:'Give a business name or a domain.' });

  DEADLINE = Date.now() + BUDGET_MS;

  const out = {
    checkedAt: new Date().toISOString(),
    name, city,
    ownsDomain: null, domain: null, domainResolves: null,
    hasEmail: false, mxHosts: [], emailProvider: null,
    suggestions: [], anyAvailable: false, note: null
  };

  try {
    /* Do they already hold a domain? */
    if (domain){
      const [reg, live] = await Promise.all([ rdapDomain(domain), resolves(domain) ]);
      out.domainResolves = live;
      if (reg && !reg.available){
        out.ownsDomain = true;
        out.domain = reg;
      } else if (reg && reg.available){
        out.ownsDomain = false;
        out.domain = { name: domain, available: true };
      }

      const mx = await dns.resolveMx(domain).catch(() => []);
      out.mxHosts = (mx || []).sort((a,b)=>a.priority-b.priority)
        .map(r => (r.exchange||'').toLowerCase()).filter(Boolean).slice(0,4);
      out.hasEmail = out.mxHosts.length > 0;
      const mxs = out.mxHosts.join(' ');
      out.emailProvider =
        /google|googlemail/i.test(mxs) ? 'Google Workspace' :
        /outlook\.com|protection\.outlook/i.test(mxs) ? 'Microsoft 365' :
        /secureserver/i.test(mxs) ? 'GoDaddy Email' :
        /zoho/i.test(mxs) ? 'Zoho Mail' : (out.hasEmail ? 'another provider' : null);
    }

    /* What could they register for this name? */
    if (name){
      const variants = nameVariants(name);
      const candidates = [];
      for (const v of variants)
        for (const t of TLDS.slice(0, v === variants[0] ? 5 : 2))
          candidates.push(`${v}.${t}`);

      const checked = await Promise.all(
        [...new Set(candidates)].slice(0, 10).map(n => rdapDomain(n)));

      out.suggestions = checked.filter(Boolean).map(r => ({
        name: r.name,
        available: !!r.available,
        registrar: r.registrar || null
      }));
      // Put the free ones first, .com first within those.
      const rank = n => (n.endsWith('.com') ? 0 : n.endsWith('.net') ? 1 : 2);
      out.suggestions.sort((a,b) =>
        (a.available === b.available ? 0 : a.available ? -1 : 1) ||
        rank(a.name) - rank(b.name) || a.name.length - b.name.length);
      out.anyAvailable = out.suggestions.some(s => s.available);
      if (!out.suggestions.length) out.note = 'Domain availability could not be checked.';
    }

    return json(200, out);
  } catch (e) {
    return json(200, { ...out, error:'The lookup could not be completed: ' + (e.message || 'unknown error') });
  }
};
