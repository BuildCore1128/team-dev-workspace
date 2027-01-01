// PM tool (outside the repo): differential fuzz of the developer's T05 code (segment.js / planner.js / search.js)
// against the PM reference implementation. Never trusts the developer's tests.
// Usage: node diff-fuzz-t05.mjs <repoRoot> [cases]
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = process.argv[2];
const N = Number(process.argv[3] || 20000);
if (!repo) throw new Error('usage: node diff-fuzz-t05.mjs <repoRoot> [cases]');

const L = (root, f) => require(path.join(root, 'src', f));
const dev = { catalog: L(repo, 'catalog.js'), segment: L(repo, 'segment.js'), planner: L(repo, 'planner.js'), search: L(repo, 'search.js') };

// 基準実装は「PM が書いた別実装のアルゴリズム」。データ（catalog.js）は開発者のものを使う（レシピの手順文は T05 と無関係で、PM 側の別版と文面が違うため）。
// 一時ディレクトリに基準実装をコピーし、catalog.js だけ開発者のものに差し替えて読み込む。
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fuzz-ref-'));
fs.mkdirSync(path.join(scratch, 'src'));
for (const f of ['segment.js', 'planner.js', 'search.js', 'storage.js']) fs.copyFileSync(path.join(here, 'reference', 'src', f), path.join(scratch, 'src', f));
fs.copyFileSync(path.join(repo, 'src', 'catalog.js'), path.join(scratch, 'src', 'catalog.js'));
const ref = { catalog: L(scratch, 'catalog.js'), segment: L(scratch, 'segment.js'), planner: L(scratch, 'planner.js'), search: L(scratch, 'search.js') };
process.on('exit', () => { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* 一時ディレクトリ */ } });

// 参考情報: PM 側の別版カタログとの違い（ITEMS と、T05 が使うレシピの項目が同じなら、違いは手順文だけ）
{
  const pm = L(path.join(here, 'reference'), 'catalog.js');
  const j = (x) => JSON.stringify(x);
  const key = (r) => j([r.id, r.genre, r.minutes, r.required, r.ingredients.map((x) => x.id)]);
  console.log(`catalog: ITEMS 同一=${j(pm.ITEMS) === j(dev.catalog.ITEMS)}、レシピの id/genre/minutes/required/材料 同一=${j(pm.RECIPES.map(key)) === j(dev.catalog.RECIPES.map(key))}（手順文だけ別版）`);
}
const { ITEMS, RECIPES } = dev.catalog;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261231);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const chance = (p) => rnd() < p;

const devLex = dev.segment.buildLexicon(ITEMS);
const refLex = ref.segment.buildLexicon(ITEMS);
assert.deepEqual([...devLex.entries()].sort(), [...refLex.entries()].sort(), 'lexicon differs');
const aliases = [...devLex.keys()];
const NOISE = ['あ', 'ん', 'ー', 'xyz', '123', 'ー', ' ', 'ｱ', 'Ａ', 'ガ', 'ぱ'];

function randomWord() {
  const parts = [];
  const n = 1 + Math.floor(rnd() * 5);
  for (let i = 0; i < n; i += 1) {
    const r = rnd();
    if (r < 0.62) parts.push(pick(aliases));
    else if (r < 0.82) parts.push(pick(['と', 'や']));
    else if (r < 0.92) parts.push(pick(NOISE));
    else parts.push(pick(aliases).slice(0, 1 + Math.floor(rnd() * 2)));
  }
  let w = parts.join('');
  if (chance(0.1)) w = w.toUpperCase();
  if (chance(0.08)) w = w.replace(/[ぁ-ん]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60)); // hiragana -> katakana
  if (chance(0.03)) w = w.repeat(30); // over the length limit
  return w;
}

let checked = 0;
const kinds = { exact: 0, tiled: 0, ambiguous: 0, unresolved: 0 };
const bad = [];
const note = (what, input, a, b) => { if (bad.length < 8) bad.push({ what, input, dev: a, ref: b }); };

for (let i = 0; i < N; i += 1) {
  const w = randomWord();
  const a = dev.segment.analyzeWord(w, devLex, ITEMS);
  const b = ref.segment.analyzeWord(w, refLex, ITEMS);
  kinds[b.kind] += 1;
  checked += 1;
  if (JSON.stringify(a) !== JSON.stringify(b)) note('analyzeWord', w, a, b);
}
// Non-string and edge inputs
for (const w of [undefined, null, 5, '', '   ', 'と', 'や', 'ととと', 'と卵', '卵と', 'とと卵']) {
  const a = dev.segment.analyzeWord(w, devLex, ITEMS);
  const b = ref.segment.analyzeWord(w, refLex, ITEMS);
  checked += 1;
  if (JSON.stringify(a) !== JSON.stringify(b)) note('analyzeWord(edge)', w, a, b);
}

// ---- 合成した辞書での比較（実カタログには「曖昧な語」が無いので、曖昧さの判定は合成辞書でしか検証できない）
// 小さな文字集合（連結語「と」「や」を含む）から別名を作ると、複数の分割が同点になる語が頻繁に出る。
// 比べる相手は 2 つ: 総当たりの正解（oracle-t05.js、指数時間だが明らかに正しい）と、PM の別実装。
const oracle = require(path.join(repo, 'tests', 'helpers', 'oracle-t05.js'));
const ALPHA = ['あ', 'い', 'う', 'と', 'や'];
const synKinds = { exact: 0, tiled: 0, ambiguous: 0, unresolved: 0 };
let synChecked = 0; let synLexicons = 0;
for (let k = 0; k < 400; k += 1) {
  const m = 2 + Math.floor(rnd() * 5); // 2..6 品目
  const items = Array.from({ length: m }, (_, j) => ({ id: `s${j}`, type: 'ingredient', aliases: [] }));
  const taken = new Set();
  for (const it of items) {
    const n = 1 + Math.floor(rnd() * 3);
    for (let a = 0; a < n; a += 1) {
      const len = 1 + Math.floor(rnd() * 3);
      const alias = Array.from({ length: len }, () => pick(ALPHA)).join('');
      if (!taken.has(alias)) { taken.add(alias); it.aliases.push(alias); }
    }
    if (!it.aliases.length) { it.aliases.push(`あ${it.id}`); } // 空にならないように
  }
  let dl; let rl;
  try { dl = dev.segment.buildLexicon(items); rl = ref.segment.buildLexicon(items); } catch { continue; }
  synLexicons += 1;
  for (let w = 0; w < 60; w += 1) {
    const len = 1 + Math.floor(rnd() * 9);
    const word = Array.from({ length: len }, () => pick(ALPHA)).join('');
    const a = dev.segment.analyzeWord(word, dl, items);
    const o = oracle.bruteAnalyze(word, dl, items);
    const b = ref.segment.analyzeWord(word, rl, items);
    synKinds[o.kind] += 1; synChecked += 1;
    if (JSON.stringify(a) !== JSON.stringify(o)) note('synthetic analyzeWord vs oracle', { items: items.map((x) => [x.id, x.aliases]), word }, a, o);
    if (JSON.stringify(b) !== JSON.stringify(o)) note('synthetic REFERENCE vs oracle (PM 側の誤り)', { items: items.map((x) => [x.id, x.aliases]), word }, b, o);
  }
}
console.log(`synthetic: ${synLexicons} 辞書 × 語 = ${synChecked} 件。正解の内訳 ${JSON.stringify(synKinds)}`);
if (synKinds.ambiguous < 100) note('synthetic coverage', null, 'ambiguous が少なすぎて曖昧さの検証になっていない', synKinds);

// ---- planner
const ids = ITEMS.map((x) => x.id);
const devP = dev.planner; const refP = ref.planner;
const genres = [...new Set(RECIPES.map((r) => r.genre))];
const pantry = () => {
  const p = 0.05 + rnd() * 0.6; const have = [];
  for (const id of ids) if (rnd() < p) have.push(id);
  if (chance(0.1)) have.push('no-such-item');
  if (chance(0.05)) have.push(have[0] ?? ids[0]); // duplicate
  return have;
};
let plans = 0; let nears = 0;
for (let i = 0; i < Math.min(N, 6000); i += 1) {
  const have = pantry();
  const budget = pick([1, 2, 3, 4, 0, 5, -1, 2.5, undefined]);
  const only = pick(['any', 'ingredient', 'seasoning', undefined, 'bogus']);
  const a = devP.plan({ have, budget, only });
  const b = refP.plan({ have, budget, only });
  plans += 1;
  if (JSON.stringify(a) !== JSON.stringify(b)) note('plan', { have, budget, only }, a, b);
  const maxMissing = pick([1, 2, 3, 0, 4, undefined]);
  const gs = chance(0.5) ? [pick(genres)] : chance(0.5) ? [pick(genres), pick(genres)] : undefined;
  const c = devP.nearMisses({ have, genres: gs, maxMissing });
  const d = refP.nearMisses({ have, genres: gs, maxMissing });
  nears += 1;
  if (JSON.stringify(c) !== JSON.stringify(d)) note('nearMisses', { have, genres: gs, maxMissing }, c, d);
}
for (const o of [undefined, null, {}, { have: 'x' }, { have: [1, 2], budget: 2 }]) {
  if (JSON.stringify(devP.plan(o)) !== JSON.stringify(refP.plan(o))) note('plan(edge)', o, devP.plan(o), refP.plan(o));
  if (JSON.stringify(devP.nearMisses(o)) !== JSON.stringify(refP.nearMisses(o))) note('nearMisses(edge)', o, devP.nearMisses(o), refP.nearMisses(o));
}

// ---- verifyUniverse on the real catalog + a smaller synthetic universe
const t0 = performance.now();
const vd = devP.verifyUniverse(); const vr = refP.verifyUniverse();
const verifyMs = Math.round(performance.now() - t0);
if (JSON.stringify(vd) !== JSON.stringify(vr)) note('verifyUniverse', null, { ...vd, histogram: vd.histogram?.length }, { ...vr, histogram: vr.histogram?.length });
for (let k = 0; k < 40; k += 1) {
  const m = 3 + Math.floor(rnd() * 9); // 3..11 items
  const items = Array.from({ length: m }, (_, j) => ({ id: `i${j}`, type: chance(0.5) ? 'ingredient' : 'seasoning' }));
  const recipes = Array.from({ length: 1 + Math.floor(rnd() * 14) }, (_, j) => ({
    id: `r${j}`, genre: pick(genres), minutes: 5 + Math.floor(rnd() * 5) * 5,
    required: items.filter(() => chance(0.3)).map((x) => x.id),
  }));
  const a = devP.createPlanner(items, recipes); const b = refP.createPlanner(items, recipes);
  const hv = items.filter(() => chance(0.4)).map((x) => x.id);
  for (const budget of [1, 2, 3, 4]) {
    const only = pick(['any', 'ingredient', 'seasoning']);
    if (JSON.stringify(a.plan({ have: hv, budget, only })) !== JSON.stringify(b.plan({ have: hv, budget, only }))) note('synthetic plan', { items: m, recipes: recipes.length, hv, budget, only }, a.plan({ have: hv, budget, only }), b.plan({ have: hv, budget, only }));
  }
  if (JSON.stringify(a.verifyUniverse()) !== JSON.stringify(b.verifyUniverse())) note('synthetic verifyUniverse', { items: m, recipes: recipes.length }, a.verifyUniverse(), b.verifyUniverse());
  if (JSON.stringify(a.candidates(hv)) !== JSON.stringify(b.candidates(hv))) note('synthetic candidates', hv, a.candidates(hv), b.candidates(hv));
}

// ---- search(): same results for random free-text input
let searches = 0; const searchStatus = { ok: 0, 'no-match': 0, 'empty-input': 0 }; let searchRecognized = 0; let searchUnrecognized = 0;
const catIds = ITEMS.map((x) => x.id);
for (let i = 0; i < Math.min(N, 4000); i += 1) {
  const words = Array.from({ length: 1 + Math.floor(rnd() * 5) }, () => (chance(0.7) ? randomWord() : pick(aliases)));
  const sep = pick(['、', ' ', ',', '・', '\n']);
  const text = words.join(sep);
  const seasonings = catIds.filter((id) => ITEMS.find((x) => x.id === id).type === 'seasoning' && chance(0.3));
  const opts = { input: text, seasonings, genres: chance(0.4) ? [pick(genres)] : [] };
  const a = dev.search.search(opts); const b = ref.search.search(opts);
  searches += 1; searchStatus[b.status] = (searchStatus[b.status] || 0) + 1; searchRecognized += b.recognized.length; searchUnrecognized += b.unrecognized.length;
  if (JSON.stringify(a) !== JSON.stringify(b)) note('search', opts, a, b);
}

console.log(`search の内訳（参照実装側）: ${JSON.stringify(searchStatus)}、認識された語 ${searchRecognized} 件、未認識の語 ${searchUnrecognized} 件`);
if (searchStatus['empty-input'] > searches * 0.2 || searchRecognized < 1000 || searchUnrecognized < 1000) note('search coverage', null, '空の入力が多すぎる／認識・未認識の語が少なすぎて、search の比較になっていません', { searchStatus, searchRecognized, searchUnrecognized });
console.log(`checked: analyzeWord ${checked}, plan ${plans}, nearMisses ${nears}, search ${searches}, synthetic universes 40`);
console.log(`word kinds (reference): ${JSON.stringify(kinds)}`);
console.log(`verifyUniverse (dev): ${verifyMs} ms, ${vd.states} states, ${vd.recipes} recipes, monotonicityViolations ${vd.monotonicityViolations}, maxCandidates ${vd.maxCandidates}`);
if (bad.length) {
  console.log(`\nDIFFERENCES: ${bad.length}+ (first ones)`);
  for (const b of bad) console.log(JSON.stringify(b).slice(0, 700));
  process.exit(1);
}
console.log('\nno differences');
