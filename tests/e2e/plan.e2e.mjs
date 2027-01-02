import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { after, test } from 'node:test';
import { Browser } from './cdp.mjs';
import Catalog from '../../src/catalog.js';
import PantryCore from '../../pantry/pantry-core.js';
import Nutrition from '../../nutrition/nutrition-core.js';

const path = '/team-dev-workspace/';
const planKey = 'recipe-app:plan:v1';
const pantryKey = 'recipe-app:pantry:v1';
const profileKey = 'recipe-app:profile:v1';
const mime = { html: 'text/html', css: 'text/css', js: 'text/javascript' };
const assets = new Map([
  'index.html', 'styles.css', 'src/catalog.js', 'src/segment.js', 'src/search.js', 'src/planner.js',
  'i18n/i18n-core.js', 'i18n/m-static.js', 'i18n/m-app.js', 'i18n/m-ai.js', 'i18n/m-pantry.js',
  'i18n/m-plan.js', 'i18n/m-health.js', 'i18n/m-data.js', 'i18n/i18n.js', 'i18n/i18n.css',
  'src/storage.js', 'src/app.js', 'recommend/config.js', 'recommend/recommend-core.js',
  'recommend/recommend.js', 'recommend/recommend.css', 'pantry/pantry-core.js', 'pantry/pantry.js',
  'pantry/pantry.css', 'photo/photo-core.js', 'photo/photo.js', 'photo/photo.css',
  'profile/profile-core.js', 'profile/profile-ui-core.js', 'profile/profile.js', 'profile/profile.css',
  'plan/plan-core.js', 'plan/plan-ui-core.js', 'plan/plan.js', 'plan/plan.css',
  'shopping/shopping-core.js', 'shopping/shopping.js', 'shopping/shopping.css',
  'nutrition/nutrition-core.js', 'substitute/substitute-core.js',
  'detail/detail-health-core.js', 'detail/detail-health.js', 'detail/detail-health.css',
].map((name) => [path + name, {
  type: mime[name.split('.').at(-1)], body: fs.readFileSync(new URL(`../../${name}`, import.meta.url)),
}]));

const browser = await Browser.launch();
after(() => browser.close());
const server = http.createServer((req, res) => {
  const asset = assets.get(req.url);
  if (req.method !== 'GET' || !asset) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': `${asset.type}; charset=utf-8`, 'cache-control': 'no-store' });
  res.end(asset.body);
});
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
after(() => new Promise((resolve) => server.close(resolve)));
const origin = `http://127.0.0.1:${server.address().port}`;

function scenario(name, run, viewport) {
  test(name, { timeout: 20_000 }, async (t) => {
    const page = await browser.newPage({
      origin, viewport,
      initScript: `window.__RECOMMEND_AI_DISABLED__ = true;
        document.addEventListener('securitypolicyviolation', (event) => {
          console.error('CSP violation', event.violatedDirective, event.blockedURI);
        });`,
    });
    t.after(async () => {
      try {
        assert.deepEqual(page.problems, [], 'browser problems');
        assert.ok(page.requests.every((url) => url === 'data:,' ||
          (url.startsWith(origin) && assets.has(url.slice(origin.length)))), 'requests are public assets');
      } finally {
        await page.close();
      }
    });
    await page.goto(`${origin}${path}index.html`);
    await click(page, 'setup-save');
    await run(page);
  });
}

const call = (page, method, ...args) => page.eval(`__e2e.${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`);
const click = (page, id, index = 0) => call(page, 'click', id, index);
const raw = (page, id, index = 0) => call(page, 'raw', id, index);
const count = (page, id) => call(page, 'count', id);
const visible = (page, id) => call(page, 'vis', id);
const value = (page, id, input) => call(page, 'setValue', id, input);
const active = async (page) => (await call(page, 'active')).testid;
const select = (id) => `document.querySelector('[data-testid="${id}"]')`;
const open = (page) => click(page, 'open-plan');
const stored = (page, key = planKey) => page.eval(`JSON.parse(localStorage.getItem(${JSON.stringify(key)}))`);
const seed = (page, key, text) => page.eval(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(text)})`);
const withSlots = (slots) => ({ version: 1, slots });
const slot = (recipeId, servings = 2) => ({ recipeId, servings });
const emptyProfile = { version: 1, allergens: [], avoid: [], goals: [], genres: [], servings: null, maxMinutes: null };
const note = '在庫と条件から、決まった規則で作った一つの案です。栄養の釣り合いは見ていません。好きなように入れ替えてください。';
const servingsError = '人数は1〜10の整数で入力してください。';
const eggRecipes = new Set(['kr-kimchi-chahan', 'kr-egg-soup', 'cn-onion-egg-chahan', 'cn-tomato-egg',
  'jp-oyakodon', 'jp-tamagoyaki', 'west-cheese-omelet']);
const labels = new Map(Catalog.RECIPES.map(({ id, name, minutes }) => [id, `${name}　約${minutes}分`]));

function stock(rows) {
  let pantry = PantryCore.emptyPantry();
  for (const [name, quantity, unit] of rows) {
    const added = PantryCore.addItem(pantry, { name, quantity, unit });
    assert.equal(added.ok, true, name);
    pantry = added.pantry;
  }
  return pantry;
}

async function setup(page, { slots, items, profile } = {}) {
  if (slots) await seed(page, planKey, JSON.stringify(withSlots(slots)));
  if (items) await seed(page, pantryKey, JSON.stringify(stock(items)));
  if (profile) await seed(page, profileKey, JSON.stringify({ ...emptyProfile, ...profile }));
  await page.reload();
  await open(page);
}

async function choose(page, id) {
  const index = (await call(page, 'raws', 'plan-pick-recipe')).indexOf(labels.get(id));
  assert.notEqual(index, -1, id);
  await click(page, 'plan-pick-recipe', index);
}

async function listedRow(page, id, attribute, name) {
  const rows = await call(page, 'raws', id);
  const index = rows.findIndex((row) => row.startsWith(name));
  assert.notEqual(index, -1, name);
  return { state: await call(page, 'attr', id, attribute, index), text: rows[index] };
}

scenario('入口、フォーカス、1 日と 7 日の切り替え、範囲外の枠の保持', async (page) => {
  assert.equal(await visible(page, 'plan-view'), false);
  assert.equal(await raw(page, 'open-plan'), '食事を計画する');
  assert.equal(await page.eval(`${select('open-profile')}.nextElementSibling === ${select('open-plan')}`), true);
  const later = { '7:dinner': slot('jp-tamagoyaki') };
  await setup(page, { slots: later });
  assert.equal((await call(page, 'active')).id, 'plan-title');
  assert.equal(await page.eval('document.activeElement.textContent'), '食事の計画');
  for (const id of ['search-view', 'setup-view', 'recipe-detail', 'pantry-view', 'photo-view', 'profile-view']) {
    assert.equal(await visible(page, id), false, id);
  }
  assert.equal(await count(page, 'plan-slot'), 3);
  assert.equal(await raw(page, 'plan-hidden-note'), '2日目以降の計画は、7日に戻すと見られます。');
  await click(page, 'plan-days-7');
  assert.equal(await count(page, 'plan-day'), 7);
  assert.deepEqual(await call(page, 'attrs', 'plan-slot', 'data-meal'),
    Array.from({ length: 7 }, () => ['breakfast', 'lunch', 'dinner']).flat());
  assert.equal(await count(page, 'plan-slot'), 21);
  assert.equal(await visible(page, 'plan-hidden-note'), false);
  await click(page, 'plan-days-1');
  assert.equal(await count(page, 'plan-slot'), 3);
  assert.equal(await visible(page, 'plan-hidden-note'), true);
  assert.deepEqual(await stored(page), withSlots(later));
  await click(page, 'plan-days-7');
  assert.match(await raw(page, 'plan-slot', 20), /卵焼き/u);
  await click(page, 'plan-back');
  assert.equal(await active(page), 'open-plan');
  assert.equal(await visible(page, 'search-view'), true);
});

scenario('枠ごとの人数、保存と復元、置き換え、個別と全枠の解除', async (page) => {
  await setup(page, { profile: { servings: 3 } });
  assert.equal(await call(page, 'value', 'plan-servings'), '3');
  assert.equal(await raw(page, 'plan-empty'), '料理を選ぶか、「自動で提案する」を押してください。');
  await click(page, 'plan-pick');
  assert.equal(await count(page, 'plan-pick-recipe'), 10);
  assert.equal(await call(page, 'value', 'plan-pick-servings'), '3');
  assert.equal(await page.eval(`${select('plan-picker')}.parentElement === ${select('plan-slot')}`), true);
  await page.eval(`${select('plan-pick-servings')}.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Escape', isComposing: true, bubbles: true, cancelable: true,
  }))`);
  assert.equal(await visible(page, 'plan-picker'), true);
  await page.eval(`${select('plan-pick-servings')}.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Escape', bubbles: true, cancelable: true,
  }))`);
  assert.equal(await visible(page, 'plan-picker'), false);
  assert.equal(await active(page), 'plan-pick');
  await click(page, 'plan-pick');
  for (const invalid of ['', '0', '11', '1.5', '1e1']) {
    await value(page, 'plan-pick-servings', invalid);
    await choose(page, 'jp-tamagoyaki');
    assert.equal(await raw(page, 'plan-servings-error'), servingsError);
    assert.equal(await call(page, 'attr', 'plan-servings-error', 'role'), 'alert');
    assert.equal(await active(page), 'plan-pick-servings');
    assert.equal(await stored(page), null);
  }
  await value(page, 'plan-pick-servings', '４');
  await choose(page, 'jp-tamagoyaki');
  assert.equal(await active(page), 'plan-pick');
  assert.equal(await visible(page, 'plan-picker'), false);
  assert.deepEqual(await stored(page), withSlots({ '1:breakfast': slot('jp-tamagoyaki', 4) }));
  await page.reload();
  await open(page);
  assert.equal(await raw(page, 'plan-slot'), '朝卵焼き（4人）料理を選ぶはずす');
  await click(page, 'plan-pick');
  await choose(page, 'jp-tofu-miso-soup');
  assert.deepEqual(await stored(page), withSlots({ '1:breakfast': slot('jp-tofu-miso-soup', 3) }));
  assert.equal(await call(page, 'attr', 'plan-clear', 'aria-label'), '1日目の朝の料理をはずす');
  await click(page, 'plan-clear');
  assert.deepEqual(await stored(page), withSlots({}));
  await click(page, 'plan-days-7');
  await click(page, 'plan-pick', 20);
  await choose(page, 'jp-tamagoyaki');
  await click(page, 'plan-days-1');
  const describedBy = await call(page, 'attr', 'plan-clear-all', 'aria-describedby');
  assert.equal(await page.eval(`document.getElementById(${JSON.stringify(describedBy)}).textContent`),
    '押すと、すべての枠の料理がはずれます。');
  await click(page, 'plan-clear-all');
  assert.deepEqual(await stored(page), withSlots({}));
  assert.equal(await visible(page, 'plan-hidden-note'), false);
});

scenario('アレルギーと避けたい食材、時間のバッジ、保存済みの条件違反', async (page) => {
  const eggs = { '1:breakfast': slot('jp-tamagoyaki') };
  await setup(page, { slots: eggs, profile: {
    allergens: ['egg'], avoid: [{ name: '豚肉', ingredientId: 'pork' }], maxMinutes: 10,
  } });
  assert.equal(await raw(page, 'plan-slot-conflict'), 'この料理は、今の条件に合いません（卵（アレルギー））');
  assert.deepEqual(await stored(page), withSlots(eggs));
  await click(page, 'plan-pick', 1);
  assert.equal(await count(page, 'plan-pick-recipe'), 2);
  assert.equal(await count(page, 'plan-pick-blocked'), 8);
  const blocked = await call(page, 'raws', 'plan-pick-blocked');
  assert.ok(blocked.some((text) => text.includes('豚肉（避けたい食材）')));
  for (const recipe of Catalog.RECIPES.filter(({ id }) => eggRecipes.has(id))) {
    assert.ok(blocked.includes(`${recipe.name}：条件に合いません（卵（アレルギー））`), recipe.name);
  }
  assert.equal(await page.eval(`${select('plan-picker')}.querySelector('[data-testid="plan-pick-blocked"]:is(button), [data-testid="plan-pick-blocked"] button') === null`), true);
  assert.equal(await raw(page, 'plan-pick-time-badge'), '時間の条件（10分）を超えます');
  await choose(page, 'west-napolitan');
  assert.equal((await stored(page)).slots['1:lunch'].recipeId, 'west-napolitan');
  await click(page, 'plan-back');
  await page.eval('delete window.ProfileUI');
  await open(page);
  await click(page, 'plan-pick');
  assert.equal(await count(page, 'plan-pick-recipe'), 10);
});

scenario('提案の確認・取り消し、食材条件と時間上限、範囲外の枠を保持', async (page) => {
  const before = { '1:breakfast': slot('jp-tamagoyaki'), '7:dinner': slot('jp-tamagoyaki') };
  await setup(page, { slots: before, items: [['卵', 6, '個'], ['ご飯', 500, 'g'], ['キムチ', 200, 'g']],
    profile: { allergens: ['egg'], maxMinutes: 10 } });
  await value(page, 'plan-servings', '0');
  await click(page, 'plan-suggest');
  assert.equal(await visible(page, 'plan-suggest-confirm'), false);
  assert.equal(await raw(page, 'plan-servings-error'), servingsError);
  await value(page, 'plan-servings', '2');
  await click(page, 'plan-suggest');
  assert.match(await raw(page, 'plan-suggest-confirm'), /今の計画を、提案で置き換えます。/u);
  await click(page, 'plan-suggest-cancel');
  assert.deepEqual(await stored(page), withSlots(before));
  await click(page, 'plan-suggest');
  await click(page, 'plan-suggest-apply');
  const { slots } = await stored(page);
  assert.deepEqual(slots['7:dinner'], before['7:dinner']);
  assert.deepEqual(['breakfast', 'lunch', 'dinner'].map((meal) => slots[`1:${meal}`]),
    Array(3).fill(slot('jp-tofu-miso-soup')));
  assert.equal(await raw(page, 'plan-suggest-note'), note);
});

scenario('空の在庫と十分な在庫、提案の候補がないときの保存', async (page) => {
  await open(page);
  await click(page, 'plan-suggest');
  assert.equal(await visible(page, 'plan-suggest-confirm'), false);
  assert.equal(Object.keys((await stored(page)).slots).length, 3);
  assert.equal(await raw(page, 'plan-summary'), '足りる0品／足りない0品／在庫に登録がない1品／確認が必要0品');
  await setup(page, { slots: {}, items: [
    ['卵', 12, '個'], ['ご飯', 1200, 'g'], ['キムチ', 600, 'g'], ['豚肉', 600, 'g'],
    ['ねぎ', 60, 'cm'], ['玉ねぎ', 10, '個'], ['トマト', 12, '個'], ['鶏肉', 600, 'g'],
    ['豆腐', 4, '丁'], ['わかめ'], ['スパゲッティ', 600, 'g'], ['ソーセージ', 12, '本'], ['チーズ', 360, 'g'],
  ] });
  const pantryBefore = await stored(page, pantryKey);
  await click(page, 'plan-suggest');
  assert.equal(await raw(page, 'plan-summary'), '足りる8品／足りない0品／在庫に登録がない0品／確認が必要0品');
  assert.equal(await raw(page, 'plan-shopping-empty'), '買い足すものはありません。');
  assert.deepEqual(await stored(page, pantryKey), pantryBefore);
  const before = await stored(page);
  await setup(page, { profile: { maxMinutes: 5 } });
  await click(page, 'plan-suggest');
  await click(page, 'plan-suggest-apply');
  assert.equal(await raw(page, 'plan-suggest-none'), '条件に合う料理が見つかりませんでした。');
  assert.deepEqual(await stored(page), before);
});

scenario('E1 の在庫と買い足し、コピー成功と失敗', async (page) => {
  await setup(page, { slots: { '1:dinner': slot('kr-kimchi-chahan'), '2:lunch': slot('cn-onion-egg-chahan') },
    items: [['ご飯', 500, 'g'], ['卵', 6, '個'], ['キムチ', 200, 'g']] });
  assert.equal(await raw(page, 'plan-summary'), '足りる2品／足りない1品／在庫に登録がない1品／確認が必要0品');
  const rice = await listedRow(page, 'plan-ingredient', 'data-status', 'ご飯');
  assert.equal(rice.state, 'short');
  assert.equal(rice.text, 'ご飯必要　800 g／在庫　500 g300 g足りません1日目夜・2日目昼で使います');
  assert.deepEqual(await call(page, 'attrs', 'plan-shopping-item', 'data-reason'), ['short', 'missing']);
  assert.match(await raw(page, 'plan-shopping-item'), /ご飯.*300 g.*足りない分です/u);
  assert.equal(await raw(page, 'plan-shopping-item', 1), '玉ねぎ　0.5個　在庫に登録がありません');
  await page.eval(`Object.defineProperty(navigator, 'clipboard', { configurable: true,
    value: { writeText: async (text) => { window.planCopied = text; } },
  })`);
  await click(page, 'plan-shopping-copy');
  await page.waitFor("document.querySelector('#plan-copy-status').textContent === 'コピーしました。'");
  const memo = await page.eval('window.planCopied');
  assert.equal(memo, 'ご飯　300 g\n玉ねぎ　0.5個');
  await page.eval("navigator.clipboard.writeText = async () => { throw new Error('unavailable'); }");
  await click(page, 'plan-shopping-copy');
  await page.waitFor("__e2e.vis('plan-shopping-text')");
  assert.equal(await call(page, 'value', 'plan-shopping-text'), memo);
  assert.equal(await active(page), 'plan-shopping-text');
  assert.equal(await page.eval(`${select('plan-shopping-text')}.selectionEnd`), memo.length);
  assert.doesNotMatch(await raw(page, 'plan-view'), /price|cost|yen|円|¥|￥|価格|原価|金額|安全|最適|問題ありません/iu);
});

scenario('E2 の二重消費と E4 の要確認を、別の状態として表示', async (page) => {
  await setup(page, { slots: { '1:breakfast': slot('jp-tamagoyaki'), '1:lunch': slot('west-cheese-omelet') },
    items: [['卵', 6, '個']] });
  const egg = await listedRow(page, 'plan-ingredient', 'data-status', '卵');
  assert.equal(egg.state, 'short');
  assert.equal(egg.text, '卵必要　8個／在庫　6個2個足りません1日目朝・1日目昼で使います');
  assert.equal(await raw(page, 'plan-uses'), '1日目朝・1日目昼で使います');
  await setup(page, { slots: { '1:dinner': slot('jp-tofu-miso-soup') }, items: [['豆腐']] });
  const tofu = await listedRow(page, 'plan-ingredient', 'data-status', '豆腐');
  assert.equal(tofu.state, 'unknown');
  assert.match(tofu.text, /0\.5丁.*在庫の量は未設定.*在庫の量を確認してください/u);
  assert.doesNotMatch(tofu.text, /足ります/u);
  assert.deepEqual(await call(page, 'attrs', 'plan-shopping-item', 'data-reason'), ['check', 'missing']);
  assert.equal(await raw(page, 'plan-shopping-item', 1), 'わかめ　量は、レシピで確認してください　在庫に登録がありません');
  await setup(page, { items: [['豆腐'], ['わかめ']] });
  assert.equal(await count(page, 'plan-shopping-item'), 1);
  assert.equal(await raw(page, 'plan-shopping-item'), '豆腐　在庫の量を確認してください（買う量ではありません）');
  assert.equal(await visible(page, 'plan-shopping-empty'), false);
  await page.eval("Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })");
  await click(page, 'plan-shopping-copy');
  await page.waitFor("__e2e.vis('plan-shopping-text')");
  assert.equal(await call(page, 'value', 'plan-shopping-text'), '確認：豆腐');
  assert.doesNotMatch(await raw(page, 'plan-view'), /買い足すものはありません/u);
});

scenario('E7 と保存されたタグ文字列、在庫の画面への移動', async (page) => {
  const markup = '<img src=x onerror=window.hit=1>';
  await setup(page, { slots: { '1:dinner': slot(markup) }, items: [[markup]] });
  assert.equal(await raw(page, 'plan-unknown-recipe'), 'この料理は、今は見つかりません');
  assert.ok((await raw(page, 'plan-slot', 2)).includes(markup));
  assert.equal(await raw(page, 'plan-summary'), '足りる0品／足りない0品／在庫に登録がない0品／確認が必要0品／見つからない料理1件（集計に入れていません）');
  assert.deepEqual(await stored(page), withSlots({ '1:dinner': slot(markup) }));
  await click(page, 'plan-to-pantry');
  assert.equal(await visible(page, 'plan-view'), false);
  assert.ok((await raw(page, 'pantry-item-name')).includes(markup));
  assert.equal(await page.eval('!window.hit && !document.querySelector("#plan-view img, #pantry-view img")'), true);
});

scenario('壊れた保存値から復帰し、保存失敗でも現在の枠に反映する', async (page) => {
  for (const text of ['{', JSON.stringify({ version: 2, slots: { '1:lunch': slot('jp-tamagoyaki') } })]) {
    await seed(page, planKey, text);
    await page.reload();
    await open(page);
    assert.equal(await count(page, 'plan-clear'), 0);
    assert.equal(await visible(page, 'plan-empty'), true);
  }
  await setup(page, { slots: { '1:lunch': slot('jp-tamagoyaki'), '1:dinner': slot('jp-tofu-miso-soup', 0) } });
  assert.equal(await count(page, 'plan-clear'), 1);
  const before = await stored(page);
  await page.eval(`(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === ${JSON.stringify(planKey)}) throw new Error('unavailable');
      return setItem.call(this, key, value);
    };
  })()`);
  await click(page, 'plan-pick', 2);
  await choose(page, 'jp-tofu-miso-soup');
  assert.equal(await count(page, 'plan-clear'), 2);
  assert.equal(await raw(page, 'plan-storage-warning'), 'この端末では保存できません。ページを閉じると消えます。');
  assert.deepEqual(await stored(page), before);
});

async function tabTo(page, id) {
  for (let presses = 0; presses < 24 && await active(page) !== id; presses += 1) await page.key('Tab');
  assert.equal(await active(page), id, `Tab reaches ${id}`);
}

async function auditMobile(page) {
  const { clientWidth, scrollWidth, bodyScrollWidth } = await call(page, 'metrics');
  assert.equal(clientWidth, 360);
  assert.ok(Math.max(scrollWidth, bodyScrollWidth) <= clientWidth, 'no horizontal scrolling');
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('#plan-view input, #plan-view button, #plan-view textarea'))
    .filter((el) => el.getClientRects().length > 0).filter((el) => {
      const target = el.matches('[type="radio"]') ? el.labels[0] : el;
      const { width, height } = target.getBoundingClientRect();
      return width < 44 || height < 44 || parseFloat(getComputedStyle(target).fontSize) < 16;
    }).map((el) => el.dataset.testid)`), []);
  assert.deepEqual((await call(page, 'contrast')).filter(({ ratio }) => ratio < 4.5), []);
  assert.deepEqual((await call(page, 'typography')).small, []);
  assert.deepEqual(await call(page, 'a11y'), []);
}

scenario('360px 幅でキーボードだけで料理を選び、提案を適用し、買い物メモに進む', async (page) => {
  await tabTo(page, 'open-plan');
  await page.key('Enter');
  await auditMobile(page);
  await tabTo(page, 'plan-pick');
  assert.equal(await page.eval(`(() => {
    const css = getComputedStyle(document.activeElement);
    return parseFloat(css.outlineWidth) > 0 && css.outlineStyle !== 'none' && css.outlineColor !== 'rgba(0, 0, 0, 0)';
  })()`), true);
  await page.key('Enter');
  await auditMobile(page);
  await tabTo(page, 'plan-pick-recipe');
  await page.key('Enter');
  await tabTo(page, 'plan-suggest');
  await page.key('Enter');
  assert.equal(await active(page), 'plan-suggest-cancel');
  const shiftTab = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 };
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...shiftTab });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...shiftTab });
  assert.equal(await active(page), 'plan-suggest-apply');
  await page.key('Enter');
  assert.equal(await raw(page, 'plan-suggest-note'), note);
  await tabTo(page, 'plan-shopping-copy');
  await page.eval("Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })");
  await page.key('Enter');
  await page.waitFor("__e2e.vis('plan-shopping-text')");
  await auditMobile(page);
  assert.equal(await active(page), 'plan-shopping-text');
}, { width: 360, height: 800, mobile: true });

const mixedNutritionSlots = {
  '1:breakfast': slot('jp-tamagoyaki', 1), '1:lunch': slot('west-napolitan', 2),
  '1:dinner': slot('jp-tofu-miso-soup', 1), '2:dinner': slot('gone', 1),
};
const mixedNutritionRows = ['エネルギー　854 kcal', 'たんぱく質　38.6 g', '脂質　13.9 g', '炭水化物　151.2 g'];
const porkNutritionRows = ['エネルギー　259 kcal', 'たんぱく質　18.9 g', '脂質　19.3 g', '炭水化物　4.4 g'];
const { ESTIMATE_NOTE, NUTRIENTS, SOURCES, estimatePlan } = Nutrition;
const nutritionSources = (page) => call(page, 'raws', 'plan-nutrition-source');
const nutrientRows = (page) => call(page, 'raws', 'plan-nutrient');
const uncountedRows = (page, day) => page.eval(`Array.from(document.querySelectorAll(
  '[data-testid="plan-nutrition-day"][data-day="${day}"] [data-testid="plan-nutrition-uncounted"] > li'
), (row) => row.textContent)`);
const nutritionNodes = (page) => page.eval('document.querySelectorAll(\'[data-testid^="plan-nutri"]\').length');

scenario('7 日表示の栄養の目安、数えていない枠と材料、注記と出典', async (page) => {
  await setup(page, { slots: mixedNutritionSlots });
  await click(page, 'plan-days-7');
  assert.deepEqual(await call(page, 'attrs', 'plan-nutrition-day', 'data-day'), ['1', '2']);
  assert.deepEqual(await nutrientRows(page), mixedNutritionRows);
  assert.equal(await page.eval(`${select('plan-nutrition-day')}.querySelector('h4').textContent`),
    '栄養の目安（この日の計画の人数ぶんの合計）');
  assert.equal(await page.eval(`${select('plan-nutrition-day')}.previousElementSibling.dataset.meal`), 'dinner');
  assert.deepEqual(await call(page, 'raws', 'plan-nutrition-partial'),
    ['計算に入れていない料理・材料があります。この数字は、計算に入れた分だけの合計です。']);
  assert.deepEqual(await uncountedRows(page, 1), [
    '昼のナポリタン：一部の材料（ソーセージ）は、計算に入れていません',
    '夜の豆腐とわかめのみそ汁：量が分かる材料がないため、計算に入れていません',
  ]);
  assert.deepEqual(await uncountedRows(page, 2), ['夜：見つからない料理（計算に入れていません）']);
  assert.equal(await raw(page, 'plan-nutrition-none'), 'この日は、量が分かる材料がないため、栄養の目安は出せません。');
  assert.equal(await raw(page, 'plan-nutrition-piece'), '個数の材料は、1個の重さの目安（米国の標準の大きさ）で計算しています。');
  assert.equal(await raw(page, 'plan-nutrition-note'), ESTIMATE_NOTE);
  assert.deepEqual(await nutritionSources(page), [SOURCES.mext, SOURCES.usda]);
  assert.equal(await page.eval(`${select('plan-evaluation')}.lastElementChild === ${select('plan-nutrition-footer')}`), true);
  assert.equal(await page.eval(`document.querySelectorAll('[data-testid^="plan-nutrition-"] :is(button, input, a)').length`), 0);
});

scenario('1 日に切り替えると後日の栄養の領域と出典が消え、保存された枠は残る', async (page) => {
  await setup(page, { slots: mixedNutritionSlots });
  await click(page, 'plan-days-7');
  await click(page, 'plan-days-1');
  assert.deepEqual(await call(page, 'attrs', 'plan-nutrition-day', 'data-day'), ['1']);
  assert.equal(await call(page, 'exists', 'plan-nutrition-day'), 1);
  assert.deepEqual(await stored(page), withSlots(mixedNutritionSlots));
  const slots = { '1:breakfast': slot('kr-pork-kimchi', 1), '2:lunch': slot('jp-tamagoyaki', 1) };
  await setup(page, { slots });
  await click(page, 'plan-days-7');
  assert.deepEqual(await nutritionSources(page), [SOURCES.mext, SOURCES.usda]);
  await click(page, 'plan-days-1');
  assert.deepEqual(await nutrientRows(page), porkNutritionRows);
  assert.deepEqual(await nutritionSources(page), [SOURCES.mext]);
  assert.deepEqual(await stored(page), withSlots(slots));
});

scenario('数えられた料理だけの日には、数えていないものの告知がない', async (page) => {
  await setup(page, { slots: { '1:breakfast': slot('kr-pork-kimchi', 1) } });
  assert.deepEqual(await nutrientRows(page), porkNutritionRows);
  assert.equal(await call(page, 'exists', 'plan-nutrition-partial'), 0);
  assert.equal(await call(page, 'exists', 'plan-nutrition-uncounted'), 0);
  assert.equal(await call(page, 'exists', 'plan-nutrition-piece'), 0);
  assert.deepEqual(await nutritionSources(page), [SOURCES.mext]);
});

scenario('枠のない計画には栄養の領域がない', async (page) => {
  await setup(page, { slots: {} });
  assert.equal(await raw(page, 'plan-evaluation'), '料理を選ぶか、「自動で提案する」を押してください。');
  assert.equal(await nutritionNodes(page), 0);
  await click(page, 'plan-days-7');
  assert.equal(await nutritionNodes(page), 0);
});

scenario('料理をはずし、人数を指定して提案すると、栄養の数字が作り直される', async (page) => {
  await setup(page, { slots: { '1:breakfast': slot('jp-tamagoyaki', 1) }, items: [['卵', 60, '個']] });
  assert.equal(await raw(page, 'plan-nutrient'), 'エネルギー　142 kcal');
  await click(page, 'plan-clear');
  assert.equal(await nutritionNodes(page), 0);
  await value(page, 'plan-servings', '3');
  await click(page, 'plan-suggest');
  assert.equal(await visible(page, 'plan-suggest-note'), true);
  const plan = await stored(page);
  assert.deepEqual(Object.values(plan.slots).map(({ servings }) => servings), [3, 3, 3]);
  const [{ total }] = estimatePlan(plan, Catalog.RECIPES).days;
  const rows = await nutrientRows(page);
  assert.deepEqual(rows, NUTRIENTS.map(({ id, label, unit }) => `${label}　${total[id]} ${unit}`));
  assert.notEqual(rows[0], 'エネルギー　142 kcal');
  assert.equal(await count(page, 'plan-nutrition-footer'), 1);
});

scenario('推定関数がない場合も料理を選べる', async (page) => {
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    document.addEventListener('DOMContentLoaded', () => { delete window.RecipeApp.estimatePlan; }, { once: true });
  ` });
  await setup(page, { slots: { '1:breakfast': slot('jp-tamagoyaki', 1) } });
  assert.equal(await page.eval('typeof window.RecipeApp.estimatePlan'), 'undefined');
  assert.equal(await count(page, 'plan-clear'), 1);
  assert.equal(await nutritionNodes(page), 0);
  await click(page, 'plan-pick', 1);
  await choose(page, 'kr-pork-kimchi');
  assert.equal((await stored(page)).slots['1:lunch'].recipeId, 'kr-pork-kimchi');
  assert.equal(await nutritionNodes(page), 0);
});

scenario('360px 幅でキーボードを使って料理を選ぶと、栄養の目安が表示される', async (page) => {
  await tabTo(page, 'open-plan');
  await page.key('Enter');
  await tabTo(page, 'plan-pick');
  await page.key('Enter');
  await tabTo(page, 'plan-pick-recipe');
  await page.key('Enter');
  await tabTo(page, 'plan-suggest');
  assert.equal(await count(page, 'plan-nutrient'), 4);
  assert.equal(await page.eval(`parseFloat(getComputedStyle(${select('plan-nutrition-day')}.querySelector('h4')).fontSize) >= 16`), true);
  await auditMobile(page);
}, { width: 360, height: 800, mobile: true });
