// PM-owned UI acceptance test (headless Chrome/Edge via CDP). DO NOT EDIT.
// Runs the whole app (a) over http under a sub-path, like GitHub Pages, and (b) from file://.
//   npm run e2e            (set E2E_BROWSER=<exe> if no Chrome/Edge is auto-detected)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { Browser } from './cdp.mjs';

const nodeRequire = createRequire(import.meta.url);
const oracle = nodeRequire('../helpers/oracle-t05.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const golden = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/golden-cases.json'), 'utf8')).cases;
const contract = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/recipe-contract.json'), 'utf8'));
const outDir = path.join(root, '.tmp', 'e2e');
fs.mkdirSync(outDir, { recursive: true });

const recipeById = new Map(contract.recipes.map((r) => [r.id, r]));
const itemLabel = new Map(contract.items.map((i) => [i.id, i.label]));
const genreLabel = new Map(contract.genres.map((g) => [g.id, g.label]));
const ALLOWED_FILES = ['index.html', 'styles.css', 'src/catalog.js', 'src/segment.js', 'src/search.js', 'src/planner.js', 'src/storage.js', 'src/app.js',
  'i18n/i18n-core.js', 'i18n/m-static.js', 'i18n/m-app.js', 'i18n/m-ai.js', 'i18n/m-pantry.js',
  'i18n/m-plan.js', 'i18n/m-health.js', 'i18n/m-data.js', 'i18n/i18n.js', 'i18n/i18n.css',
  'recommend/config.js', 'recommend/recommend-core.js', 'recommend/recommend.js', 'recommend/recommend.css',
  'photo/photo-core.js', 'photo/photo.js', 'photo/photo.css',
  'profile/profile-core.js', 'profile/profile-ui-core.js', 'profile/profile.js', 'profile/profile.css',
  'plan/plan-core.js', 'plan/plan-ui-core.js', 'plan/plan.js', 'plan/plan.css',
  'shopping/shopping-core.js', 'shopping/shopping.js', 'shopping/shopping.css',
  'nutrition/nutrition-core.js', 'substitute/substitute-core.js',
  'detail/detail-health-core.js', 'detail/detail-health.js', 'detail/detail-health.css',
  'pantry/pantry-core.js', 'pantry/pantry.js', 'pantry/pantry.css'];
const SEASONING_IDS = contract.items.filter((i) => i.type === 'seasoning').map((i) => i.id);
const segmentSearchCases = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/segment-cases.json'), 'utf8')).search;
const pmLexicon = new Map(JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/alias-cases.json'), 'utf8')).resolve
  .map(([text, id]) => [oracle.normalizeKey(text), id]));

// What the near-miss list and the shopping plan must show, computed by the brute-force oracles (SPEC §8.3).
function expectedAssist({ input, seasonings, genres }) {
  const words = input.normalize('NFKC').split(/[、,;\/・。\s]+/).map((s) => s.trim()).filter(Boolean);
  if (!words.length) return { misses: [], plan: null };
  const have = [];
  for (const w of words) {
    const a = oracle.bruteAnalyze(w, pmLexicon, contract.items);
    if (a.kind === 'exact' || a.kind === 'tiled') for (const id of a.items) if (!have.includes(id)) have.push(id);
  }
  for (const s of seasonings) if (!have.includes(s)) have.push(s);
  const misses = oracle.bruteNearMisses(have, genres, 2, contract.items, contract.recipes).slice(0, 5)
    .map((m) => `${recipeById.get(m.recipeId).name}：あと${m.missing.map((id) => itemLabel.get(id)).join('、')}`);
  const plan = oracle.brutePlan(have, 3, 'any', contract.items, contract.recipes);
  return {
    misses,
    plan: plan.gain > 0
      ? `買い足すなら：${plan.add.map((id) => itemLabel.get(id)).join('、')}。作れるようになる料理：${plan.unlocks.map((id) => recipeById.get(id).name).join('、')}`
      : null,
  };
}
const SUBPATH = '/team-dev-workspace/';

// ---------- tiny assertion / runner ----------
class Failure extends Error {}
const eq = (got, want, msg) => {
  const a = JSON.stringify(got); const b = JSON.stringify(want);
  if (a !== b) throw new Failure(`${msg}\n      got : ${a}\n      want: ${b}`);
};
const ok = (cond, msg) => { if (!cond) throw new Failure(msg); };
const has = (text, part, msg) => ok(String(text).includes(part), `${msg}\n      "${part}" not in "${text}"`);

const results = [];
async function scenario(group, name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ group, name, pass: true, ms: Date.now() - t0 });
    console.log(`  ok   ${group} / ${name}`);
  } catch (e) {
    results.push({ group, name, pass: false, ms: Date.now() - t0, error: e.message });
    console.log(`  FAIL ${group} / ${name}\n      ${String(e.message).split('\n').join('\n      ')}`);
  }
}

// ---------- static server (sub-path) ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
function startServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let rel = null;
    if (url.pathname === SUBPATH) rel = 'index.html';
    else if (url.pathname.startsWith(SUBPATH)) rel = decodeURIComponent(url.pathname.slice(SUBPATH.length));
    if (!rel || !ALLOWED_FILES.includes(rel)) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(rel)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(fs.readFileSync(path.join(root, rel)));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// ---------- page helpers ----------
const call = (page, fn, ...args) => page.eval(`__e2e.${fn}(${args.map((a) => JSON.stringify(a)).join(',')})`);

async function openApp(browser, target, opts = {}) {
  const page = await browser.newPage({
    origin: target.origin, allowFile: target.kind === 'file', viewport: opts.viewport,
    initScript: `window.__RECOMMEND_AI_DISABLED__ = true;\n${opts.initScript ?? ''}`,
  });
  await page.goto(target.url);
  await page.waitFor(`document.readyState === 'complete' && !!window.RecipeApp`, { message: 'app scripts loaded (window.RecipeApp)' });
  return page;
}

const view = async (page) => ({
  setup: await call(page, 'vis', 'setup-view'),
  search: await call(page, 'vis', 'search-view'),
  detail: await call(page, 'vis', 'recipe-detail'),
});

async function expectView(page, which, msg) {
  const want = { setup: false, search: false, detail: false, [which]: true };
  await page.waitFor(`__e2e.vis('${which === 'setup' ? 'setup-view' : which === 'search' ? 'search-view' : 'recipe-detail'}')`, { message: `${msg}: ${which} view visible` });
  eq(await view(page), want, `${msg}: only the ${which} view may be visible`);
}

async function saveSetup(page, { genres = [], seasonings = [] }) {
  await call(page, 'setChecks', 'genre-checkbox', genres);
  await call(page, 'setChecks', 'seasoning-checkbox', seasonings);
  await call(page, 'click', 'setup-save');
  await expectView(page, 'search', 'after saving settings');
}

async function search(page, text, { viaEnter = false } = {}) {
  await call(page, 'setValue', 'ingredient-input', text);
  if (viaEnter) {
    await call(page, 'focus', 'ingredient-input');
    await page.key('Enter');
  } else {
    await call(page, 'click', 'search-button');
  }
  await page.waitFor(
    `__e2e.count('recipe-card') > 0 || __e2e.vis('no-match') || __e2e.vis('empty-input')`,
    { message: 'a result state (recipe-card / no-match / empty-input) appears' },
  );
}

async function resultState(page) {
  return {
    cards: await call(page, 'cardsInfo'),
    count: await call(page, 'count', 'recipe-card'),
    noMatch: await call(page, 'vis', 'no-match'),
    empty: await call(page, 'vis', 'empty-input'),
    notice: (await call(page, 'vis', 'unrecognized-notice')) ? await call(page, 'text', 'unrecognized-notice') : null,
    resultCount: (await call(page, 'vis', 'result-count')) ? await call(page, 'text', 'result-count') : null,
    strayBadges: await call(page, 'stray', 'preferred-badge'),
  };
}

const noProblems = (page, msg) => eq(page.problems, [], `${msg}: console errors / failed or unexpected requests`);

// ---------- scenarios ----------
async function suite(browser, target) {
  const g = target.name;

  await scenario(g, 'first launch shows only the setup view with 4 genres and 11 seasonings', async () => {
    const page = await openApp(browser, target);
    try {
      await expectView(page, 'setup', 'first launch');
      eq(await call(page, 'values', 'genre-checkbox'), contract.genres.map((x) => x.id), 'genre checkbox values/order');
      eq(await call(page, 'labelsOf', 'genre-checkbox'), contract.genres.map((x) => x.label), 'genre checkbox labels');
      const seasonings = contract.items.filter((i) => i.type === 'seasoning');
      eq(await call(page, 'values', 'seasoning-checkbox'), seasonings.map((x) => x.id), 'seasoning checkbox values/order');
      eq(await call(page, 'labelsOf', 'seasoning-checkbox'), seasonings.map((x) => x.label), 'seasoning checkbox labels');
      eq(await call(page, 'checked', 'genre-checkbox'), [], 'no genre pre-checked');
      eq(await call(page, 'checked', 'seasoning-checkbox'), [], 'no seasoning pre-checked');
      has(await call(page, 'text', 'setup-view'), '最初に、好きなジャンルと家にある調味料を教えてください。', 'setup intro text');
      eq(await call(page, 'vis', 'setup-cancel'), false, 'cancel hidden on first launch');
      eq(await call(page, 'vis', 'setup-save'), true, 'save visible');
      eq(await call(page, 'text', 'setup-save'), '設定を保存する', 'save label');
      eq(await call(page, 'a11y'), [], 'accessibility basics');
      noProblems(page, 'first launch');
      await page.screenshot(path.join(outDir, `${target.kind}-1-setup.png`));
    } finally { await page.close(); }
  });

  await scenario(g, 'saving with nothing selected is allowed; summary says 指定なし / 未登録', async () => {
    const page = await openApp(browser, target);
    try {
      await saveSetup(page, {});
      const s = await call(page, 'text', 'settings-summary');
      has(s, '好きなジャンル：指定なし', 'summary genre');
      has(s, '調味料：未登録', 'summary seasoning');
      eq((await call(page, 'active')).testid, 'ingredient-input', 'focus moves to the ingredient input');
    } finally { await page.close(); }
  });

  await scenario(g, 'README example: 塩・油 + 卵・ご飯・玉ねぎ → 玉ねぎと卵のチャーハン', async () => {
    const page = await openApp(browser, target);
    try {
      await saveSetup(page, { genres: ['chinese'], seasonings: ['salt', 'oil'] });
      const s = await call(page, 'text', 'settings-summary');
      for (const w of ['中華料理', '塩', '油']) has(s, w, 'summary content');
      await search(page, '卵、ご飯、玉ねぎ');
      const st = await resultState(page);
      eq(st.cards.map((c) => c.id), ['cn-onion-egg-chahan'], 'cards');
      eq(st.resultCount, '作れる料理：1品', 'result count');
      has(st.cards[0].text, '玉ねぎと卵のチャーハン', 'card name');
      has(st.cards[0].text, '中華料理', 'card genre');
      has(st.cards[0].text, '約15分', 'card minutes');
      eq(st.cards[0].tag, 'button', 'card is a real <button>');
      eq(st.cards[0].badge, ['好みのジャンル'], 'preferred badge on the card');
      eq(st.strayBadges, 0, 'badges only inside cards');
      eq(st.noMatch || st.empty, false, 'no other result state at the same time');
      eq(st.notice, null, 'no unrecognized notice');
      eq((await call(page, 'active')).testid, 'results', 'focus moves to the results region');
      noProblems(page, 'README example');
      await page.screenshot(path.join(outDir, `${target.kind}-2-results.png`));
    } finally { await page.close(); }
  });

  await scenario(g, 'Enter key in the input submits the search', async () => {
    const page = await openApp(browser, target);
    try {
      await saveSetup(page, { seasonings: ['salt', 'oil'] });
      await search(page, '卵、ご飯、玉ねぎ', { viaEnter: true });
      eq((await resultState(page)).cards.map((c) => c.id), ['cn-onion-egg-chahan'], 'cards after Enter');
    } finally { await page.close(); }
  });

  await scenario(g, 'detail view: content, focus, and back keeps input + results + focus on the card', async () => {
    const page = await openApp(browser, target);
    try {
      await saveSetup(page, { genres: ['chinese'], seasonings: ['salt', 'oil'] });
      await search(page, '卵、ご飯、玉ねぎ');
      await call(page, 'clickCard', 'cn-onion-egg-chahan');
      await expectView(page, 'detail', 'after opening a card');
      eq(await call(page, 'text', 'detail-title'), '玉ねぎと卵のチャーハン', 'detail title');
      eq((await call(page, 'active')).testid, 'detail-title', 'focus moves to the detail title');
      eq(await call(page, 'text', 'detail-minutes'), '調理時間の目安：約15分', 'detail minutes');
      const ing = await call(page, 'raws', 'detail-ingredient');
      const want = recipeById.get('cn-onion-egg-chahan').ingredients.map((x) => `${x.id ? itemLabel.get(x.id) : x.label}\u3000${x.amount}${x.kind === 'optional' ? '（なくてもOK）' : ''}`);
      eq([...ing].sort(), [...want].sort(), 'ingredient lines (label + 全角空白 U+3000 + amount)');
      const steps = await call(page, 'texts', 'detail-step');
      ok(steps.length >= 3 && steps.length <= 7, `3-7 steps (got ${steps.length})`);
      has(await call(page, 'text', 'recipe-detail'), '材料（1人分）', 'ingredients heading');
      has(await call(page, 'text', 'recipe-detail'), '作り方', 'steps heading');
      eq(await call(page, 'tag', 'detail-step'), 'li', 'steps are list items');
      await page.screenshot(path.join(outDir, `${target.kind}-3-detail.png`));

      await call(page, 'click', 'detail-back');
      await expectView(page, 'search', 'after going back');
      eq(await call(page, 'value', 'ingredient-input'), '卵、ご飯、玉ねぎ', 'input is kept');
      eq((await resultState(page)).cards.map((c) => c.id), ['cn-onion-egg-chahan'], 'results are kept without searching again');
      const a = await call(page, 'active');
      eq([a.testid, a.recipeId], ['recipe-card', 'cn-onion-egg-chahan'], 'focus returns to the card that was opened');
      noProblems(page, 'detail flow');
    } finally { await page.close(); }
  });

  await scenario(g, 'keyboard: Enter on a focused card opens the detail view', async () => {
    const page = await openApp(browser, target);
    try {
      await saveSetup(page, { seasonings: ['salt', 'oil'] });
      await search(page, '卵、ご飯、玉ねぎ');
      await page.eval(`document.querySelector('[data-testid="recipe-card"]').focus(); true`);
      await page.key('Enter');
      await expectView(page, 'detail', 'after Enter on a card');
    } finally { await page.close(); }
  });

  await scenario(g, 'settings persist across reloads; the ingredient input is not persisted', async () => {
    const page = await openApp(browser, target);
    try {
      await saveSetup(page, { genres: ['korean', 'japanese'], seasonings: ['salt', 'oil', 'dashi'] });
      await search(page, '卵');
      await page.reload();
      await page.waitFor(`!!window.RecipeApp && document.readyState === 'complete'`);
      await expectView(page, 'search', 'after reload (configured)');
      eq(await call(page, 'value', 'ingredient-input'), '', 'ingredient input is empty after reload');
      eq(await call(page, 'count', 'recipe-card'), 0, 'no stale results after reload');
      const s = await call(page, 'text', 'settings-summary');
      for (const w of ['韓国料理', '和食', '塩', '油', 'だし']) has(s, w, 'summary after reload');
      const stored = JSON.parse(await page.eval(`localStorage.getItem('recipe-app:v1')`));
      eq(stored, { version: 1, configured: true, genres: ['korean', 'japanese'], seasonings: ['salt', 'oil', 'dashi'] }, 'localStorage content');
      noProblems(page, 'persistence');
    } finally { await page.close(); }
  });

  await scenario(g, 'open-settings reflects the saved values; cancel changes nothing; save updates', async () => {
    const page = await openApp(browser, target);
    try {
      await saveSetup(page, { genres: ['western'], seasonings: ['salt'] });
      await call(page, 'click', 'open-settings');
      await expectView(page, 'setup', 'after open-settings');
      eq(await call(page, 'checked', 'genre-checkbox'), ['western'], 'genre check state');
      eq(await call(page, 'checked', 'seasoning-checkbox'), ['salt'], 'seasoning check state');
      eq(await call(page, 'vis', 'setup-cancel'), true, 'cancel visible when reopening');
      const a = await call(page, 'active');
      ok(a.inSetup && a.isHeading, `focus goes to the setup heading (got ${JSON.stringify(a)})`);

      await call(page, 'setChecks', 'genre-checkbox', ['korean']);
      await call(page, 'click', 'setup-cancel');
      await expectView(page, 'search', 'after cancel');
      eq((await call(page, 'active')).testid, 'ingredient-input', 'focus after cancel');
      has(await call(page, 'text', 'settings-summary'), '洋食', 'cancel keeps the old summary');
      eq(JSON.parse(await page.eval(`localStorage.getItem('recipe-app:v1')`)).genres, ['western'], 'cancel does not save');

      await call(page, 'click', 'open-settings');
      eq(await call(page, 'checked', 'genre-checkbox'), ['western'], 'reopened after cancel: checks reflect saved values, not the cancelled edit');
      await call(page, 'setChecks', 'genre-checkbox', ['korean', 'chinese']);
      await call(page, 'setChecks', 'seasoning-checkbox', ['salt', 'oil']);
      await call(page, 'click', 'setup-save');
      await expectView(page, 'search', 'after saving changes');
      eq(JSON.parse(await page.eval(`localStorage.getItem('recipe-app:v1')`)).seasonings, ['salt', 'oil'], 'save updates storage');
    } finally { await page.close(); }
  });

  await scenario(g, 'changing settings and searching again uses the new settings (no stale cache)', async () => {
    const page = await openApp(browser, target);
    try {
      await saveSetup(page, { seasonings: ['salt', 'oil'] });
      await search(page, '卵、ご飯、玉ねぎ');
      eq((await resultState(page)).count, 1, 'one result with 塩・油');
      await call(page, 'click', 'open-settings');
      await call(page, 'setChecks', 'seasoning-checkbox', []);
      await call(page, 'click', 'setup-save');
      await expectView(page, 'search', 'after clearing seasonings');
      await call(page, 'click', 'search-button');
      await page.waitFor(`__e2e.vis('no-match')`, { message: 'no-match after removing seasonings' });
    } finally { await page.close(); }
  });

  await scenario(g, 'empty input shows the empty-input message only', async () => {
    const page = await openApp(browser, target);
    try {
      await saveSetup(page, { seasonings: ['salt', 'oil'] });
      for (const text of ['', '  ', '、、，；']) {
        await search(page, text);
        const st = await resultState(page);
        eq([st.empty, st.noMatch, st.count, st.resultCount, st.notice], [true, false, 0, null, null], `empty-input state for ${JSON.stringify(text)}`);
        has(await call(page, 'text', 'empty-input'), '食材を入力してください。例：卵、ご飯、玉ねぎ', 'empty message');
      }
    } finally { await page.close(); }
  });

  await scenario(g, 'no match: message, suggestion, and a working button back to the settings', async () => {
    const page = await openApp(browser, target);
    try {
      await saveSetup(page, { seasonings: ['salt', 'oil'] });
      await search(page, '卵');
      const st = await resultState(page);
      eq([st.noMatch, st.empty, st.count, st.resultCount], [true, false, 0, null], 'no-match state');
      const t = await call(page, 'text', 'no-match');
      has(t, '今ある材料では、作れる料理が見つかりませんでした。', 'no-match message');
      has(t, '食材', 'suggests adding ingredients');
      has(t, '調味料', 'suggests reviewing seasonings');
      await page.eval(`document.querySelector('[data-testid="no-match"] button').click(); true`);
      await expectView(page, 'setup', 'no-match button opens settings');
      eq(await call(page, 'checked', 'seasoning-checkbox'), ['salt', 'oil'], 'settings are reflected');
    } finally { await page.close(); }
  });

  await scenario(g, 'unrecognized words are reported and the rest still works', async () => {
    const page = await openApp(browser, target);
    try {
      await saveSetup(page, { seasonings: ['salt', 'oil'] });
      await search(page, '卵、ご飯、玉ねぎ、にんじん、ピーマン');
      const st = await resultState(page);
      eq(st.cards.map((c) => c.id), ['cn-onion-egg-chahan'], 'recognized words still produce results');
      has(st.notice, '次の言葉は登録されていないため、使っていません：', 'notice prefix');
      has(st.notice, 'にんじん、ピーマン', 'notice lists words with 、');
      await search(page, 'にんじん');
      const st2 = await resultState(page);
      eq([st2.noMatch, st2.count], [true, 0], 'only unrecognized → no-match');
      has(st2.notice, 'にんじん', 'notice is shown together with no-match');
      await search(page, '');
      eq((await resultState(page)).notice, null, 'no notice on empty input');
    } finally { await page.close(); }
  });

  await scenario(g, 'HTML in the input is shown as plain text and never executed', async () => {
    const page = await openApp(browser, target);
    try {
      await saveSetup(page, { seasonings: ['salt', 'oil'] });
      await search(page, '<img src=x onerror="window.__pwned=1">、<b>卵</b>、ご飯、玉ねぎ');
      const st = await resultState(page);
      ok(st.notice && st.notice.includes('<img'), `notice shows the raw text (got ${JSON.stringify(st.notice)})`);
      eq(await page.eval(`typeof window.__pwned`), 'undefined', 'no script executed');
      eq(await page.eval(`document.querySelectorAll('img, b, script:not([src])').length`), 0, 'no injected elements');
      await new Promise((r) => setTimeout(r, 300));
      eq(await page.eval(`typeof window.__pwned`), 'undefined', 'still nothing executed after a moment');
    } finally { await page.close(); }
  });

  await scenario(g, 'golden cases through the real UI (every case in golden-cases.json)', async () => {
    const page = await openApp(browser, target);
    const bad = [];
    try {
      await saveSetup(page, {});
      for (const c of golden) {
        try {
          await call(page, 'click', 'open-settings');
          await page.waitFor(`__e2e.vis('setup-view')`);
          await call(page, 'setChecks', 'genre-checkbox', c.genres);
          await call(page, 'setChecks', 'seasoning-checkbox', c.seasonings);
          await call(page, 'click', 'setup-save');
          await page.waitFor(`__e2e.vis('search-view')`);
          await call(page, 'setValue', 'ingredient-input', c.input);
          await call(page, 'click', 'search-button');
          await page.waitFor(`__e2e.count('recipe-card') > 0 || __e2e.vis('no-match') || __e2e.vis('empty-input')`);
          const st = await resultState(page);
          const want = c.expect;
          const status = st.empty ? 'empty-input' : st.noMatch ? 'no-match' : st.count > 0 ? 'ok' : '?';
          eq(status, want.status, 'status');
          eq(st.cards.map((x) => x.id), want.matches, 'card order');
          eq(st.cards.filter((x) => x.badge.length).map((x) => x.id), want.preferred, 'preferred badges');
          eq(st.strayBadges, 0, 'stray badges');
          if (want.status === 'ok') eq(st.resultCount, `作れる料理：${want.matches.length}品`, 'result count text');
          if (want.unrecognized.length) {
            ok(st.notice !== null, 'unrecognized notice shown');
            for (const w of want.unrecognized) has(st.notice, w, 'notice word');
          } else {
            eq(st.notice, null, 'no notice');
          }
          for (const card of st.cards) {
            const r = recipeById.get(card.id);
            has(card.text, r.name, 'card name');
            has(card.text, genreLabel.get(r.genre), 'card genre');
            has(card.text, `約${r.minutes}分`, 'card minutes');
          }
        } catch (e) { bad.push(`${c.id} ${c.title}: ${e.message}`); }
      }
      eq(bad, [], 'golden cases through the UI');
      noProblems(page, 'golden cases');
    } finally { await page.close(); }
  });

  await scenario(g, 'glued input (no separators) through the real UI: every segment-cases.json search case', async () => {
    const page = await openApp(browser, target);
    const bad = [];
    try {
      await saveSetup(page, {});
      for (const c of segmentSearchCases) {
        try {
          await call(page, 'click', 'open-settings');
          await page.waitFor(`__e2e.vis('setup-view')`);
          await call(page, 'setChecks', 'genre-checkbox', c.genres);
          await call(page, 'setChecks', 'seasoning-checkbox', c.seasonings);
          await call(page, 'click', 'setup-save');
          await page.waitFor(`__e2e.vis('search-view')`);
          await call(page, 'setValue', 'ingredient-input', c.input);
          await call(page, 'click', 'search-button');
          await page.waitFor(`__e2e.count('recipe-card') > 0 || __e2e.vis('no-match') || __e2e.vis('empty-input')`);
          const st = await resultState(page);
          const status = st.empty ? 'empty-input' : st.noMatch ? 'no-match' : st.count > 0 ? 'ok' : '?';
          eq(status, c.expect.status, 'status');
          eq(st.cards.map((x) => x.id), c.expect.matches, 'card order');
          eq(st.cards.filter((x) => x.badge.length).map((x) => x.id), c.expect.preferred, 'preferred badges');
          if (c.expect.unrecognized.length) {
            ok(st.notice !== null, 'unrecognized notice shown');
            for (const w of c.expect.unrecognized) has(st.notice, w, 'notice word');
          } else {
            eq(st.notice, null, 'no notice');
          }
        } catch (e) { bad.push(`${c.id} ${c.title}: ${e.message}`); }
      }
      eq(bad, [], 'segment-cases through the UI');
      noProblems(page, 'segment cases');
    } finally { await page.close(); }
  });

  await scenario(g, 'assist panels: near-miss list and shopping plan equal the brute-force oracle (SPEC §8.3)', async () => {
    const page = await openApp(browser, target);
    const bad = [];
    try {
      await saveSetup(page, {});
      const cases = [
        { input: '卵ご飯', seasonings: ['salt', 'oil'], genres: ['western'] },
        { input: '卵ご飯玉ねぎ', seasonings: ['salt', 'oil'], genres: [] },
        { input: 'たまごとごはんとたまねぎ', seasonings: ['salt'], genres: ['japanese'] },
        { input: 'にんじん', seasonings: SEASONING_IDS, genres: [] },
        { input: '', seasonings: ['salt', 'oil'], genres: [] },
        { input: 'トマトケチャップ卵', seasonings: [], genres: ['korean'] },
        { input: '豚肉キムチ', seasonings: ['oil', 'soy-sauce'], genres: ['korean', 'japanese'] },
        { input: 'たまごごはんたまねぎ豚肉鶏肉キムチねぎトマト豆腐わかめスパゲッティソーセージチーズ', seasonings: SEASONING_IDS, genres: [] },
      ];
      for (const c of cases) {
        try {
          await call(page, 'click', 'open-settings');
          await page.waitFor(`__e2e.vis('setup-view')`);
          await call(page, 'setChecks', 'genre-checkbox', c.genres);
          await call(page, 'setChecks', 'seasoning-checkbox', c.seasonings);
          await call(page, 'click', 'setup-save');
          await page.waitFor(`__e2e.vis('search-view')`);
          await call(page, 'setValue', 'ingredient-input', c.input);
          await call(page, 'click', 'search-button');
          await page.waitFor(`__e2e.count('recipe-card') > 0 || __e2e.vis('no-match') || __e2e.vis('empty-input')`);
          const want = expectedAssist(c);
          eq(await call(page, 'texts', 'near-miss-item'), want.misses, 'near-miss items');
          eq(await call(page, 'vis', 'near-miss-list'), want.misses.length > 0, 'near-miss list visibility');
          eq((await call(page, 'vis', 'shopping-plan')) ? await call(page, 'text', 'shopping-plan') : null, want.plan, 'shopping plan');
          eq(await page.eval(`document.querySelectorAll('[data-testid="near-miss-item"][data-recipe-id]').length`), want.misses.length, 'every near-miss item carries data-recipe-id');
          eq(await page.eval(`document.querySelectorAll('[data-testid="near-miss-item"] button, [data-testid="near-miss-item"][data-testid="recipe-card"]').length`), 0, 'near-miss items are display-only (no buttons)');
          eq(await page.eval(`document.querySelectorAll('[data-testid="recipe-card"][data-recipe-id]').length`), (await resultState(page)).count, 'near-miss items are not counted as recipe cards');
          if (want.misses.length) has(await call(page, 'text', 'near-miss-list'), 'あと少しで作れる料理', 'heading');
        } catch (e) { bad.push(`${JSON.stringify(c.input).slice(0, 30)}: ${e.message}`); }
      }
      eq(bad, [], 'assist cases');
      noProblems(page, 'assist panels');
    } finally { await page.close(); }
  });

  await scenario(g, 'editing after a search refreshes results and both assist panels without stealing input focus', async () => {
    const page = await openApp(browser, target);
    const seasonings = ['salt', 'oil'];
    const initialInput = '卵ご飯';
    const updatedInput = '卵ご飯玉ねぎ';
    try {
      await saveSetup(page, { seasonings });
      await search(page, initialInput);
      eq((await resultState(page)).noMatch, true, 'initial input has no matches');
      eq((await call(page, 'active')).testid, 'results', 'search button moves focus to the results');
      const before = expectedAssist({ input: initialInput, seasonings, genres: [] });
      eq(await call(page, 'texts', 'near-miss-item'), before.misses, 'initial near misses');
      eq(await call(page, 'texts', 'shopping-plan'), [before.plan], 'initial shopping plan');

      await call(page, 'focus', 'ingredient-input');
      const delay = await page.eval(`new Promise((resolve) => {
        const start = performance.now();
        const observer = new MutationObserver(() => {
          observer.disconnect();
          clearTimeout(deadline);
          resolve(performance.now() - start);
        });
        const deadline = setTimeout(() => {
          observer.disconnect();
          resolve(null);
        }, 1200);
        observer.observe(document.getElementById('results'), { childList: true });
        __e2e.setValue('ingredient-input', ${JSON.stringify(updatedInput)});
      })`);
      ok(delay !== null && delay >= 250, `auto-refresh after about 300ms (got ${delay}ms)`);
      const refreshed = await resultState(page);
      eq(refreshed.cards.map((c) => c.id), ['cn-onion-egg-chahan'], 'auto-refreshed cards');
      eq(refreshed.noMatch, false, 'old no-match message is removed');
      const after = expectedAssist({ input: updatedInput, seasonings, genres: [] });
      eq(await call(page, 'texts', 'near-miss-item'), after.misses, 'near misses reflect the new input');
      eq(await call(page, 'texts', 'shopping-plan'), [after.plan], 'shopping plan reflects the new input');
      eq((await call(page, 'active')).testid, 'ingredient-input', 'auto-refresh leaves focus on the input');
      noProblems(page, 'auto-refresh');
    } finally { await page.close(); }
  });

  await scenario(g, 'IME composition cancels a pending refresh and refreshes only after commit', async () => {
    const page = await openApp(browser, target);
    try {
      await saveSetup(page, { seasonings: ['salt', 'oil'] });
      await search(page, '卵ご飯玉ねぎ');
      await page.eval(`{
        const input = document.getElementById('ingredient-input');
        input.focus();
        __e2e.setValue('ingredient-input', '卵ご飯');
        input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        input.value = 'たまご';
        input.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'たまご', isComposing: true }));
      }`);
      await new Promise((r) => setTimeout(r, 500));
      eq((await resultState(page)).cards.map((c) => c.id), ['cn-onion-egg-chahan'], 'composition leaves the old cards visible');

      await page.eval(`{
        const input = document.getElementById('ingredient-input');
        input.value = '卵';
        input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '卵' }));
      }`);
      await page.waitFor(`__e2e.vis('no-match')`, { message: 'committed input refreshes the results' });
      eq((await call(page, 'active')).testid, 'ingredient-input', 'commit leaves focus on the input');
    } finally { await page.close(); }
  });

  await scenario(g, 'saving changed settings clears results and pauses auto-refresh until another submit', async () => {
    const page = await openApp(browser, target);
    try {
      await saveSetup(page, { seasonings: ['salt', 'oil'] });
      await search(page, '卵ご飯玉ねぎ');
      eq((await resultState(page)).count, 1, 'one result before changing settings');
      await call(page, 'click', 'open-settings');
      await saveSetup(page, { seasonings: ['salt'] });
      const resultChildren = () => page.eval(`document.getElementById('results').childElementCount`);
      eq(await resultChildren(), 0, 'saving the changes clears the results and assist panels');

      await call(page, 'setValue', 'ingredient-input', '卵ご飯玉ねぎ、塩');
      await new Promise((r) => setTimeout(r, 500));
      eq(await resultChildren(), 0, 'editing after save leaves the results empty');

      await search(page, '卵ご飯玉ねぎ、塩');
      eq((await resultState(page)).noMatch, true, 'submitting again uses the new settings');
      await call(page, 'setValue', 'ingredient-input', '卵、砂糖、油');
      await page.waitFor(`__e2e.count('recipe-card') === 1`, { message: 'auto-refresh resumes after submitting again' });
      eq((await resultState(page)).cards.map((c) => c.id), ['jp-tamagoyaki'], 'resumed auto-refresh result');
    } finally { await page.close(); }
  });

  await scenario(g, 'auto-refresh restores the same focused card or focuses results when the card disappears', async () => {
    const page = await openApp(browser, target);
    try {
      await saveSetup(page, { seasonings: ['salt', 'oil'] });
      await search(page, '卵ご飯玉ねぎ', { viaEnter: true });
      eq((await call(page, 'active')).testid, 'results', 'Enter submits and focuses results');
      eq(await call(page, 'focus', 'recipe-card'), true, 'the fried rice card receives focus before refresh');

      await call(page, 'setValue', 'ingredient-input', '卵ご飯玉ねぎ砂糖');
      await page.waitFor(`__e2e.count('recipe-card') === 2`, { message: 'a second card appears after editing' });
      const active = await call(page, 'active');
      eq([active.testid, active.recipeId], ['recipe-card', 'cn-onion-egg-chahan'], 'focus is restored to the same recipe');

      await call(page, 'setValue', 'ingredient-input', '卵ご飯砂糖');
      await page.waitFor(`__e2e.count('recipe-card') === 1`, { message: 'the focused fried rice card is removed' });
      eq((await resultState(page)).cards.map((c) => c.id), ['jp-tamagoyaki'], 'only the omelet card remains');
      ok((await call(page, 'attrs', 'near-miss-item', 'data-recipe-id')).includes('cn-onion-egg-chahan'), 'the removed recipe is still listed as a near miss');
      eq((await call(page, 'active')).testid, 'results', 'focus falls back to results');
    } finally { await page.close(); }
  });

  await scenario(g, 'every recipe: its detail view lists exactly the contract ingredients and 3-7 steps', async () => {
    const page = await openApp(browser, target);
    const bad = [];
    try {
      await saveSetup(page, { seasonings: contract.items.filter((i) => i.type === 'seasoning').map((i) => i.id) });
      await search(page, contract.items.filter((i) => i.type === 'ingredient').map((i) => i.label).join('、'));
      eq((await resultState(page)).count, 10, 'all 10 recipes are makeable with everything');
      for (const r of contract.recipes) {
        try {
          await call(page, 'clickCard', r.id);
          await page.waitFor(`__e2e.vis('recipe-detail')`);
          eq(await call(page, 'text', 'detail-title'), r.name, 'title');
          eq(await call(page, 'text', 'detail-minutes'), `調理時間の目安：約${r.minutes}分`, 'minutes');
          const want = r.ingredients.map((x) => `${x.id ? itemLabel.get(x.id) : x.label}\u3000${x.amount}${x.kind === 'optional' ? '（なくてもOK）' : ''}`);
          eq([...(await call(page, 'raws', 'detail-ingredient'))].sort(), [...want].sort(), 'ingredients');
          const steps = await call(page, 'texts', 'detail-step');
          ok(steps.length >= 3 && steps.length <= 7, `steps ${steps.length}`);
          await call(page, 'click', 'detail-back');
          await page.waitFor(`__e2e.vis('search-view')`);
        } catch (e) { bad.push(`${r.id}: ${e.message}`); }
      }
      eq(bad, [], 'recipe details');
    } finally { await page.close(); }
  });

  await scenario(g, 'broken stored settings → setup view, no errors', async () => {
    const page = await openApp(browser, target);
    try {
      for (const raw of ['{bad json', 'null', '[]', '"x"', '{"version":1,"configured":"true","genres":"korean"}', '{"version":9,"configured":true}']) {
        await page.eval(`localStorage.setItem('recipe-app:v1', ${JSON.stringify(raw)}); true`);
        await page.reload();
        await page.waitFor(`!!window.RecipeApp && document.readyState === 'complete'`);
        await expectView(page, 'setup', `stored ${raw}`);
      }
      await page.eval(`localStorage.setItem('recipe-app:v1', ${JSON.stringify('{"version":1,"configured":true,"genres":["junk","korean"],"seasonings":["egg","salt"]}')}); true`);
      await page.reload();
      await page.waitFor(`!!window.RecipeApp && document.readyState === 'complete'`);
      await expectView(page, 'search', 'partially valid settings are cleaned up and used');
      const s = await call(page, 'text', 'settings-summary');
      has(s, '韓国料理', 'valid genre kept'); has(s, '塩', 'valid seasoning kept');
      ok(!s.includes('卵') && !s.includes('junk'), 'invalid ids dropped');
      noProblems(page, 'broken settings');
    } finally { await page.close(); }
  });

  await scenario(g, 'localStorage unavailable (access throws): the app still works', async () => {
    const page = await openApp(browser, target, {
      initScript: `Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('denied', 'SecurityError'); } });`,
    });
    try {
      await expectView(page, 'setup', 'first launch without storage');
      await saveSetup(page, { seasonings: ['salt', 'oil'] });
      await search(page, '卵、ご飯、玉ねぎ');
      eq((await resultState(page)).cards.map((c) => c.id), ['cn-onion-egg-chahan'], 'search works without storage');
      noProblems(page, 'no storage');
    } finally { await page.close(); }
  });

  await scenario(g, 'localStorage.setItem throws (quota): saving still moves on to the search view', async () => {
    const page = await openApp(browser, target, {
      initScript: `Storage.prototype.setItem = function () { throw new DOMException('quota', 'QuotaExceededError'); };`,
    });
    try {
      await saveSetup(page, { seasonings: ['salt', 'oil'] });
      await search(page, '卵、ご飯、玉ねぎ');
      eq((await resultState(page)).count, 1, 'search works');
      noProblems(page, 'quota');
    } finally { await page.close(); }
  });

  await scenario(g, 'mobile 360px: no horizontal scroll, 44px targets, 16px+ text, 1.5 line-height, 4.5:1 contrast', async () => {
    const page = await openApp(browser, target, { viewport: { width: 360, height: 740, mobile: true } });
    try {
      const noScroll = async (label) => {
        const m = await call(page, 'metrics');
        eq(m.clientWidth, 360, `${label}: the viewport itself must stay 360px wide`);
        ok(m.scrollWidth <= m.clientWidth && m.bodyScrollWidth <= m.clientWidth, `${label}: horizontal scroll (${JSON.stringify(m)})`);
      };
      const audit = async (label) => {
        await noScroll(label);
        const small = await call(page, 'heights');
        const tooSmall = small.filter((x) => x.h < 44);
        eq(tooSmall, [], `${label}: tap targets under 44px`);
        const ty = await call(page, 'typography');
        ok(ty.bodyFont >= 16, `${label}: body font ${ty.bodyFont}px`);
        ok(ty.ratio >= 1.5, `${label}: body line-height ratio ${ty.ratio}`);
        eq(ty.small, [], `${label}: text smaller than 16px`);
        const low = (await call(page, 'contrast')).filter((x) => x.ratio < 4.5);
        eq(low, [], `${label}: contrast below 4.5:1`);
        eq(await call(page, 'a11y'), [], `${label}: a11y basics`);
      };
      await audit('setup');
      await page.screenshot(path.join(outDir, `${target.kind}-m1-setup.png`));
      await saveSetup(page, { genres: ['korean', 'japanese'], seasonings: contract.items.filter((i) => i.type === 'seasoning').map((i) => i.id) });
      await audit('search (empty)');
      await search(page, contract.items.filter((i) => i.type === 'ingredient').map((i) => i.label).join('、'));
      eq((await resultState(page)).count, 10, '10 cards');
      await audit('search (10 results)');
      await page.screenshot(path.join(outDir, `${target.kind}-m2-results.png`));
      await call(page, 'clickCard', 'jp-oyakodon');
      await page.waitFor(`__e2e.vis('recipe-detail')`);
      await audit('detail');
      await page.screenshot(path.join(outDir, `${target.kind}-m3-detail.png`));
      await call(page, 'click', 'detail-back');
      await page.waitFor(`__e2e.vis('search-view')`);
      await search(page, 'にんじん');
      eq((await resultState(page)).noMatch, true, 'the screen being audited really is the no-match screen');
      await audit('no-match + unrecognized notice');
      await page.screenshot(path.join(outDir, `${target.kind}-m4-nomatch.png`));
      await search(page, '');
      eq((await resultState(page)).empty, true, 'the screen being audited really is the empty-input screen');
      await audit('empty-input');
      await page.screenshot(path.join(outDir, `${target.kind}-m5-empty.png`));
      noProblems(page, 'mobile');
    } finally { await page.close(); }
  });

  await scenario(g, 'desktop 1000px: layout stays readable (no horizontal scroll, content not stretched)', async () => {
    const page = await openApp(browser, target, { viewport: { width: 1000, height: 800 } });
    try {
      await saveSetup(page, { seasonings: ['salt', 'oil'] });
      await search(page, '卵、ご飯、玉ねぎ');
      const m = await call(page, 'metrics');
      ok(m.scrollWidth <= m.clientWidth, `horizontal scroll (${JSON.stringify(m)})`);
      const w = await page.eval(`Math.round(document.querySelector('[data-testid="recipe-card"]').getBoundingClientRect().width)`);
      ok(w <= 760, `recipe card is ${w}px wide; the content column must be at most ~720px`);
      await page.screenshot(path.join(outDir, `${target.kind}-d1-results.png`));
    } finally { await page.close(); }
  });
}

// ---------- main ----------
const server = await startServer();
const port = server.address().port;
const browser = await Browser.launch();
console.log(`browser: ${browser.version}  (${browser.exe})`);
try {
  const targets = [
    { name: 'http-subpath', kind: 'http', origin: `http://127.0.0.1:${port}`, url: `http://127.0.0.1:${port}${SUBPATH}` },
    { name: 'file', kind: 'file', origin: null, url: pathToFileURL(path.join(root, 'index.html')).href },
  ];
  for (const t of targets) {
    console.log(`\n== ${t.name}: ${t.url}`);
    await suite(browser, t);
  }
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.pass);
console.log(`\ne2e: ${results.length} scenarios, ${results.length - failed.length} passed, ${failed.length} failed`);
console.log(`screenshots: ${outDir}`);
if (failed.length) {
  for (const f of failed) console.log(` - ${f.group} / ${f.name}`);
  process.exit(1);
}
