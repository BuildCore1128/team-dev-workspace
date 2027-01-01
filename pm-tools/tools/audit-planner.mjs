import { RECIPES, ITEMS } from './gen-fixtures.mjs';
const ids = ITEMS.map((i) => i[0]);
const bit = new Map(ids.map((id, i) => [id, 1 << i]));
const req = RECIPES.map((r) => r.required.reduce((m, id) => m | bit.get(id), 0));
const n = ids.length;
const pop = (x) => { let c = 0; while (x) { x &= x - 1; c += 1; } return c; };
const can = (s) => { let c = 0; for (let r = 0; r < req.length; r += 1) if ((req[r] & ~s) === 0) c += 1; return c; };
let seed = 99; const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
function best(s, k) { // exact: all subsets of missing items with size<=k
  const miss = []; for (let b = 0; b < n; b += 1) if (!(s & (1 << b))) miss.push(b);
  const base = can(s); let bestGain = 0, bestSet = null;
  const rec = (start, chosen, mask) => {
    if (chosen.length) { const g = can(s | mask) - base; if (g > bestGain) { bestGain = g; bestSet = [...chosen]; } }
    if (chosen.length === k) return;
    for (let i = start; i < miss.length; i += 1) { chosen.push(miss[i]); rec(i + 1, chosen, mask | (1 << miss[i])); chosen.pop(); }
  };
  rec(0, [], 0); return { gain: bestGain, set: bestSet };
}
function greedy(s, k) {
  let cur = s; const chosen = []; const base = can(s);
  for (let step = 0; step < k; step += 1) {
    let bg = -1, bb = -1;
    for (let b = 0; b < n; b += 1) if (!(cur & (1 << b))) { const g = can(cur | (1 << b)); if (g > bg) { bg = g; bb = b; } }
    if (bb < 0) break; cur |= 1 << bb; chosen.push(bb);
  }
  return { gain: can(cur) - base, set: chosen };
}
for (const k of [2, 3]) {
  let diff = 0, N = 40000, ex = null, worst = 0;
  for (let i = 0; i < N; i += 1) {
    // realistic pantries: each item present with prob p (seasonings likelier)
    const p = 0.15 + rnd() * 0.5; let s = 0; for (let b = 0; b < n; b += 1) if (rnd() < p) s |= 1 << b;
    const o = best(s, k), g = greedy(s, k);
    if (g.gain < o.gain) { diff += 1; if (o.gain - g.gain > worst) { worst = o.gain - g.gain; ex = { s, o, g }; } }
  }
  console.log(`budget ${k}: greedy suboptimal in ${diff}/${N} sampled pantries (${(100 * diff / N).toFixed(2)}%), worst gap ${worst}`);
  if (ex) console.log('  example have =', ids.filter((id, i) => ex.s & (1 << i)).join(','), '\n   optimal', ex.o.set.map((b) => ids[b]).join('+'), '->', ex.o.gain, ' greedy', ex.g.set.map((b) => ids[b]).join('+'), '->', ex.g.gain);
}
// timing of the exact planner (budget 3) from an empty pantry (worst case)
let t = performance.now(); for (let i = 0; i < 200; i += 1) best(0, 3); t = (performance.now() - t) / 200;
console.log(`exact planner, budget 3, empty pantry (24 candidates, 2324 subsets): ${t.toFixed(2)} ms per call (this naive version)`);
