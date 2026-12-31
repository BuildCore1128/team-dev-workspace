// PM tool (outside the repo): measure the premises of the T05 proposal on the REAL catalog.
//   1. Lexicon-driven segmentation of undelimited input: how ambiguous is the real lexicon?
//   2. How well does the platform's Intl.Segmenter('ja') do on the same inputs (is it a viable authority)?
//   3. Can the whole pantry universe (2^24 states) be verified exhaustively in Node, and how fast?
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const repo = process.argv[2];
const catalog = require(path.join(repo, 'src', 'catalog.js'));
const { normalizeKey, search, resolveItem } = require(path.join(repo, 'src', 'search.js'));

// ---------------- 1. lexicon ----------------
const lex = new Map(); // key -> itemId
for (const it of catalog.ITEMS) for (const a of it.aliases) lex.set(normalizeKey(a), it.id);
const CONNECTIVES = new Set(['と', 'や']);
const keys = [...lex.keys()];
const maxLen = Math.max(...keys.map((k) => k.length));
console.log(`lexicon: ${lex.size} keys over ${catalog.ITEMS.length} items, longest key ${maxLen} chars`);

// all tilings of s by lexicon keys / connectives, as {tokens:[...], items:[ids]} (cap to avoid blowup)
function tilings(s) {
  const memo = new Array(s.length + 1);
  const go = (i) => {
    if (i === s.length) return [{ n: 0, items: [] }];
    if (memo[i]) return memo[i];
    const out = [];
    for (let j = i + 1; j <= Math.min(s.length, i + maxLen); j += 1) {
      const w = s.slice(i, j);
      const id = lex.get(w);
      const isConn = CONNECTIVES.has(w);
      if (id === undefined && !isConn) continue;
      for (const rest of go(j)) out.push({ n: rest.n + 1, items: id === undefined ? rest.items : [id, ...rest.items] });
      if (out.length > 200) break;
    }
    memo[i] = out;
    return out;
  };
  return go(0);
}
const setKey = (items) => [...new Set(items)].sort().join('+');
function classify(s) {
  const t = tilings(s);
  if (!t.length) return { kind: 'untileable' };
  const minN = Math.min(...t.map((x) => x.n));
  const best = t.filter((x) => x.n === minN);
  const outcomes = new Set(best.map((x) => setKey(x.items)));
  const allOutcomes = new Set(t.map((x) => setKey(x.items)));
  return {
    kind: outcomes.size === 1 ? (t.length === 1 ? 'unique' : (allOutcomes.size === 1 ? 'boundary-only' : 'resolved-by-min-tokens')) : 'ambiguous',
    outcomes: [...outcomes], allOutcomes: [...allOutcomes], count: t.length,
  };
}

// pairs & triples of aliases of DISTINCT items, no separator
const byItem = new Map(catalog.ITEMS.map((i) => [i.id, i.aliases.map(normalizeKey)]));
const ids = catalog.ITEMS.map((i) => i.id);
const pairs = [];
for (const a of ids) for (const b of ids) if (a !== b) for (const x of new Set(byItem.get(a))) for (const y of new Set(byItem.get(b))) pairs.push({ text: x + y, want: setKey([a, b]) });
const tally = {};
const bad = [];
for (const p of pairs) {
  const c = classify(p.text);
  tally[c.kind] = (tally[c.kind] || 0) + 1;
  const got = c.outcomes?.length === 1 ? c.outcomes[0] : null;
  if (c.kind === 'ambiguous' || got !== p.want) bad.push({ text: p.text, want: p.want, kind: c.kind, outcomes: c.outcomes, all: c.allOutcomes });
}
console.log(`\n[pairs] ${pairs.length} undelimited concatenations of two different items`);
console.log('  classification:', JSON.stringify(tally));
const uniq = new Map(bad.map((b) => [b.text, b]));
console.log(`  not recovered as intended (distinct texts): ${uniq.size}`);
for (const b of [...uniq.values()].slice(0, 25)) console.log(`   - ${b.text.padEnd(22)} intended=${b.want}  kind=${b.kind}  min-token outcomes=${JSON.stringify(b.outcomes)}  all=${JSON.stringify(b.all)}`);

// with connective と between
let withTo = 0; let withToOk = 0;
for (const p of pairs.slice(0, 20000)) {
  const [x, y] = [p.text.slice(0, 1), p.text];
  void x; void y;
}
const toPairs = [];
for (const a of ids) for (const b of ids) if (a !== b) for (const x of new Set(byItem.get(a))) for (const y of new Set(byItem.get(b))) toPairs.push({ text: `${x}と${y}`, want: setKey([a, b]) });
for (const p of toPairs) { const c = classify(p.text); withTo += 1; if (c.outcomes?.length === 1 && c.outcomes[0] === p.want) withToOk += 1; }
console.log(`[pairs with 'と'] ${withToOk}/${withTo} recovered as intended`);

// triples (sampled deterministically)
let seed = 12345; const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
const pickAlias = () => { const id = ids[Math.floor(rnd() * ids.length)]; const l = byItem.get(id); return [id, l[Math.floor(rnd() * l.length)]]; };
let triOk = 0; let triN = 0; let triAmb = 0;
for (let n = 0; n < 200000; n += 1) {
  const a = pickAlias(); const b = pickAlias(); const c = pickAlias();
  if (new Set([a[0], b[0], c[0]]).size < 3) continue;
  const cl = classify(a[1] + b[1] + c[1]); triN += 1;
  if (cl.kind === 'ambiguous') triAmb += 1;
  if (cl.outcomes?.length === 1 && cl.outcomes[0] === setKey([a[0], b[0], c[0]])) triOk += 1;
}
console.log(`[triples] ${triOk}/${triN} recovered as intended; ambiguous=${triAmb}`);

// current behaviour of the shipped search() on the same undelimited inputs
let shipped = 0;
for (const p of pairs) { const r = search({ input: p.text, seasonings: [], genres: [] }); if (setKey(r.recognized) === p.want) shipped += 1; }
console.log(`\n[shipped search()] recovers ${shipped}/${pairs.length} undelimited pairs (${(100 * shipped / pairs.length).toFixed(1)}%)`);

// partial-match guard from alias-cases.json: texts that must NOT resolve; would a "tile what you can" policy break them?
const unresolved = require(path.join(repo, 'tests/fixtures/alias-cases.json')).unresolved;
console.log('\n[partial-match guard] unresolved words that contain a lexicon key (a "tile what you can" policy would wrongly resolve these):');
for (const u of unresolved) {
  const k = normalizeKey(u);
  const hits = keys.filter((x) => x.length >= 1 && k.includes(x) && x !== k);
  if (hits.length) console.log(`   - ${u} contains ${JSON.stringify(hits)} -> all-or-nothing tiling needed (full cover: ${tilings(k).length > 0})`);
}

// ---------------- 2. Intl.Segmenter as authority? ----------------
const seg = new Intl.Segmenter('ja', { granularity: 'word' });
const isKana = (s) => /^[\u3040-\u309f\u30a0-\u30ffー]+$/.test(s);
let segOk = 0; let segAll = 0; let segKanaOk = 0; let segKana = 0;
for (const p of pairs) {
  const parts = [...seg.segment(p.text)].map((x) => x.segment).filter((x) => !CONNECTIVES.has(x));
  const resolved = parts.map((x) => resolveItem(x));
  const ok = resolved.every((x) => x) && setKey(resolved) === p.want;
  segAll += 1; if (ok) segOk += 1;
  if (isKana(p.text)) { segKana += 1; if (ok) segKanaOk += 1; }
}
console.log(`\n[Intl.Segmenter('ja') as the authority] ${segOk}/${segAll} pairs recovered (${(100 * segOk / segAll).toFixed(1)}%)`);
console.log(`   kana-only inputs: ${segKanaOk}/${segKana} (${(100 * segKanaOk / Math.max(1, segKana)).toFixed(1)}%)`);

// ---------------- 3. exhaustive pantry universe ----------------
const itemIds = catalog.ITEMS.map((i) => i.id);
const bit = new Map(itemIds.map((id, i) => [id, 1 << i]));
const req = catalog.RECIPES.map((r) => r.required.reduce((m, id) => m | bit.get(id), 0));
const N = 1 << itemIds.length;
const t0 = performance.now();
const cand = new Uint16Array(N);
for (let s = 0; s < N; s += 1) {
  let m = 0;
  for (let r = 0; r < req.length; r += 1) if ((req[r] & ~s) === 0) m |= 1 << r;
  cand[s] = m;
}
const t1 = performance.now();
let monoViolations = 0;
for (let s = 0; s < N; s += 1) {
  const c = cand[s];
  for (let b = 0; b < itemIds.length; b += 1) if ((c & ~cand[s | (1 << b)]) !== 0) monoViolations += 1;
}
const t2 = performance.now();
let zero = 0; let all = 0; const hist = new Array(req.length + 1).fill(0);
const pop = (x) => { x -= (x >> 1) & 0x5555; x = (x & 0x3333) + ((x >> 2) & 0x3333); x = (x + (x >> 4)) & 0x0f0f; return (x + (x >> 8)) & 0x1f; };
for (let s = 0; s < N; s += 1) { const k = pop(cand[s]); hist[k] += 1; if (k === 0) zero += 1; if (k === req.length) all += 1; }
console.log(`\n[exhaustive] universe = 2^${itemIds.length} = ${N.toLocaleString()} pantry states, ${req.length} recipes`);
console.log(`  build candidate table: ${(t1 - t0).toFixed(0)} ms;  monotonicity over all ${(N * itemIds.length).toLocaleString()} transitions: ${(t2 - t1).toFixed(0)} ms, violations=${monoViolations}`);
console.log(`  states with 0 candidates: ${(100 * zero / N).toFixed(2)}%   states that unlock all ${req.length}: ${all.toLocaleString()}   histogram(#candidates -> states): ${JSON.stringify(hist.map((v, i) => [i, v]).filter((x) => x[1]).slice(0, 12))}`);
console.log(`  Uint16Array memory: ${(cand.byteLength / 1048576).toFixed(0)} MB`);

// 'ketchup' ambiguity detail
console.log('\n[detail] トマトケチャップ:', JSON.stringify(classify(normalizeKey('トマトケチャップ'))));
console.log('[detail] ウインナーソーセージ:', JSON.stringify(classify(normalizeKey('ウインナーソーセージ'))));
