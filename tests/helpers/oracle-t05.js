'use strict';
// PM-owned test helper. DO NOT EDIT.
// Brute-force oracles for T05 (word segmentation, pantry planner). They are exponential on purpose
// (enumerate every tiling / every subset): obviously correct, only usable on small inputs.
// The production code must be a different, efficient algorithm that agrees with them.

const CONNECTIVES = ['と', 'や'];
const MAX_KEY_LENGTH = 100;

function normalizeKey(s) {
  return s.normalize('NFKC').toLowerCase().trim().replace(/[\u30A1-\u30F6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

function orderOf(items) {
  const index = new Map(items.map((it, i) => [it.id, i]));
  return (a, b) => {
    const ia = index.has(a) ? index.get(a) : Infinity;
    const ib = index.has(b) ? index.get(b) : Infinity;
    if (ia !== ib) return ia < ib ? -1 : 1;
    return a < b ? -1 : a > b ? 1 : 0;
  };
}

// lexicon: Map(normalizedKey -> itemId)
function bruteAnalyze(word, lexicon, items) {
  const cmp = orderOf(items);
  const k = normalizeKey(word);
  if (lexicon.has(k)) return { kind: 'exact', items: [lexicon.get(k)] };
  if (k.length === 0 || k.length > MAX_KEY_LENGTH) return { kind: 'unresolved', items: [] };
  const maxLen = Math.max(...[...lexicon.keys()].map((x) => x.length), 1);
  const tilings = [];
  (function rec(i, afterItem, n, ids) {
    if (i === k.length) { if (afterItem) tilings.push({ n, ids }); return; }
    for (let j = i + 1; j <= Math.min(k.length, i + maxLen); j += 1) {
      const w = k.slice(i, j);
      if (lexicon.has(w)) rec(j, true, n + 1, [...ids, lexicon.get(w)]);
      if (afterItem && CONNECTIVES.includes(w)) rec(j, false, n, ids);
    }
  }(0, false, 0, []));
  if (!tilings.length) return { kind: 'unresolved', items: [] };
  const minN = Math.min(...tilings.map((t) => t.n));
  const sets = new Map();
  for (const t of tilings) {
    if (t.n !== minN) continue;
    const list = [...new Set(t.ids)].sort(cmp);
    sets.set(list.join('\u0000'), list);
  }
  if (sets.size > 1) return { kind: 'ambiguous', items: [] };
  return { kind: 'tiled', items: [...sets.values()][0] };
}

function popcount(x) { let c = 0; let v = x >>> 0; while (v) { v &= v - 1; c += 1; } return c; }

function makeable(haveSet, recipe) { return recipe.required.every((id) => haveSet.has(id)); }

function bruteCandidates(haveIds, recipes) {
  const have = new Set(haveIds);
  return recipes.filter((r) => makeable(have, r)).map((r) => r.id);
}

const byDisplay = (a, b) => (a.minutes - b.minutes) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// only: 'any' | 'ingredient' | 'seasoning'
function brutePlan(haveIds, budget, only, items, recipes) {
  const empty = { add: [], unlocks: [], gain: 0 };
  if (!Number.isInteger(budget) || budget < 1 || budget > 4) return empty;
  if (!Array.isArray(haveIds)) haveIds = [];
  const mode = only === 'ingredient' || only === 'seasoning' ? only : 'any';
  const have = new Set(haveIds.filter((id) => items.some((it) => it.id === id)));
  const pool = items.filter((it) => !have.has(it.id) && (mode === 'any' || it.type === mode)).map((it) => it.id);
  const base = new Set(bruteCandidates([...have], recipes));
  let best = null;
  const consider = (add) => {
    const now = bruteCandidates([...have, ...add], recipes).filter((id) => !base.has(id));
    const gain = now.length;
    if (gain > 0 && (best === null || gain > best.gain)) best = { add, gain, now };
  };
  for (let size = 1; size <= budget; size += 1) {
    (function rec(start, chosen) {
      if (chosen.length === size) { consider([...chosen]); return; }
      for (let i = start; i < pool.length; i += 1) { chosen.push(pool[i]); rec(i + 1, chosen); chosen.pop(); }
    }(0, []));
  }
  if (!best) return empty;
  const unlocks = recipes.filter((r) => best.now.includes(r.id)).sort(byDisplay).map((r) => r.id);
  return { add: best.add, unlocks, gain: best.gain };
}

function bruteNearMisses(haveIds, genres, maxMissing, items, recipes) {
  if (!Number.isInteger(maxMissing) || maxMissing < 1 || maxMissing > 3) return [];
  if (!Array.isArray(haveIds)) haveIds = [];
  if (!Array.isArray(genres)) genres = [];
  const have = new Set(haveIds.filter((id) => items.some((it) => it.id === id)));
  const order = orderOf(items);
  const rows = [];
  for (const r of recipes) {
    const missing = r.required.filter((id) => !have.has(id)).sort(order);
    if (missing.length >= 1 && missing.length <= maxMissing) rows.push({ r, missing });
  }
  const preferred = (r) => genres.includes(r.genre);
  rows.sort((a, b) => (a.missing.length - b.missing.length)
    || (Number(preferred(b.r)) - Number(preferred(a.r)))
    || byDisplay(a.r, b.r));
  return rows.map((x) => ({ recipeId: x.r.id, missing: x.missing }));
}

module.exports = { CONNECTIVES, MAX_KEY_LENGTH, normalizeKey, bruteAnalyze, bruteCandidates, brutePlan, bruteNearMisses, popcount, orderOf };
