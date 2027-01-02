import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { after, test } from 'node:test';
import { Browser } from './cdp.mjs';
import Nutrition from '../../nutrition/nutrition-core.js';
import Profile from '../../profile/profile-core.js';

const path = '/team-dev-workspace/';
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

const call = (page, method, ...args) => page.eval(`__e2e.${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`);
const click = (page, id) => call(page, 'click', id);
const raw = (page, id) => call(page, 'raw', id);
const raws = (page, id) => call(page, 'raws', id);
const visible = (page, id) => call(page, 'vis', id);
const active = (page) => call(page, 'active');
const openCard = (page, id) => call(page, 'clickCard', id);
const porkInput = '豚肉、キムチ、油、しょうゆ';
const eggInput = '卵、油、塩、砂糖';
const soupInput = '豆腐、わかめ、みそ、だし';
const pastaInput = 'スパゲッティ、玉ねぎ、ソーセージ、ケチャップ、油、塩';
const caveat = 'これは、決まった表から出した案です。商品の表示や、ご自身の条件をあらためて確認してください。';
const hint = '「条件」で、塩分控えめ・糖質控えめ・脂質控えめ・低カロリーのどれかを選ぶと、材料のくふうの案を出せます。';
const withheld = 'あなたの条件に合わない案1件は、表示していません。';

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

async function search(page, input) {
  await call(page, 'setValue', 'ingredient-input', input);
  await click(page, 'search-button');
}

async function open(page, id, input) {
  await search(page, input);
  await openCard(page, id);
  assert.equal((await active(page)).testid, 'detail-title');
  assert.equal(await visible(page, 'detail-health'), true);
}

async function setGoals(page, goals, avoid) {
  await click(page, 'open-profile');
  await call(page, 'setChecks', 'profile-goal', goals);
  if (avoid) {
    await call(page, 'setValue', 'profile-avoid-input', avoid);
    await click(page, 'profile-avoid-add');
  }
  await click(page, 'profile-save');
  assert.equal(await visible(page, 'search-view'), true);
}

scenario('豚キムチ炒めの数値、注記、出典と空の条件の案内', async (page) => {
  await open(page, 'kr-pork-kimchi', porkInput);
  assert.deepEqual(await raws(page, 'detail-nutrient'), [
    'エネルギー　259 kcal', 'たんぱく質　18.9 g', '脂質　19.3 g', '炭水化物　4.4 g',
  ]);
  assert.equal(await raw(page, 'detail-nutrition-note'), Nutrition.ESTIMATE_NOTE);
  assert.deepEqual(await raws(page, 'detail-nutrition-source'), [Nutrition.SOURCES.mext]);
  assert.equal(await visible(page, 'detail-nutrition-partial'), false);
  assert.equal(await visible(page, 'detail-nutrition-piece'), false);
  assert.match(await raw(page, 'detail-nutrition-foodnotes'), /^豚肉：部位で大きく変わります/u);
  assert.equal(await raw(page, 'detail-substitutes-hint'), hint);
  assert.equal(await page.eval("document.querySelector('#detail-health a, #detail-health button, #detail-health input') === null"), true);
});

scenario('卵焼きは個数の注記と出典を 2 つ表示する', async (page) => {
  await open(page, 'jp-tamagoyaki', eggInput);
  assert.equal(await raw(page, 'detail-nutrition-piece'), '個数の材料（卵）は、1個の重さの目安（米国の標準の大きさ）で計算しています。');
  assert.deepEqual(await raws(page, 'detail-nutrition-source'), [Nutrition.SOURCES.mext, Nutrition.SOURCES.usda]);
});

scenario('豆腐とわかめのみそ汁は量が分かる材料がないと伝える', async (page) => {
  await open(page, 'jp-tofu-miso-soup', soupInput);
  assert.equal(await raw(page, 'detail-nutrition-none'), '量が分かる材料がないため、栄養の目安は出せません。');
  for (const id of ['detail-nutrient', 'detail-nutrition-note', 'detail-nutrition-source', 'detail-nutrition-foodnotes',
    'detail-nutrition-partial', 'detail-nutrition-piece']) {
    assert.equal(await call(page, 'exists', id), 0, id);
  }
});

scenario('ナポリタンの未確定の材料と個数で推定した材料を表示する', async (page) => {
  await open(page, 'west-napolitan', pastaInput);
  assert.equal(await raw(page, 'detail-nutrition-partial'), '計算に入れなかった材料（未確定）：ソーセージ。この数字は、計算に入れた材料だけの合計です。');
  assert.equal(await raw(page, 'detail-nutrition-piece'), '個数の材料（玉ねぎ）は、1個の重さの目安（米国の標準の大きさ）で計算しています。');
});

scenario('減塩の案を表示し、大豆の条件に当たる案は件数だけ表示する', async (page) => {
  await setGoals(page, ['low_sodium']);
  await open(page, 'kr-pork-kimchi', porkInput);
  assert.equal(await raw(page, 'detail-substitute-goals'), '選んだ目標：塩分控えめ');
  assert.equal(await page.eval('document.querySelector(\'[data-testid="detail-substitute"]\').firstChild.textContent'),
    'しょうゆ → 減塩タイプのしょうゆ');
  assert.equal(await raw(page, 'detail-substitute-note'), '塩分が少ないタイプです。味を見ながら、少しずつ足してください。');
  assert.equal(await raw(page, 'detail-substitute-caveat'), caveat);
  await click(page, 'detail-back');
  // 大豆の条件が検索にも有効だと、しょうゆを含む元の料理は一覧に出ません。
  await page.eval(`(() => {
    const profile = window.ProfileUI.getProfile();
    window.ProfileUI.getProfile = () => ({ ...profile, allergens: ['soy'] });
  })()`);
  await openCard(page, 'kr-pork-kimchi');
  assert.equal(await raw(page, 'detail-substitute-withheld'), withheld);
  assert.equal(await visible(page, 'detail-substitute-none'), false);
  assert.equal(await visible(page, 'detail-substitute-caveat'), false);
  assert.equal(await call(page, 'exists', 'detail-substitute'), 0);
  assert.doesNotMatch(await raw(page, 'detail-health'), /減塩タイプのしょうゆ/u);
});

scenario('避けたい食材、対象外の目標、壊れた保存値と条件の取得失敗', async (page) => {
  await setGoals(page, ['low_fat'], '鶏肉');
  await open(page, 'west-napolitan', pastaInput);
  assert.equal(await raw(page, 'detail-substitute-withheld'), withheld);
  assert.match(await raw(page, 'detail-substitute'), /^油 → 油を少なめにする/u);
  assert.doesNotMatch(await raw(page, 'detail-health'), /鶏肉/u);
  await click(page, 'detail-back');
  await setGoals(page, ['balanced']);
  await open(page, 'west-napolitan', pastaInput);
  assert.equal(await raw(page, 'detail-substitutes-hint'), hint);
  assert.equal(await visible(page, 'detail-substitute-goals'), false);

  await page.eval(`localStorage.setItem(${JSON.stringify(Profile.PROFILE_STORAGE_KEY)}, '{')`);
  await page.reload();
  await open(page, 'west-napolitan', pastaInput);
  assert.equal(await raw(page, 'detail-substitutes-hint'), hint);
  for (const profile of ['window.ProfileUI.getProfile = () => null;',
    "window.ProfileUI.getProfile = () => { throw new Error('unavailable'); };", 'delete window.ProfileUI;']) {
    await click(page, 'detail-back');
    await page.eval(profile);
    await openCard(page, 'west-napolitan');
    assert.equal(await visible(page, 'detail-nutrition'), true);
    assert.equal(await visible(page, 'detail-substitutes'), false);
    assert.equal(await page.eval('document.querySelector(\'[data-testid="detail-substitutes"]\').hasAttribute("hidden")'), true);
  }
});

scenario('一覧に戻って別の料理を開くと前の表示が残らない', async (page) => {
  await search(page, `${porkInput}、${soupInput}`);
  await openCard(page, 'kr-pork-kimchi');
  assert.match(await raw(page, 'detail-health'), /エネルギー　259 kcal/u);
  await click(page, 'detail-back');
  assert.equal((await active(page)).recipeId, 'kr-pork-kimchi');
  await openCard(page, 'jp-tofu-miso-soup');
  assert.equal(await visible(page, 'detail-nutrition-none'), true);
  assert.equal(await call(page, 'exists', 'detail-nutrition'), 1);
  assert.equal(await call(page, 'exists', 'detail-nutrient'), 0);
  assert.doesNotMatch(await raw(page, 'detail-health'), /259 kcal|豚肉/u);
});

async function auditMobile(page) {
  const { clientWidth, scrollWidth, bodyScrollWidth } = await call(page, 'metrics');
  assert.equal(clientWidth, 360);
  assert.ok(Math.max(scrollWidth, bodyScrollWidth) <= clientWidth, 'no horizontal scrolling');
  assert.deepEqual((await call(page, 'heights')).filter(({ h }) => h < 44), []);
  assert.deepEqual((await call(page, 'contrast')).filter(({ ratio }) => ratio < 4.5), []);
  assert.deepEqual((await call(page, 'typography')).small, []);
  assert.deepEqual(await call(page, 'a11y'), []);
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('#detail-health p, #detail-health li, #detail-health span'))
    .filter((el) => {
      const css = getComputedStyle(el);
      return parseFloat(css.fontSize) < 16 || parseFloat(css.lineHeight) / parseFloat(css.fontSize) < 1.5 ||
        el.scrollWidth > el.clientWidth;
    }).map((el) => el.dataset.testid)`), []);
}

scenario('360px 幅でキーボードだけで検索結果から詳細を開く', async (page) => {
  assert.equal((await active(page)).testid, 'ingredient-input');
  await page.type(porkInput);
  await page.key('Enter');
  assert.equal((await active(page)).testid, 'results');
  await page.key('Tab');
  assert.equal((await active(page)).recipeId, 'kr-pork-kimchi');
  await page.key('Enter');
  assert.equal((await active(page)).testid, 'detail-title');
  assert.equal(await visible(page, 'detail-nutrition-source'), true);
  await auditMobile(page);
  await page.key('Tab');
  assert.equal((await active(page)).testid, 'detail-back');
  await page.key('Enter');
  assert.equal((await active(page)).recipeId, 'kr-pork-kimchi');
}, { width: 360, height: 800, mobile: true });
