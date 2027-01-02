import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { after, test } from 'node:test';
import { Browser } from './cdp.mjs';

const subpath = '/team-dev-workspace/';
const workerUrl = 'https://shokulink-api.ehj8464.workers.dev/api/recommend';
const profileKey = 'recipe-app:profile:v1';
const genres = ['japanese'];
const seasonings = ['salt', 'oil', 'soy-sauce', 'sugar'];
const empty = { version: 1, allergens: [], avoid: [], goals: [], genres: [], servings: null, maxMinutes: null };
const allergenNote = 'チェックした食材の名前が使われている料理は、表示しません。加工品の原材料や、言い換えの名前は、見つけられないことがあります。必ず、食品の原材料の表示を確認してください。';
const limitNote = 'この一覧にない食材（アーモンド・いか・牛肉など）は、まだ選べません。下の「避けたい食材」に名前を入れると、同じ名前の材料を避けます（言い換えは見つけられません）。';
const goalNote = '穏やかな方向の目安です。医療上の助言ではありません。';
const filterNote = 'アレルギー・避けたい食材の条件で絞り込んでいます。加工品の原材料や、言い換えの名前までは確認できません。必ず、食品の原材料の表示を確認してください。';
const noAi = '条件に合うおすすめがありませんでした。別の言い方でお試しください。';
const timeBadge = '時間の条件（10分）を超えます';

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
].map((file) => [subpath + file, {
  type: mime[file.split('.').at(-1)], body: fs.readFileSync(new URL(`../../${file}`, import.meta.url)),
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

function intercept(page, responses) {
  const posts = [];
  const observed = [];
  const paused = [];
  const problems = [];
  const allowStatic = ({ url, method }) => method === 'GET' && (url === 'data:,' ||
    (url.startsWith(origin) && assets.has(url.slice(origin.length))));

  async function onPaused({ requestId, networkId, request }) {
    if (allowStatic(request)) return page.send('Fetch.continueRequest', { requestId });
    if (!responses || request.url !== workerUrl || !['OPTIONS', 'POST'].includes(request.method)) {
      problems.push(`blocked ${request.method} ${request.url}`);
      return page.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
    }
    if (networkId || request.method === 'POST') paused.push(`${networkId} ${request.method}`);
    let body;
    if (request.method === 'POST') {
      const data = request.postData ?? (await page.send('Network.getRequestPostData', { requestId: networkId })).postData;
      const payload = JSON.parse(data);
      posts.push(payload);
      body = responses.get(payload.request);
      if (!body) problems.push(`unmatched recommendation request: ${payload.request}`);
    }
    return page.send('Fetch.fulfillRequest', {
      requestId,
      responseCode: request.method === 'OPTIONS' ? 204 : body ? 200 : 400,
      responseHeaders: [
        { name: 'Access-Control-Allow-Origin', value: origin },
        { name: 'Access-Control-Allow-Methods', value: 'POST, OPTIONS' },
        { name: 'Access-Control-Allow-Headers', value: 'Content-Type' },
        { name: 'Content-Type', value: 'application/json; charset=utf-8' },
        { name: 'Cache-Control', value: 'no-store' },
      ],
      ...(body ? { body: Buffer.from(JSON.stringify(body)).toString('base64') } : {}),
    });
  }

  const off = page.cdp.on(({ sessionId, method, params }) => {
    if (sessionId !== page.sessionId) return;
    if (method === 'Fetch.requestPaused') onPaused(params).catch((error) => problems.push(error.message));
    if (method === 'Network.requestWillBeSent') {
      const { requestId, request } = params;
      if (request.url === workerUrl) observed.push(`${requestId} ${request.method}`);
      else if (!allowStatic(request)) problems.push(`unexpected ${request.method} ${request.url}`);
    }
  });
  return {
    off, posts,
    check() {
      assert.deepEqual(observed.sort(), paused.sort(), 'every Worker request was intercepted');
      assert.deepEqual([...problems, ...page.problems.filter((problem) => problem !== `unexpected request: ${workerUrl}`)], [], 'browser problems');
    },
  };
}

const call = (page, method, ...args) => page.eval(`__e2e.${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`);
const click = (page, id, index) => call(page, 'click', id, ...(index === undefined ? [] : [index]));
const raw = (page, id) => call(page, 'raw', id);
const visible = (page, id) => call(page, 'vis', id);
const setValue = (page, id, value) => call(page, 'setValue', id, value);
const active = async (page) => (await call(page, 'active')).testid;
const select = (id) => `document.querySelector('[data-testid="${id}"]')`;
const stored = (page) => page.eval(`JSON.parse(localStorage.getItem(${JSON.stringify(profileKey)}))`);
const seed = (page, value) => page.eval(`localStorage.setItem(${JSON.stringify(profileKey)}, ${JSON.stringify(value)})`);
const open = (page) => click(page, 'open-profile');

function scenario(name, run, { viewport, responses } = {}) {
  test(name, { timeout: 20_000 }, async (t) => {
    const page = await browser.newPage({
      origin, viewport,
      initScript: `window.__RECOMMEND_AI_DISABLED__ = ${!responses};
        document.addEventListener('securitypolicyviolation', (event) => {
          console.error('CSP violation', event.violatedDirective, event.blockedURI);
        });`,
    });
    const mock = intercept(page, responses);
    t.after(async () => {
      try {
        mock.check();
      } finally {
        mock.off();
        await page.close();
      }
    });
    await page.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    await page.goto(`${origin}${subpath}index.html`);
    await call(page, 'setChecks', 'genre-checkbox', genres);
    await call(page, 'setChecks', 'seasoning-checkbox', seasonings);
    await click(page, 'setup-save');
    await run(page, mock);
  });
}

async function expectText(page, id, expected) {
  assert.equal(await visible(page, id), true, id);
  assert.equal(await raw(page, id), expected, id);
}

async function addAvoid(page, name) {
  await setValue(page, 'profile-avoid-input', name);
  await click(page, 'profile-avoid-add');
}

async function submit(page, input) {
  await setValue(page, 'ingredient-input', input);
  await click(page, 'search-button');
}

async function filterNotice(page, rootId, beforeId) {
  await expectText(page, 'profile-filter-note', filterNote);
  assert.equal(await call(page, 'count', 'profile-filter-note'), 1);
  assert.equal(await page.eval(`(() => {
    const root = ${select(rootId)};
    const notice = root.querySelector('[data-testid="profile-filter-note"]');
    const result = root.querySelector('[data-testid="${beforeId}"]');
    return Boolean(notice && result && (notice.compareDocumentPosition(result) & Node.DOCUMENT_POSITION_FOLLOWING));
  })()`), true, `profile limit notice appears above ${beforeId}`);
}

async function noSafetyClaims(page, id) {
  assert.doesNotMatch(await page.eval(`${select(id)}.innerText`), /安全|アレルギーフリー|問題ありません/u);
}

scenario('食事の条件の入口、見出しへのフォーカス、ラベルと 3 つの注意書き', async (page) => {
  assert.equal(await visible(page, 'profile-view'), false);
  await expectText(page, 'open-profile', '食事の条件を設定する');
  await expectText(page, 'profile-summary', '食事の条件：未設定');
  assert.equal(await page.eval(`${select('open-profile')}.closest('.settings').contains(${select('open-pantry')})`), true);
  await open(page);
  assert.equal(await visible(page, 'profile-view'), true);
  for (const id of ['search-view', 'setup-view', 'recipe-detail', 'pantry-view', 'photo-view']) {
    assert.equal(await visible(page, id), false, id);
  }
  assert.equal(await call(page, 'attr', 'profile-view', 'aria-labelledby'), 'profile-title');
  const focus = await call(page, 'active');
  assert.equal(focus.id, 'profile-title');
  assert.equal(focus.tag, 'h2');
  assert.equal(focus.tabindex, '-1');
  assert.equal(await page.eval('document.activeElement.textContent.trim()'), '食事の条件');
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('#profile-form fieldset > legend'), (el) => el.textContent.trim())`),
    ['アレルギー・食べられない食材', '避けたい食材', '健康の目標（4つまで）']);
  for (const [id, label] of [
    ['profile-avoid-input', '避けたい食材の名前'], ['profile-servings', '人数（1〜10。空なら指定なし）'],
    ['profile-minutes', '調理時間の上限（分。5〜180。空なら指定なし）'],
  ]) {
    assert.deepEqual(await call(page, 'labelsOf', id), [label]);
    assert.equal(await call(page, 'attr', id, 'type'), 'text');
  }
  assert.equal(await call(page, 'attr', 'profile-avoid-input', 'maxlength'), null);
  for (const id of ['profile-servings', 'profile-minutes']) assert.equal(await call(page, 'attr', id, 'inputmode'), 'numeric');
  await expectText(page, 'profile-allergen-note', allergenNote);
  await expectText(page, 'profile-allergen-limit-note', limitNote);
  await expectText(page, 'profile-goal-note', goalNote);
  await noSafetyClaims(page, 'profile-view');
});

scenario('アレルゲン 14 種、目標 4 つまで、人数と時間の検査とフォーカス', async (page) => {
  await open(page);
  assert.deepEqual(await call(page, 'values', 'profile-allergen'), ['egg', 'milk', 'wheat', 'soy', 'sesame', 'pork', 'chicken', 'fish', 'shrimp', 'crab', 'buckwheat', 'peanut', 'walnut', 'cashew']);
  assert.deepEqual(await call(page, 'labelsOf', 'profile-allergen'), ['卵', '乳', '小麦', '大豆', 'ごま', '豚肉', '鶏肉', '魚介・だし', 'えび', 'かに', 'そば', '落花生', 'くるみ', 'カシューナッツ']);
  assert.deepEqual(await call(page, 'attrs', 'profile-allergen', 'type'), Array(14).fill('checkbox'));
  const goals = ['balanced', 'low_sodium', 'high_protein', 'more_vegetables'];
  assert.deepEqual(await call(page, 'values', 'profile-goal'), [...goals, 'low_calorie', 'low_sugar', 'low_fat']);
  assert.deepEqual(await call(page, 'labelsOf', 'profile-goal'), ['バランス', '塩分控えめ', '高たんぱく', '野菜多め', '低カロリー', '糖質控えめ', '脂質控えめ']);
  assert.deepEqual(await call(page, 'attrs', 'profile-goal', 'type'), Array(7).fill('checkbox'));
  await call(page, 'setChecks', 'profile-goal', goals);
  await click(page, 'profile-goal', 4);
  assert.deepEqual(await call(page, 'checked', 'profile-goal'), goals);
  await expectText(page, 'profile-goal-error', '健康の目標は4つまで選べます。');
  for (const id of ['profile-goal-error', 'profile-servings-error', 'profile-minutes-error']) {
    assert.equal(await page.eval(`document.getElementById(${JSON.stringify(id)}).getAttribute('role')`), 'alert', id);
  }

  const servingsError = '人数は1〜10の整数で入力してください。';
  const minutesError = '調理時間は5〜180分の整数で入力してください。';
  for (const value of ['0', '11', '1.5', '1e1', 'abc']) {
    await setValue(page, 'profile-servings', value);
    await setValue(page, 'profile-minutes', '4');
    await click(page, 'profile-save');
    await expectText(page, 'profile-servings-error', servingsError);
    await expectText(page, 'profile-minutes-error', minutesError);
    assert.equal(await active(page), 'profile-servings');
  }
  await setValue(page, 'profile-servings', '10');
  for (const value of ['4', '181', '1.5', '1e1', 'abc']) {
    await setValue(page, 'profile-minutes', value);
    await click(page, 'profile-save');
    await expectText(page, 'profile-minutes-error', minutesError);
    assert.equal(await active(page), 'profile-minutes');
    assert.equal(await visible(page, 'profile-servings-error'), false);
  }
  assert.equal(await stored(page), null);
});

scenario('避けたい食材を追加・削除し、変換中の Enter と入力エラーを処理する', async (page) => {
  await open(page);
  const input = 'profile-avoid-input';
  const markup = '<img src=x onerror=window.markupRan=1>';
  assert.equal(await call(page, 'attr', 'profile-avoid-add', 'type'), 'button');
  assert.equal(await page.eval("document.getElementById('profile-avoid-error').getAttribute('role')"), 'alert');
  for (const [name, message] of [
    ['', '避けたい食材の名前を入力してください。'], ['え'.repeat(41), '名前は40文字までです。'],
    ['食\u0001材', 'この名前は使えません。'],
  ]) {
    await addAvoid(page, name);
    await expectText(page, 'profile-avoid-error', message);
  }
  await addAvoid(page, '  豆腐  ');
  assert.equal(await active(page), input);
  assert.equal(await call(page, 'value', input), '');
  await expectText(page, 'profile-avoid-count', '1 / 30');
  await addAvoid(page, 'とうふ');
  await expectText(page, 'profile-avoid-error', '「豆腐」はすでに登録されています。');
  await setValue(page, input, markup);
  await page.eval(`${select(input)}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }))`);
  await expectText(page, 'profile-avoid-count', '1 / 30');
  assert.equal(await call(page, 'value', input), markup);
  await call(page, 'focus', input);
  await page.key('Enter');
  await expectText(page, 'profile-avoid-count', '2 / 30');
  assert.equal(await active(page), input);
  assert.equal(await call(page, 'value', input), '');
  assert.equal(await stored(page), null, 'Enter adds a draft item');
  assert.equal(await visible(page, 'profile-view'), true);
  assert.ok((await call(page, 'raw', 'profile-avoid-item', 1)).includes(markup));
  assert.equal(await page.eval(`${select('profile-avoid-list')}.querySelector('img') === null && !window.markupRan`), true);
  assert.equal(await call(page, 'attr', 'profile-avoid-remove', 'aria-label', 1), `「${markup}」を削除`);
  await click(page, 'profile-avoid-remove', 1);
  await expectText(page, 'profile-avoid-count', '1 / 30');
  assert.equal(await active(page), input);
  for (let i = 1; i < 30; i += 1) await addAvoid(page, `食材${i}`);
  await expectText(page, 'profile-avoid-count', '30 / 30');
  await addAvoid(page, '追加の食材');
  await expectText(page, 'profile-avoid-error', '登録できるのは30件までです。');
  assert.equal(await call(page, 'count', 'profile-avoid-item'), 30);
});

async function expectDraft(page, profile) {
  assert.deepEqual(await call(page, 'checked', 'profile-allergen'), profile.allergens);
  assert.deepEqual(await call(page, 'checked', 'profile-goal'), profile.goals);
  assert.equal(await call(page, 'value', 'profile-servings'), String(profile.servings ?? ''));
  assert.equal(await call(page, 'value', 'profile-minutes'), String(profile.maxMinutes ?? ''));
  assert.equal(await call(page, 'count', 'profile-avoid-item'), profile.avoid.length);
  assert.deepEqual(await call(page, 'attrs', 'profile-avoid-remove', 'aria-label'), profile.avoid.map(({ name }) => `「${name}」を削除`));
}

scenario('保存と再読み込み、要約、保存せずにもどる、下書きだけを消す', async (page) => {
  await seed(page, JSON.stringify({ ...empty, genres: ['western'] }));
  await page.reload();
  await open(page);
  await call(page, 'setChecks', 'profile-allergen', ['soy', 'egg', 'peanut']);
  await addAvoid(page, 'ほうれん草');
  await addAvoid(page, '豚肉');
  await call(page, 'setChecks', 'profile-goal', ['more_vegetables']);
  await setValue(page, 'profile-servings', '２');
  await setValue(page, 'profile-minutes', '20');
  await click(page, 'profile-save');
  const saved = { ...empty, allergens: ['egg', 'soy', 'peanut'], avoid: [
    { name: 'ほうれん草', ingredientId: null }, { name: '豚肉', ingredientId: 'pork' },
  ], goals: ['more_vegetables'], genres: ['western'], servings: 2, maxMinutes: 20 };
  const summary = '食事の条件：アレルギー・食べられない食材：卵、大豆、落花生／避けたい食材：2品／目標：野菜多め／人数：2人／時間：20分まで';
  await expectText(page, 'profile-summary', summary);
  assert.equal(await active(page), 'open-profile');
  assert.deepEqual(await stored(page), saved);
  await page.reload();
  await expectText(page, 'profile-summary', summary);
  await open(page);
  await expectDraft(page, saved);
  await setValue(page, 'profile-servings', '10');
  await click(page, 'profile-back');
  await expectText(page, 'profile-summary', summary);
  assert.deepEqual(await stored(page), saved);
  await open(page);
  await expectDraft(page, saved);
  await click(page, 'profile-clear');
  await expectDraft(page, empty);
  assert.deepEqual(await stored(page), saved);
  await click(page, 'profile-back');
  await open(page);
  await expectDraft(page, saved);
  await click(page, 'profile-clear');
  await click(page, 'profile-save');
  await expectText(page, 'profile-summary', '食事の条件：未設定');
  assert.deepEqual(await stored(page), { ...empty, genres: ['western'] });
});

scenario('検索と買い足しの提案を絞り込み、表示数と除外理由を出す', async (page) => {
  const input = '卵、豆腐、わかめ、みそ、だし、キムチ';
  const cards = () => call(page, 'attrs', 'recipe-card', 'data-recipe-id');
  const misses = () => call(page, 'attrs', 'near-miss-item', 'data-recipe-id');
  await submit(page, input);
  await expectText(page, 'result-count', '作れる料理：2品');
  assert.deepEqual(await cards(), ['jp-tamagoyaki', 'jp-tofu-miso-soup']);
  const nearMisses = await misses();
  assert.ok(nearMisses.includes('cn-tomato-egg') && nearMisses.includes('kr-pork-kimchi'));
  const shoppingPlan = await raw(page, 'shopping-plan');
  assert.match(shoppingPlan, /作れるようになる料理：トマトと卵の炒め物、豚キムチ炒め$/u);
  assert.equal(await visible(page, 'profile-filter-note'), false);
  assert.equal(await visible(page, 'profile-blocked-note'), false);

  await open(page);
  await call(page, 'setChecks', 'profile-allergen', ['egg']);
  await click(page, 'profile-save');
  await submit(page, input);
  await expectText(page, 'result-count', '作れる料理：1品');
  assert.deepEqual(await cards(), ['jp-tofu-miso-soup']);
  await expectText(page, 'profile-blocked-note', '条件に合わないため表示しなかった料理：卵焼き（卵（アレルギー））');
  await filterNotice(page, 'results', 'recipe-card');
  assert.deepEqual(await misses(), ['kr-pork-kimchi']);
  await expectText(page, 'shopping-plan', '買い足すなら：豚肉。作れるようになる料理：豚キムチ炒め');
  await noSafetyClaims(page, 'results');

  await submit(page, '卵');
  await expectText(page, 'profile-no-match', '条件に合う料理が見つかりませんでした。');
  await expectText(page, 'profile-blocked-note', '条件に合わないため表示しなかった料理：卵焼き（卵（アレルギー））');
  await filterNotice(page, 'results', 'profile-no-match');
  assert.deepEqual(await cards(), []);
  assert.equal(await visible(page, 'result-count'), false);
  await expectText(page, 'shopping-plan', '買い足すなら：豚肉、キムチ。作れるようになる料理：豚キムチ炒め');

  await open(page);
  await click(page, 'profile-clear');
  await click(page, 'profile-save');
  await submit(page, input);
  await expectText(page, 'result-count', '作れる料理：2品');
  assert.deepEqual(await cards(), ['jp-tamagoyaki', 'jp-tofu-miso-soup']);
  assert.deepEqual(await misses(), nearMisses);
  await expectText(page, 'shopping-plan', shoppingPlan);
  for (const id of ['profile-filter-note', 'profile-blocked-note', 'profile-no-match']) {
    assert.equal(await visible(page, id), false, id);
  }
});

scenario('買い足す食材とあと少しの提案に、卵や避けたい豚肉を出さない', async (page) => {
  await open(page);
  await call(page, 'setChecks', 'profile-allergen', ['egg']);
  await click(page, 'profile-save');
  await submit(page, '玉ねぎ、ご飯');
  assert.doesNotMatch(await raw(page, 'shopping-plan'), /卵/u);
  assert.doesNotMatch(await raw(page, 'near-miss-list'), /卵/u);

  await open(page);
  await call(page, 'setChecks', 'profile-allergen', []);
  await addAvoid(page, '豚肉');
  await click(page, 'profile-save');
  await submit(page, 'キムチ、ご飯');
  assert.doesNotMatch(await raw(page, 'shopping-plan'), /豚肉/u);
  assert.ok(!(await call(page, 'attrs', 'near-miss-item', 'data-recipe-id')).includes('kr-pork-kimchi'));
});

function aiRecipe(name, ingredient, minutes, kind = 'main') {
  const ingredients = [{ name: ingredient, amount: '1', kind, have: kind !== 'optional' }];
  if (kind === 'optional') ingredients.unshift({ name: 'ご飯', amount: '1杯', kind: 'main', have: true });
  return { name, summary: '', minutes, difficulty: 'easy', servings: 2, ingredients,
    missing: [], steps: ['材料を加熱します。'], healthNotes: [] };
}

function success(recipes) {
  return { status: 'ok', language: 'ja', recipes,
    understood: { ingredients: ['豆腐'], avoid: [], servings: 0, maxMinutes: 0, goals: [] },
    notices: [], usage: { dailyLimit: 20, dailyRemaining: 17 },
    meta: { provider: 'gemini', model: 'mock', inputTokens: 100, outputTokens: 50 } };
}

function blockedAi(name, reason = '卵（アレルギー）') {
  return `「${name}」は、あなたの条件（${reason}）に合わない材料を使うため、表示しませんでした。`;
}

const aiInput = '豆腐で作れる料理';
const allBlockedInput = '卵で作れる料理';
const aiNames = ['계란 구이', '豆腐の炒め物', 'Rice bowl'];
const responses = new Map([
  [aiInput, success([aiRecipe(aiNames[0], '계란', 12), aiRecipe(aiNames[1], '豆腐', 10), aiRecipe(aiNames[2], 'egg', 10, 'optional')])],
  [allBlockedInput, success([aiRecipe('卵の蒸し物', '卵', 15), aiRecipe('ピーナッツ炒め', 'ピーナッツ', 10)])],
]);

scenario('AI の多言語・任意材料を絞り込み、条件変更後も元の応答をキャッシュから使う', async (page, mock) => {
  const entries = () => page.eval(`Array.from(${select('ai-region')}.querySelectorAll('[data-testid="profile-blocked-ai"], [data-testid="ai-recipe-card"]'),
    (entry) => (entry.querySelector('[data-testid="ai-recipe-name"]') ?? entry).textContent.trim())`);
  await open(page);
  await call(page, 'setChecks', 'profile-allergen', ['egg']);
  await addAvoid(page, 'れんこん');
  await call(page, 'setChecks', 'profile-goal', ['low_sodium']);
  await setValue(page, 'profile-servings', '3');
  await setValue(page, 'profile-minutes', '10');
  await click(page, 'profile-save');
  assert.deepEqual(mock.posts, []);

  await submit(page, aiInput);
  await page.waitFor(`__e2e.active().testid === 'ai-region'`);
  assert.deepEqual(mock.posts, [{ request: aiInput, seasonings, genres }]);
  assert.deepEqual(await entries(), [blockedAi(aiNames[0]), aiNames[1], blockedAi(aiNames[2])]);
  assert.equal(await call(page, 'count', 'profile-time-badge'), 0);
  await filterNotice(page, 'ai-region', 'profile-blocked-ai');
  await noSafetyClaims(page, 'ai-region');

  await open(page);
  await call(page, 'setChecks', 'profile-allergen', []);
  await addAvoid(page, '豆腐');
  await click(page, 'profile-save');
  assert.ok(!(await call(page, 'raws', 'ai-recipe-name')).includes(aiNames[1]), 'the newly excluded card is absent on return');
  await submit(page, aiInput);
  await page.waitFor(`__e2e.vis('ai-cache-note') && __e2e.active().testid === 'ai-region'`);
  assert.deepEqual(mock.posts, [{ request: aiInput, seasonings, genres }]);
  assert.deepEqual(await entries(), [aiNames[0], blockedAi(aiNames[1], '豆腐（避けたい食材）'), aiNames[2]]);
  assert.deepEqual(await call(page, 'raws', 'profile-time-badge'), [timeBadge]);
  assert.equal(await page.eval(`${select('profile-time-badge')}.closest('[data-testid="ai-recipe-card"]').querySelector('[data-testid="ai-recipe-name"]').textContent`), aiNames[0]);
  await filterNotice(page, 'ai-region', 'ai-recipe-card');
  await noSafetyClaims(page, 'ai-region');

  await open(page);
  await call(page, 'setChecks', 'profile-allergen', ['egg', 'peanut']);
  await click(page, 'profile-save');
  await submit(page, allBlockedInput);
  await page.waitFor(`__e2e.active().testid === 'ai-region'`);
  assert.deepEqual(mock.posts, [{ request: aiInput, seasonings, genres }, { request: allBlockedInput, seasonings, genres }]);
  assert.deepEqual(await entries(), [blockedAi('卵の蒸し物'), blockedAi('ピーナッツ炒め', '落花生（アレルギー）')]);
  await expectText(page, 'profile-no-ai', noAi);
  await filterNotice(page, 'ai-region', 'profile-blocked-ai');
  await noSafetyClaims(page, 'ai-region');
}, { responses });

scenario('調理時間を超えるカタログの料理にだけバッジを付ける', async (page) => {
  await open(page);
  await setValue(page, 'profile-minutes', '10');
  await click(page, 'profile-save');
  await submit(page, '卵、玉ねぎ、ご飯');
  await expectText(page, 'result-count', '作れる料理：2品');
  assert.deepEqual(await call(page, 'attrs', 'recipe-card', 'data-recipe-id'), ['jp-tamagoyaki', 'cn-onion-egg-chahan']);
  assert.deepEqual(await call(page, 'raws', 'profile-time-badge'), [timeBadge]);
  assert.equal(await page.eval(`${select('profile-time-badge')}.closest('[data-testid="recipe-card"]').dataset.recipeId`), 'cn-onion-egg-chahan');
  assert.equal(await visible(page, 'profile-filter-note'), false);
});

scenario('壊れた保存値を開いても、正しい項目を残して画面を使える', async (page) => {
  const valid = { ...empty, allergens: ['egg'], avoid: [{ name: '豆腐', ingredientId: null }],
    goals: ['low_sodium'], genres: ['western'], maxMinutes: 20 };
  const partlyInvalid = { ...valid, allergens: ['egg', 'unknown', 'egg'], avoid: [...valid.avoid, { name: '無効' }],
    goals: ['low_sodium', 'unknown'], genres: ['western', 'unknown'], servings: 11 };
  for (const [value, expected] of [
    ['{broken json', empty], [JSON.stringify({ ...valid, version: 2 }), empty], ['[]', empty],
    [JSON.stringify(partlyInvalid), valid],
  ]) {
    await seed(page, value);
    await page.reload();
    await open(page);
    await expectDraft(page, expected);
    await click(page, 'profile-save');
    assert.deepEqual(await stored(page), expected);
  }
});

scenario('保存できない端末で警告を出し、そのページでは入力した条件を使う', async (page) => {
  await seed(page, JSON.stringify(empty));
  await page.eval(`(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === ${JSON.stringify(profileKey)}) throw new DOMException('Test storage rejection', 'QuotaExceededError');
      return setItem.call(this, key, value);
    };
  })()`);
  await open(page);
  await call(page, 'setChecks', 'profile-allergen', ['egg']);
  await click(page, 'profile-save');
  await expectText(page, 'profile-storage-warning', 'この端末では保存できません。ページを閉じると消えます。');
  assert.equal(await call(page, 'attr', 'profile-storage-warning', 'role'), 'status');
  assert.deepEqual(await stored(page), empty);
  if (await visible(page, 'profile-view')) await click(page, 'profile-back');
  await submit(page, '卵');
  await expectText(page, 'profile-no-match', '条件に合う料理が見つかりませんでした。');
  await page.reload();
  await expectText(page, 'profile-summary', '食事の条件：未設定');
  await submit(page, '卵');
  await expectText(page, 'result-count', '作れる料理：1品');
});

async function tabTo(page, id) {
  for (let presses = 0; presses < 40 && await active(page) !== id; presses += 1) await page.key('Tab');
  assert.equal(await active(page), id, `Tab reaches ${id}`);
}

async function auditMobile(page) {
  const { clientWidth, scrollWidth, bodyScrollWidth } = await call(page, 'metrics');
  assert.equal(clientWidth, 360);
  assert.ok(Math.max(scrollWidth, bodyScrollWidth) <= clientWidth, 'no horizontal scrolling');
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('#profile-view input, #profile-view button'))
    .filter((el) => el.getClientRects().length > 0).filter((el) => {
      const target = el.matches('[type="checkbox"]') ? el.labels[0] : el;
      const { width, height } = target.getBoundingClientRect();
      return width < 44 || height < 44 || parseFloat(getComputedStyle(target).fontSize) < 16;
    }).map((el) => el.dataset.testid)`), [], 'controls and labels at least 44px, fonts at least 16px');
  assert.deepEqual((await call(page, 'heights')).filter(({ h }) => h < 44), []);
  assert.deepEqual((await call(page, 'contrast')).filter(({ ratio }) => ratio < 4.5), []);
  assert.deepEqual((await call(page, 'typography')).small, []);
  assert.deepEqual(await call(page, 'a11y'), []);
}

scenario('360px 幅で Tab と Enter から条件を入力し、保存して検索する', async (page) => {
  await tabTo(page, 'open-profile');
  await page.key('Enter');
  await tabTo(page, 'profile-allergen');
  assert.equal(await page.eval('document.activeElement.value'), 'egg');
  await page.key('Space');
  await tabTo(page, 'profile-avoid-input');
  assert.equal(await page.eval(`(() => {
    const css = getComputedStyle(document.activeElement);
    return parseFloat(css.outlineWidth) > 0 && css.outlineStyle !== 'none' && css.outlineColor !== 'rgba(0, 0, 0, 0)';
  })()`), true);
  await page.type('a'.repeat(40));
  await page.key('Enter');
  await expectText(page, 'profile-avoid-count', '1 / 30');
  await tabTo(page, 'profile-servings');
  await page.type('2');
  await tabTo(page, 'profile-minutes');
  await page.type('10');
  await auditMobile(page);
  await tabTo(page, 'profile-save');
  await page.key('Enter');
  assert.equal(await active(page), 'open-profile');
  await expectText(page, 'profile-summary', '食事の条件：アレルギー・食べられない食材：卵／避けたい食材：1品／人数：2人／時間：10分まで');
  await tabTo(page, 'ingredient-input');
  await page.type('卵');
  await page.key('Enter');
  assert.equal(await active(page), 'results');
  await expectText(page, 'profile-no-match', '条件に合う料理が見つかりませんでした。');
  await filterNotice(page, 'results', 'profile-no-match');
  await auditMobile(page);
}, { viewport: { width: 360, height: 800, mobile: true } });
