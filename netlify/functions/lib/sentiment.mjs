/* A small VADER-style sentiment reader for review text.
 *
 * VADER (Hutto & Gilbert, 2014) is MIT licensed. This is an independent
 * implementation of the published rules rather than a copy of a package, so
 * there is no dependency to install and nothing to keep in step with. It
 * handles the parts that matter for short review text: a lexicon, negation,
 * intensifiers, capitalisation, and exclamation marks.
 *
 * It is a blunt instrument and is labelled as such wherever it is shown. It
 * reads words, not meaning, and it will misread sarcasm every time.
 */

/* Valence lexicon, trimmed to vocabulary that actually turns up in small
   business reviews. Scores follow VADER's -4..+4 convention. */
const LEX = {
  amazing:3.1, awesome:3.1, excellent:3.2, outstanding:3.1, fantastic:3.1,
  wonderful:2.9, great:3.1, perfect:3.1, superb:3.0, exceptional:2.9,
  brilliant:2.8, lovely:2.6, delightful:2.6, terrific:2.8, impressive:2.6,
  good:1.9, nice:1.8, happy:2.7, pleased:2.1, satisfied:1.9, recommend:2.2,
  recommended:2.2, professional:1.8, friendly:2.2, helpful:2.3, polite:1.9,
  courteous:2.0, knowledgeable:2.0, prompt:1.7, quick:1.2, fast:1.2,
  reliable:2.0, honest:2.2, fair:1.3, clean:1.5, thorough:1.8, efficient:1.8,
  responsive:1.8, affordable:1.6, reasonable:1.3, worth:1.4, best:3.0,
  love:3.2, loved:3.0, enjoy:2.2, enjoyed:2.2, pleasure:2.3, thank:1.9,
  thanks:1.9, grateful:2.4, appreciated:2.1, smooth:1.5, easy:1.4,
  comfortable:1.8, beautiful:2.8, trust:2.2, trustworthy:2.4, care:1.5,
  caring:2.2, patient:1.7, attentive:2.0, generous:2.2, fresh:1.4,

  bad:-2.5, awful:-3.1, terrible:-3.1, horrible:-3.2, worst:-3.4, poor:-2.1,
  rude:-2.8, unprofessional:-2.4, dirty:-2.0, slow:-1.4, late:-1.3,
  overpriced:-2.1, expensive:-1.2, disappointing:-2.3, disappointed:-2.3,
  frustrating:-2.2, frustrated:-2.1, angry:-2.7, upset:-2.0, annoyed:-1.9,
  unhappy:-2.2, dissatisfied:-2.3, avoid:-2.3, scam:-3.3, rip:-2.0,
  ripoff:-3.0, useless:-2.5, waste:-2.4, broken:-2.0, damaged:-2.0,
  failed:-2.3, failure:-2.4, mistake:-1.7, problem:-1.6, problems:-1.7,
  issue:-1.3, issues:-1.4, complaint:-1.9, never:-1.2, refused:-2.0,
  ignored:-2.2, unresponsive:-2.3, cancelled:-1.4, delayed:-1.6,
  mess:-2.0, messy:-1.8, sloppy:-2.1, careless:-2.3, unreliable:-2.5,
  misleading:-2.3, dishonest:-2.9, hidden:-1.2, pushy:-1.9, aggressive:-2.0
};

const BOOSTERS = {
  absolutely:0.293, amazingly:0.293, completely:0.293, extremely:0.293,
  very:0.293, really:0.293, so:0.293, incredibly:0.293, highly:0.293,
  totally:0.293, truly:0.293, super:0.293, especially:0.293, exceptionally:0.293,
  particularly:0.293, thoroughly:0.293, quite:0.293, always:0.293,
  slightly:-0.293, somewhat:-0.293, barely:-0.293, hardly:-0.293,
  kind:-0.293, sort:-0.293, little:-0.293, marginally:-0.293, occasionally:-0.293
};

const NEGATIONS = new Set(['not','no','never','none','nobody','nothing','neither',
  'nowhere','cannot','cant','wont','wasnt','isnt','arent','didnt','doesnt',
  'dont','hadnt','hasnt','havent','couldnt','shouldnt','wouldnt','aint','without']);

const NEG_FACTOR = -0.74;
const CAPS_BOOST = 0.733;
const EXCL_BOOST = 0.292;

const words = text => String(text).toLowerCase()
  .replace(/[^a-z0-9'\s]/g, ' ').replace(/'/g, '').split(/\s+/).filter(Boolean);

function isAllCaps(raw, i){
  const tokens = String(raw).split(/\s+/);
  const t = tokens[i];
  return !!t && t.length > 1 && t === t.toUpperCase() && /[A-Z]/.test(t);
}

export function scoreText(text){
  const raw = String(text || '');
  const w = words(raw);
  if (!w.length) return { compound: 0, hits: [] };

  const anyCaps = /\b[A-Z]{2,}\b/.test(raw) && raw !== raw.toUpperCase();
  let sum = 0;
  const hits = [];

  for (let i = 0; i < w.length; i++){
    const word = w[i];
    if (!(word in LEX)) continue;
    let v = LEX[word];

    if (anyCaps && isAllCaps(raw, i)) v += v > 0 ? CAPS_BOOST : -CAPS_BOOST;

    // the three words before a term modify it, with decreasing weight
    for (let d = 1; d <= 3 && i - d >= 0; d++){
      const prev = w[i - d];
      if (prev in BOOSTERS){
        let b = BOOSTERS[prev];
        if (d === 2) b *= 0.95;
        if (d === 3) b *= 0.9;
        v += v > 0 ? b : -b;
      }
      if (NEGATIONS.has(prev)) v *= NEG_FACTOR;
    }

    sum += v;
    hits.push(word);
  }

  const excl = Math.min((raw.match(/!/g) || []).length, 4);
  if (excl && sum !== 0) sum += (sum > 0 ? 1 : -1) * excl * EXCL_BOOST;

  // VADER's normalisation, which keeps the result inside -1..1
  const compound = sum / Math.sqrt(sum * sum + 15);
  return { compound: Math.max(-1, Math.min(1, compound)), hits };
}

export function label(compound){
  if (compound >= 0.05) return 'positive';
  if (compound <= -0.05) return 'negative';
  return 'neutral';
}

/* Summarises whatever reviews the Places API actually returned.
 * Places returns a handful, not all of them, so this is explicitly
 * sample-based and says so. Reviewer names are never carried through. */
export function summariseReviews(reviews){
  const list = (reviews || []).filter(r => r && (r.text || r.comment));
  if (!list.length){
    return { available: false,
      note: 'No review text was returned, so no sentiment reading was made.' };
  }

  const scored = list.map(r => {
    const text = String(r.text || r.comment || '');
    const s = scoreText(text);
    return { compound: s.compound, hits: s.hits, rating: r.rating ?? null,
             when: r.time || r.publishTime || null };
  });

  const counts = { positive:0, neutral:0, negative:0 };
  scored.forEach(s => { counts[label(s.compound)]++; });
  const avg = scored.reduce((a, s) => a + s.compound, 0) / scored.length;

  const freq = {};
  scored.forEach(s => s.hits.forEach(h => { freq[h] = (freq[h] || 0) + 1; }));
  const rank = Object.entries(freq).sort((a, b) => b[1] - a[1]);
  const themes = (sign) => rank
    .filter(([w]) => (LEX[w] > 0) === (sign > 0))
    .slice(0, 5).map(([w, n]) => ({ word: w, count: n }));

  return {
    available: true,
    sampleSize: scored.length,
    sampleBased: true,
    overall: label(avg),
    average: Math.round(avg * 100) / 100,
    counts,
    positiveThemes: themes(1),
    concernThemes: themes(-1),
    note: `Read from the ${scored.length} review${scored.length === 1 ? '' : 's'} the ` +
          'Google Places API returned, which is a sample rather than every review. ' +
          'It reads words, not meaning, so take it as a prompt for a question ' +
          'rather than a conclusion.'
  };
}
