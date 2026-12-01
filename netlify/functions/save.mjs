// save — freeze a finished report, return a short share id. Netlify Functions v2.
import { randomBytes } from 'node:crypto';
import { withStore, json } from './lib/store.mjs';

const MAX_BYTES = 400_000;
const hits = new Map();

function rateLimited(ip){
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < 60_000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 500){
    for (const [k,v] of hits) if (!v.some(t => now - t < 60_000)) hits.delete(k);
  }
  return list.length > 12;
}

function makeId(len = 8){
  const alphabet = '23456789abcdefghjkmnpqrstuvwxyz';
  const bytes = randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

const clean = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';

/* Strip what the guide excluded, and strip the guide's own prompts always.
 *
 * The public report page already declines to render an excluded section, but
 * the record behind it is served as JSON to anyone with the link. Leaving the
 * data in and only skipping the markup would mean the exclusion holds in the
 * page and not in the data, which is no exclusion at all.
 *
 * The `ask` fields are a separate matter: they are the questions for the
 * guide to put on the call. They are internal prompts, so they never reach a
 * customer record whether or not their section is included. */
function forCustomer(audit, inc){
  if (!audit || typeof audit !== 'object') return audit;
  const a = JSON.parse(JSON.stringify(audit));
  const off = k => inc && inc[k] === false;

  if (off('profile'))     delete a.profile;
  if (off('conversion'))  delete a.conversion;
  if (off('emailauth') && a.infra) delete a.infra.email;
  if (off('advertising') && a.stack) delete a.stack.advertising;

  /* internal prompts, unconditionally */
  if (a.stack && a.stack.advertising) delete a.stack.advertising.ask;
  if (a.conversion) delete a.conversion.note;
  return a;
}

/* The assessment carries a question per area, so it is rebuilt without them
   rather than trimmed in place. Excluded outright, it is not saved. */
function assessForCustomer(assess, inc){
  if (!assess || typeof assess !== 'object') return null;
  if (inc && inc.oppassess === false) return null;
  return {
    coverage: assess.coverage,
    method: assess.method,
    areas: (assess.areas || []).slice(0, 12).map(o => ({
      key: String(o.key || '').slice(0, 24),
      label: String(o.label || '').slice(0, 60),
      level: String(o.level || '').slice(0, 16),
      levelLabel: String(o.levelLabel || '').slice(0, 40),
      reasons: (o.reasons || []).slice(0, 8).map(r => String(r).slice(0, 200))
      /* o.ask is deliberately not carried through */
    }))
  };
}

export default async (req) => {
  if (req.method === 'OPTIONS') return json(204, {});
  if (req.method !== 'POST')    return json(405, { error: 'Use POST.' });

  const ip = req.headers.get('x-nf-client-connection-ip')
    || (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
  if (rateLimited(ip)) return json(429, { error: 'Too many saves in a row. Wait a minute.' });

  const raw = await req.text();
  if (raw.length > MAX_BYTES) return json(413, { error: 'That report is too large to save.' });

  let body;
  try { body = JSON.parse(raw || '{}'); }
  catch { return json(400, { error: 'Could not read the report data.' }); }

  const { audit, psi, places, crawl, prospect, products, quote, include, mode, author,
          observatory, oppAssess } = body;
  if (!audit || !audit.score || !audit.finalUrl)
    return json(400, { error: 'No report data to save.' });

  const name = clean(author?.name, 80);
  if (!name) return json(400, { error: 'A name is required before saving.' });

  const title   = clean(author?.title, 60);
  const phone   = clean(author?.phone, 40);
  const booking = clean(author?.booking, 300);
  const email   = clean(author?.email, 120);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    return json(400, { error: 'That email address does not look valid.' });

  const record = {
    version: 1,
    savedAt: new Date().toISOString(),
    author: { name, title, email, phone, booking: /^https?:\/\//i.test(booking) ? booking : '' },
    audit: forCustomer(audit, include),
    observatory: observatory && observatory.available
      ? { available:true, grade:observatory.grade, score:observatory.score,
          testsPassed:observatory.testsPassed, testsQuantity:observatory.testsQuantity,
          failed:(observatory.failed||[]).slice(0,12).map(f=>({name:String(f.name||'').slice(0,60)})),
          source:observatory.source, sourceUrl:observatory.sourceUrl,
          limits:observatory.limits }
      : null,
    oppAssess: assessForCustomer(oppAssess, include),
    psi: psi && !psi.error ? psi : null,
    places: (places && places.found &&
             !(include && include.marketing === false && include.localseo === false))
      ? places : null,
    crawl: crawl && !crawl.error && crawl.pagesChecked ? crawl : null,
    prospect: prospect && typeof prospect === 'object' ? prospect : null,
    products: Array.isArray(products) ? products.filter(x => typeof x === 'string').slice(0, 30) : [],
    mode: mode === 'proposal' ? 'proposal' : 'report',
    include: include && typeof include === 'object'
      ? Object.fromEntries(Object.entries(include).slice(0, 40)
          .map(([k,v]) => [String(k).slice(0,30), !!v]))
      : null,
    quote: quote && typeof quote === 'object' ? {
      prices: Object.fromEntries(Object.entries(quote.prices || {})
        .filter(([k,v]) => typeof v === 'string' && v.trim()).slice(0, 30)
        .map(([k,v]) => [String(k).slice(0,40), String(v).slice(0,80)])),
      terms: Object.fromEntries(Object.entries(quote.terms || {})
        .filter(([k,v]) => typeof v === 'string' && v.trim()).slice(0, 30)
        .map(([k,v]) => [String(k).slice(0,40), String(v).slice(0,40)])),
      qty: Object.fromEntries(Object.entries(quote.qty || {}).slice(0, 30)
        .map(([k,v]) => [String(k).slice(0,40), Math.max(1, Math.min(9999, parseInt(v,10) || 1))])),
      tier: Object.fromEntries(Object.entries(quote.tier || {})
        .filter(([k,v]) => typeof v === 'string' && v.trim()).slice(0, 30)
        .map(([k,v]) => [String(k).slice(0,40), String(v).slice(0,60)])),
      detail: Object.fromEntries(Object.entries(quote.detail || {})
        .filter(([k,v]) => typeof v === 'string' && v.trim()).slice(0, 30)
        .map(([k,v]) => [String(k).slice(0,40), String(v).slice(0,200)])),
      customs: Array.isArray(quote.customs) ? quote.customs.slice(0, 15).map(c => ({
        name:  String(c.name  || '').slice(0, 80),
        blurb: String(c.blurb || '').slice(0, 300),
        price: String(c.price || '').slice(0, 60),
        term:  String(c.term  || '').slice(0, 40),
        unit:  String(c.unit  || 'item').slice(0, 24),
        tier:  String(c.tier  || '').slice(0, 60),
        detail:String(c.detail|| '').slice(0, 200),
        qty:   Math.max(1, Math.min(9999, parseInt(c.qty,10) || 1))
      })) : [],
      intro: String(quote.intro || '').slice(0, 600),
      total: String(quote.total || '').slice(0, 80)
    } : null
  };

  try {
    const id = await withStore(async store => {
      for (let i = 0; i < 5; i++){
        const candidate = makeId();
        if (!(await store.get(candidate))){
          await store.set(candidate, JSON.stringify(record));
          return candidate;
        }
      }
      return null;
    });
    if (!id) return json(500, { error: 'Could not allocate a report id. Try again.' });
    return json(200, { id, savedAt: record.savedAt });
  } catch (e) {
    return json(500, { error: e.configIssue ? e.message : 'Could not save the report: ' + (e.message || 'storage unavailable') });
  }
};
