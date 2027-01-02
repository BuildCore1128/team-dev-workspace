import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { after, test } from 'node:test';
import { Browser } from './cdp.mjs';
import PantryCore from '../../pantry/pantry-core.js';
import PlanCore from '../../plan/plan-core.js';
import ShoppingCore from '../../shopping/shopping-core.js';

const path = '/team-dev-workspace/';
const { PANTRY_STORAGE_KEY: pantryKey } = PantryCore;
const { PLAN_STORAGE_KEY: planKey } = PlanCore;
const { SHOPPING_STORAGE_KEY: shoppingKey } = ShoppingCore;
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
const visible = (page, id) => call(page, 'vis', id);
const value = (page, id, input) => call(page, 'setValue', id, input);
const active = (page) => call(page, 'active');
const select = (id) => `document.querySelector('[data-testid="${id}"]')`;
const open = (page) => click(page, 'open-shopping');
const stored = (page, key = shoppingKey) => page.eval(`JSON.parse(localStorage.getItem(${JSON.stringify(key)}))`);
const seed = (page, key, text) => page.eval(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(text)})`);
const names = (page) => call(page, 'raws', 'shopping-item-name');
const planMessages = (page) => page.eval(`Array.from(${select('plan-shopping-save-status')}.children, (p) => p.textContent)`);

async function submit(page, name, quantity = '', unit = '') {
  await value(page, 'shopping-name', name);
  await value(page, 'shopping-quantity', quantity);
  await value(page, 'shopping-unit', unit);
  await click(page, 'shopping-submit');
}

scenario('S1 検索から空の買い物リストを開き、検索に戻る', async (page) => {
  assert.equal(await visible(page, 'shopping-view'), false);
  await open(page);
  assert.equal(await visible(page, 'search-view'), false);
  assert.equal((await active(page)).id, 'shopping-title');
  assert.equal(await raw(page, 'shopping-empty'),
    'まだ何も入っていません。食事の計画の「買い物リストに入れる」か、上のフォームから追加してください。');
  assert.equal(await raw(page, 'shopping-count'), '0品');
  assert.equal(await visible(page, 'shopping-copy'), false);
  await click(page, 'shopping-back');
  assert.equal(await visible(page, 'shopping-view'), false);
  assert.equal(await visible(page, 'search-view'), true);
  assert.equal((await active(page)).testid, 'open-shopping');
});

scenario('S2 手入力の保存・再読み込みと、重複・量・単位のエラー', async (page) => {
  await open(page);
  await submit(page, '卵', '4', '個');
  assert.equal((await active(page)).testid, 'shopping-name');
  assert.equal(await call(page, 'value', 'shopping-name'), '');
  await submit(page, 'しいたけ');
  assert.deepEqual(await names(page), ['卵', 'しいたけ']);
  assert.deepEqual(await call(page, 'raws', 'shopping-item-qty'), ['4個', '量は未設定']);
  assert.equal(await raw(page, 'shopping-count'), '2品');
  assert.equal(await visible(page, 'shopping-empty'), false);
  const before = await stored(page);
  assert.deepEqual(before.items.map(({ name, quantity, unit }) => [name, quantity, unit]),
    [['卵', 4, 'piece'], ['しいたけ', null, null]]);
  await page.reload();
  await open(page);
  assert.deepEqual(await names(page), ['卵', 'しいたけ']);
  await submit(page, 'egg');
  assert.equal(await raw(page, 'shopping-error'),
    '「卵」はすでに入っています。量を変えるときは、一覧の「編集」を使ってください。');
  assert.equal((await active(page)).testid, 'shopping-edit');
  assert.equal(await page.eval('document.activeElement.closest("[data-item-id]").dataset.itemId'), 's1');
  await submit(page, '牛乳', '200');
  assert.equal(await raw(page, 'shopping-error'), '量を入れるときは、単位（g・ml・個など）も入力してください。');
  assert.equal((await active(page)).testid, 'shopping-unit');
  await submit(page, '牛乳', '', 'ml');
  assert.equal(await raw(page, 'shopping-error'), '単位を入れるときは、量も入力してください。');
  assert.equal((await active(page)).testid, 'shopping-quantity');
  assert.deepEqual(await stored(page), before);
});

scenario('S3 編集、買った印、個別削除と買ったものの削除', async (page) => {
  await open(page);
  await submit(page, '卵', '4', '個');
  await submit(page, 'しいたけ');
  await click(page, 'shopping-edit');
  assert.equal(await raw(page, 'shopping-submit'), '保存する');
  assert.equal(await call(page, 'value', 'shopping-name'), '卵');
  assert.equal(await call(page, 'value', 'shopping-unit'), '個');
  await value(page, 'shopping-quantity', '6');
  await click(page, 'shopping-submit');
  assert.equal(await raw(page, 'shopping-item-qty'), '6個');
  await click(page, 'shopping-edit');
  await value(page, 'shopping-quantity', '8');
  const escape = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...escape });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...escape });
  assert.equal(await raw(page, 'shopping-submit'), '追加する');
  assert.equal(await raw(page, 'shopping-item-qty'), '6個');
  assert.equal(await visible(page, 'shopping-cancel-edit'), false);
  const before = await stored(page, pantryKey);
  await click(page, 'shopping-bought');
  assert.equal(await raw(page, 'shopping-count'), '2品（うち買った1品）');
  assert.equal(await call(page, 'attr', 'shopping-item', 'data-checked'), 'true');
  assert.equal(await call(page, 'attr', 'shopping-bought', 'aria-label'), '卵を買った');
  assert.equal((await active(page)).testid, 'shopping-bought');
  assert.equal(await page.eval('document.activeElement.closest("[data-item-id]").dataset.itemId'), 's1');
  assert.deepEqual(await stored(page, pantryKey), before);
  await page.reload();
  await open(page);
  assert.equal(await page.eval(`${select('shopping-bought')}.checked`), true);
  assert.equal(await raw(page, 'shopping-count'), '2品（うち買った1品）');

  await click(page, 'shopping-delete', 1);
  assert.deepEqual(await names(page), ['卵', 'しいたけ']);
  await click(page, 'shopping-delete-cancel');
  assert.equal(await visible(page, 'shopping-delete-confirm'), false);
  await click(page, 'shopping-delete', 1);
  await click(page, 'shopping-delete-confirm');
  assert.deepEqual(await names(page), ['卵']);
  assert.equal((await active(page)).testid, 'shopping-name');
  await submit(page, 'しいたけ');
  await click(page, 'shopping-clear-bought');
  assert.equal(await page.eval('document.querySelector("#shopping-clear-message").textContent'),
    '買った印のある1品を、リストから消します。');
  await click(page, 'shopping-clear-bought-cancel');
  assert.deepEqual(await names(page), ['卵', 'しいたけ']);
  await click(page, 'shopping-clear-bought');
  await click(page, 'shopping-clear-bought-confirm');
  assert.deepEqual(await names(page), ['しいたけ']);
  assert.equal((await active(page)).testid, 'shopping-edit');
  assert.equal(await visible(page, 'shopping-clear-bought'), false);
  assert.equal((await stored(page)).items[0].id, 's3');
});

scenario('S4 コピー成功と、コピーできないときの選択可能なメモ', async (page) => {
  await open(page);
  await submit(page, '卵', '4', '個');
  await submit(page, 'しいたけ');
  await submit(page, '牛乳', '200', 'ml');
  await click(page, 'shopping-bought');
  await page.eval(`Object.defineProperty(navigator, 'clipboard', { configurable: true,
    value: { writeText: async (text) => { window.shoppingCopied = text; } },
  })`);
  await click(page, 'shopping-copy');
  await page.waitFor(`${select('shopping-copy-status')}.textContent === 'コピーしました。'`);
  const memo = 'しいたけ\n牛乳　200 ml';
  assert.equal(await page.eval('window.shoppingCopied'), memo);
  assert.equal(await visible(page, 'shopping-text'), false);
  await page.eval("Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })");
  await click(page, 'shopping-copy');
  await page.waitFor("__e2e.vis('shopping-text')");
  assert.equal(await call(page, 'value', 'shopping-text'), memo);
  assert.equal((await active(page)).testid, 'shopping-text');
  assert.deepEqual(await page.eval(`[${select('shopping-text')}.selectionStart, ${select('shopping-text')}.selectionEnd]`),
    [0, memo.length]);
});

scenario('S5 計画の取り込み、重複・在庫確認の案内、計画への復帰と表示のリセット', async (page) => {
  await click(page, 'open-plan');
  assert.equal(await visible(page, 'plan-shopping-save'), false);
  assert.equal(await visible(page, 'plan-shopping-open'), true);
  await click(page, 'plan-pick');
  const recipes = await call(page, 'raws', 'plan-pick-recipe');
  const egg = recipes.findIndex((label) => label.startsWith('卵焼き　'));
  assert.ok(egg >= 0);
  await click(page, 'plan-pick-recipe', egg);
  await click(page, 'plan-shopping-save');
  assert.deepEqual(await planMessages(page), ['1品を買い物リストに入れました。']);
  await click(page, 'plan-shopping-open');
  assert.equal(await visible(page, 'plan-view'), false);
  assert.deepEqual(await names(page), ['卵']);
  assert.equal(await raw(page, 'shopping-item-qty'), '4個');
  await click(page, 'shopping-back');
  assert.equal((await active(page)).id, 'plan-title');
  assert.equal(await visible(page, 'plan-view'), true);
  assert.equal(await visible(page, 'plan-shopping-save-status'), false);
  await click(page, 'plan-shopping-save');
  assert.deepEqual(await planMessages(page), ['入れたものはありません。', '「卵」は、すでに入っています。']);
  assert.equal((await stored(page)).items.length, 1);
  await click(page, 'plan-clear');
  assert.equal(await visible(page, 'plan-shopping-save-status'), false);
  assert.deepEqual(await planMessages(page), []);

  const stock = (id, name, ingredientId) => ({ id, name, ingredientId, quantity: null, unit: null });
  const tofu = stock('p1', '豆腐', 'tofu');
  await seed(page, planKey, JSON.stringify({
    version: 1, slots: { '1:breakfast': { recipeId: 'jp-tofu-miso-soup', servings: 2 } },
  }));
  await seed(page, pantryKey, JSON.stringify({ version: 1, nextId: 2, items: [tofu] }));
  await page.reload();
  await click(page, 'open-plan');
  await click(page, 'plan-shopping-save');
  assert.deepEqual(await planMessages(page), [
    '1品を買い物リストに入れました。',
    '「豆腐」は、在庫の量を確認する材料なので、入れていません（買う量が分からないため）。',
  ]);
  await click(page, 'plan-shopping-open');
  assert.deepEqual(await names(page), ['卵', 'わかめ']);
  await seed(page, pantryKey, JSON.stringify({ version: 1, nextId: 3, items: [tofu, stock('p2', 'わかめ', 'wakame')] }));
  await page.reload();
  await click(page, 'open-plan');
  assert.deepEqual(await call(page, 'attrs', 'plan-shopping-item', 'data-reason'), ['check']);
  assert.equal(await visible(page, 'plan-shopping-save'), false);
  assert.equal(await visible(page, 'plan-shopping-open'), true);
});

scenario('S6 壊れた保存データと、書き込みが失敗する端末', async (page) => {
  await seed(page, shoppingKey, '{');
  await page.reload();
  await open(page);
  assert.equal(await raw(page, 'shopping-count'), '0品');
  await page.eval(`(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === ${JSON.stringify(shoppingKey)}) throw new Error('unavailable');
      return setItem.call(this, key, value);
    };
  })()`);
  await submit(page, 'しいたけ');
  assert.equal(await raw(page, 'shopping-storage-warning'), 'この端末では保存できません。ページを閉じると消えます。');
  assert.equal(await raw(page, 'shopping-item-name'), 'しいたけ');
  await click(page, 'shopping-bought');
  assert.equal(await raw(page, 'shopping-count'), '1品（うち買った1品）');
  await click(page, 'shopping-back');
  await open(page);
  assert.equal(await raw(page, 'shopping-item-name'), 'しいたけ');
  assert.equal(await page.eval(`localStorage.getItem(${JSON.stringify(shoppingKey)})`), '{');
});

async function auditMobile(page) {
  const { clientWidth, scrollWidth, bodyScrollWidth } = await call(page, 'metrics');
  assert.equal(clientWidth, 360);
  assert.ok(Math.max(scrollWidth, bodyScrollWidth) <= clientWidth, 'no horizontal scrolling');
  assert.deepEqual((await call(page, 'heights')).filter(({ h }) => h < 44), []);
  assert.deepEqual((await call(page, 'typography')).small, []);
  assert.deepEqual((await call(page, 'contrast')).filter(({ ratio }) => ratio < 4.5), []);
  assert.deepEqual(await call(page, 'a11y'), []);
}

scenario('S7 幅360pxで、長い名前と操作ボタンが収まる', async (page) => {
  await open(page);
  const name = 'X'.repeat(40);
  await submit(page, name);
  await click(page, 'shopping-delete');
  await auditMobile(page);
  assert.equal(await raw(page, 'shopping-item-name'), name);
  assert.equal(await page.eval(`(() => {
    const row = ${select('shopping-item')}.getBoundingClientRect();
    const rects = Array.from(${select('shopping-item-name')}.getClientRects());
    return rects.length > 1 && rects.every((rect) => rect.left >= row.left && rect.right <= row.right);
  })()`), true);
  assert.equal(await page.eval(`(() => {
    const { width, height } = ${select('shopping-bought')}.getBoundingClientRect();
    return width >= 24 && height >= 24;
  })()`), true);
}, { width: 360, height: 800, mobile: true });

scenario('S8 公開ファイルだけで動き、入力したタグは文字で表示する', async (page) => {
  const markup = '<img src=unexpected>';
  await open(page);
  await submit(page, markup);
  assert.equal(await raw(page, 'shopping-item-name'), markup);
  assert.equal(await page.eval('document.querySelector("#shopping-view img") === null'), true);
  for (const file of ['shopping-core.js', 'shopping.js', 'shopping.css']) {
    assert.ok(page.requests.includes(`${origin}${path}shopping/${file}`), file);
  }
  await click(page, 'shopping-to-pantry');
  assert.equal(await visible(page, 'pantry-view'), true);
  assert.equal(await visible(page, 'shopping-view'), false);
});
