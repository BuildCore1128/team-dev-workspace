import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { after, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Browser } from './cdp.mjs';

const SUBPATH = '/team-dev-workspace/';
const WORKER_URL = 'https://shokulink-api.ehj8464.workers.dev/api/recommend';
const PANTRY_KEY = 'recipe-app:pantry:v1';
const SETTINGS_KEY = 'recipe-app:v1';
const EMPTY = 'まだ登録がありません。上のフォームから追加してください。';
const SEASONING = '調味料は「設定」で管理します。';
const STORAGE_WARNING = 'この端末では保存できません。ページを閉じると消えます。';
const DUPLICATE = '「卵」はすでに登録されています。量を変えるときは、一覧の「編集」を使ってください。';
const FIELDS = ['pantry-name', 'pantry-quantity', 'pantry-unit'];
const TYPES = {
  html: ['text/html', 'Document'],
  css: ['text/css', 'Stylesheet'],
  js: ['text/javascript', 'Script'],
};
const assets = new Map([
  'index.html', 'styles.css', 'src/catalog.js', 'src/segment.js', 'src/search.js', 'src/planner.js',
  'i18n/i18n-core.js', 'i18n/m-static.js', 'i18n/m-app.js', 'i18n/m-ai.js', 'i18n/m-pantry.js',
  'i18n/m-plan.js', 'i18n/m-health.js', 'i18n/m-data.js', 'i18n/i18n.js', 'i18n/i18n.css',
  'src/storage.js', 'src/app.js',
  'recommend/config.js', 'recommend/recommend-core.js', 'recommend/recommend.js', 'recommend/recommend.css',
  'pantry/pantry-core.js', 'pantry/pantry.js', 'pantry/pantry.css',
  'photo/photo-core.js', 'photo/photo.js', 'photo/photo.css',
  'profile/profile-core.js', 'profile/profile-ui-core.js', 'profile/profile.js', 'profile/profile.css',
  'plan/plan-core.js', 'plan/plan-ui-core.js', 'plan/plan.js', 'plan/plan.css',
  'shopping/shopping-core.js', 'shopping/shopping.js', 'shopping/shopping.css',
  'nutrition/nutrition-core.js', 'substitute/substitute-core.js',
  'detail/detail-health-core.js', 'detail/detail-health.js', 'detail/detail-health.css',
].map((file) => {
  const [mime, type] = TYPES[file.split('.').at(-1)];
  return [SUBPATH + file, { mime, type, body: fs.readFileSync(new URL(`../../${file}`, import.meta.url)) }];
}));

const browser = await Browser.launch();
after(() => browser.close());
const server = http.createServer((req, res) => {
  const asset = assets.get(req.url);
  if (req.method !== 'GET' || !asset) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': `${asset.mime}; charset=utf-8`, 'cache-control': 'no-store' });
  res.end(asset.body);
});
after(() => new Promise((resolve) => server.close(resolve)));
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const origin = `http://127.0.0.1:${server.address().port}`;

function intercept(page, workerReplies) {
  const unexpected = [];
  const protocolErrors = [];
  const paused = [];
  const workerPosts = [];
  const observedWorker = [];
  const pausedWorker = [];
  const expectedProblems = new Set();
  const isMockedWorker = ({ url, method }) => workerReplies && url === WORKER_URL && ['OPTIONS', 'POST'].includes(method);

  async function respond({ request, requestId, networkId }) {
    if (networkId || request.method === 'POST') pausedWorker.push(`${networkId} ${request.method}`);
    let status = 204;
    let body;
    if (request.method === 'POST') {
      const reply = workerReplies[workerPosts.length];
      if (!reply) {
        unexpected.push('extra POST to the mock Worker');
        return page.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
      }
      const postData = request.postData ?? (await page.send('Network.getRequestPostData', { requestId: networkId })).postData;
      workerPosts.push(JSON.parse(postData));
      [status, body] = reply;
    }
    if (status >= 400) expectedProblems.add(`HTTP ${status}: ${WORKER_URL}`);
    return page.send('Fetch.fulfillRequest', {
      requestId,
      responseCode: status,
      responseHeaders: [
        { name: 'Access-Control-Allow-Origin', value: origin },
        { name: 'Access-Control-Allow-Methods', value: 'POST, OPTIONS' },
        { name: 'Access-Control-Allow-Headers', value: 'Content-Type' },
        { name: 'Content-Type', value: 'application/json; charset=utf-8' },
        { name: 'Cache-Control', value: 'no-store' },
      ],
      ...(body === undefined ? {} : { body: Buffer.from(JSON.stringify(body)).toString('base64') }),
    });
  }

  function allowed({ url, method }, type) {
    if (method !== 'GET') return false;
    if (url === 'data:,') return true;
    const asset = url.startsWith(origin) && assets.get(url.slice(origin.length));
    return Boolean(asset && asset.type === type);
  }
  const off = page.cdp.on(({ sessionId, method, params }) => {
    if (sessionId !== page.sessionId) return;
    if (method === 'Fetch.requestPaused') {
      const { request, requestId, resourceType } = params;
      paused.push(request.url);
      if (isMockedWorker(request)) {
        respond(params).catch((error) => protocolErrors.push(error.message));
        return;
      }
      const ok = allowed(request, resourceType);
      if (!ok) unexpected.push(`blocked ${request.method} ${request.url}`);
      const release = ok ? page.send('Fetch.continueRequest', { requestId })
        : page.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
      release.catch((error) => protocolErrors.push(error.message));
    }
    if (method === 'Network.requestWillBeSent') {
      if (isMockedWorker(params.request)) {
        observedWorker.push(`${params.requestId} ${params.request.method}`);
        expectedProblems.add(`unexpected request: ${WORKER_URL}`);
      } else if (!allowed(params.request, params.type)) {
        unexpected.push(`${params.request.method} ${params.request.url}`);
      }
    }
    if (method === 'Network.webSocketCreated' || method === 'Network.webTransportCreated') {
      unexpected.push(`${method} ${params.url}`);
    }
  });
  function check() {
    assert.deepEqual(observedWorker.sort(), pausedWorker.sort(), 'every Worker request was intercepted');
    const pageProblems = page.problems.filter((problem) => {
      if (expectedProblems.has(problem)) return false;
      const httpLog = problem.match(/^log\.error\(network\): Failed to load resource: the server responded with a status of (\d+)\b.* (\S+)$/);
      return !httpLog || !expectedProblems.has(`HTTP ${httpLog[1]}: ${httpLog[2]}`);
    });
    assert.deepEqual([...unexpected, ...protocolErrors, ...pageProblems], [], 'browser problems');
  }
  return { paused, workerPosts, check, off };
}

const call = (page, fn, ...args) => page.eval(`__e2e.${fn}(${args.map((arg) => JSON.stringify(arg)).join(',')})`);
const click = (page, id, index = 0) => call(page, 'click', id, index);
const visible = (page, id) => call(page, 'vis', id);
const raw = (page, id) => page.eval(`document.querySelector('[data-testid="${id}"]').textContent`);
const active = async (page) => (await call(page, 'active')).testid;
const open = (page) => click(page, 'open-pantry');
const names = (page) => call(page, 'raws', 'pantry-item-name');
const quantities = (page) => call(page, 'raws', 'pantry-item-qty');

function scenario(number, name, run, { viewport, seasonings = ['salt', 'oil'], workerReplies } = {}) {
  test(`PT-E${String(number).padStart(2, '0')} ${name}`, { timeout: 20000 }, async (t) => {
    const page = await browser.newPage({
      origin,
      viewport,
      initScript: `window.__RECOMMEND_AI_DISABLED__ = ${!workerReplies};
      document.addEventListener('securitypolicyviolation', (event) => {
        console.error('CSP violation', event.violatedDirective, event.blockedURI);
      });`,
    });
    const traffic = intercept(page, workerReplies);
    t.after(async () => {
      try {
        traffic.check();
      } finally {
        traffic.off();
        await page.close();
      }
    });
    // Pause requests before loading even the first document.
    await page.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    await page.goto(`${origin}${SUBPATH}index.html`);
    await call(page, 'setChecks', 'seasoning-checkbox', seasonings);
    await click(page, 'setup-save');
    await run(page, traffic);
  });
}

async function fill(page, name, quantity = '', unit = '') {
  const values = [name, quantity, unit];
  for (const [index, id] of FIELDS.entries()) await call(page, 'setValue', id, values[index]);
}

const draft = (page) => Promise.all(FIELDS.map((id) => call(page, 'value', id)));

async function add(page, ...values) {
  await fill(page, ...values);
  await click(page, 'pantry-submit');
  assert.equal(await visible(page, 'pantry-error'), false);
}

async function expectError(page, values, message, focus) {
  await fill(page, ...values);
  await click(page, 'pantry-submit');
  assert.equal(await visible(page, 'pantry-error'), true);
  assert.equal(await raw(page, 'pantry-error'), message);
  assert.deepEqual(await draft(page), values);
  if (focus) assert.equal(await active(page), focus);
}

const readStorage = (page, key) => page.eval(`localStorage.getItem(${JSON.stringify(key)})`);
const writePantry = (page, value) => page.eval(`localStorage.setItem(${JSON.stringify(PANTRY_KEY)}, ${JSON.stringify(value)})`);

async function reloadPantry(page) {
  const loaded = page.waitEvent('Page.loadEventFired');
  await page.eval('setTimeout(() => location.reload(), 0); true');
  await loaded;
  await open(page);
}

scenario(1, '入口、空の一覧、検索画面への戻り方', async (page) => {
  assert.equal(await visible(page, 'pantry-view'), false);
  assert.equal(await raw(page, 'open-pantry'), '食材を管理する');
  await open(page);
  assert.equal(await visible(page, 'pantry-view'), true);
  assert.equal(await visible(page, 'search-view'), false);
  assert.equal(await page.eval('document.activeElement.id'), 'pantry-title');
  assert.equal(await visible(page, 'pantry-empty'), true);
  assert.equal(await raw(page, 'pantry-empty'), EMPTY);
  assert.equal(await raw(page, 'pantry-count'), '0品');
  assert.equal(await visible(page, 'pantry-search'), false);
  assert.deepEqual(await names(page), []);
  await click(page, 'pantry-back');
  assert.equal(await visible(page, 'pantry-view'), false);
  assert.equal(await visible(page, 'search-view'), true);
  assert.equal(await active(page), 'open-pantry');
});

scenario(2, '登録した食材、件数と量の表示', async (page) => {
  await open(page);
  await add(page, '卵', '6', '個');
  await add(page, '玉ねぎ', '1.5', 'kg');
  await add(page, 'ご飯', '500', 'g');
  await add(page, 'ほうれん草');
  assert.deepEqual(await names(page), ['卵', '玉ねぎ', 'ご飯', 'ほうれん草']);
  assert.deepEqual(await quantities(page), ['6個', '1.5 kg', '500 g', '量は未設定']);
  assert.equal(await raw(page, 'pantry-count'), '4品');
  assert.equal(await visible(page, 'pantry-empty'), false);
  assert.equal(await visible(page, 'pantry-search'), true);
});

scenario(3, '再読み込みで食材の内容と順番が残る', async (page) => {
  const settings = await readStorage(page, SETTINGS_KEY);
  await open(page);
  await add(page, '玉ねぎ', '1.5', 'kg');
  await add(page, 'ほうれん草');
  await add(page, '卵', '6', '個');
  await reloadPantry(page);
  assert.deepEqual(await names(page), ['玉ねぎ', 'ほうれん草', '卵']);
  assert.deepEqual(await quantities(page), ['1.5 kg', '量は未設定', '6個']);
  assert.deepEqual(await call(page, 'attrs', 'pantry-item', 'data-item-id'), ['p1', 'p2', 'p3']);
  assert.equal(await readStorage(page, SETTINGS_KEY), settings);
});

scenario(4, '編集を保存し、やめると Escape で編集を取り消す', async (page) => {
  await open(page);
  await add(page, '玉ねぎ', '1.5', 'kg');
  await click(page, 'pantry-edit');
  assert.deepEqual(await draft(page), ['玉ねぎ', '1500', 'g']);
  assert.equal(await raw(page, 'pantry-submit'), '保存する');
  await fill(page, '豆腐', '2', '丁');
  await click(page, 'pantry-submit');
  await reloadPantry(page);
  assert.deepEqual(await names(page), ['豆腐']);
  assert.deepEqual(await quantities(page), ['2丁']);
  const saved = await readStorage(page, PANTRY_KEY);

  const pressEscape = async () => {
    const escape = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 };
    assert.equal(await call(page, 'focus', 'pantry-name'), true);
    await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...escape });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...escape });
  };
  for (const cancel of [() => click(page, 'pantry-cancel-edit'), pressEscape]) {
    await click(page, 'pantry-edit');
    assert.deepEqual(await draft(page), ['豆腐', '2', '丁']);
    await fill(page, '卵', '3', '個');
    await cancel();
    assert.equal(await visible(page, 'pantry-cancel-edit'), false);
    assert.equal(await raw(page, 'pantry-submit'), '追加する');
    assert.deepEqual(await names(page), ['豆腐']);
    assert.deepEqual(await quantities(page), ['2丁']);
    assert.equal(await readStorage(page, PANTRY_KEY), saved);
  }

  await add(page, '卵', '6', '個');
  assert.deepEqual(await quantities(page), ['2丁', '6個']);
  const savedPieces = await readStorage(page, PANTRY_KEY);
  await click(page, 'pantry-edit', 1);
  assert.deepEqual(await draft(page), ['卵', '6', '個']);
  await click(page, 'pantry-submit');
  assert.equal(await visible(page, 'pantry-error'), false);
  assert.equal(await raw(page, 'pantry-submit'), '追加する');
  assert.deepEqual(await quantities(page), ['2丁', '6個']);
  assert.equal(await readStorage(page, PANTRY_KEY), savedPieces);
});

scenario(5, '行内で削除を確認し、取り消しと削除後のフォーカスを確認する', async (page) => {
  await open(page);
  await add(page, '卵');
  await add(page, '豆腐');
  await add(page, 'ご飯');
  const listItem = '[data-testid="pantry-item"]';
  await click(page, 'pantry-delete', 0);
  assert.equal(await page.eval(`document.querySelector('[data-testid="pantry-delete-confirm"]').closest('${listItem}').dataset.itemId`), 'p1');
  assert.equal(await raw(page, 'pantry-delete-confirm'), '削除する');
  assert.equal(await raw(page, 'pantry-delete-cancel'), 'やめる');
  assert.deepEqual(await names(page), ['卵', '豆腐', 'ご飯']);
  await click(page, 'pantry-delete-cancel');
  assert.equal(await visible(page, 'pantry-delete-confirm'), false);
  assert.deepEqual(await names(page), ['卵', '豆腐', 'ご飯']);
  await click(page, 'pantry-delete', 0);
  await click(page, 'pantry-delete-confirm');
  assert.deepEqual(await names(page), ['豆腐', 'ご飯']);
  assert.equal(await page.eval(`document.activeElement.closest('${listItem}')?.dataset.itemId`), 'p2');
  await click(page, 'pantry-delete', 1);
  await click(page, 'pantry-delete-confirm');
  assert.deepEqual(await names(page), ['豆腐']);
  assert.equal(await active(page), 'pantry-name');
});

scenario(6, '多言語の重複で文言、入力と既存の編集ボタンへのフォーカスを確認する', async (page) => {
  await open(page);
  await add(page, '豆腐');
  await add(page, '卵');
  for (const name of ['계란', 'egg', '鸡蛋']) {
    await expectError(page, [name, '2', '個'], DUPLICATE, 'pantry-edit');
    assert.equal(await page.eval('document.activeElement.closest("[data-item-id]").dataset.itemId'), 'p2');
  }
  assert.deepEqual(await names(page), ['豆腐', '卵']);
});

scenario(7, '各入力エラーと 101 品目のエラーを仕様の文言で表示する', async (page) => {
  await open(page);
  await add(page, '卵');
  const errors = [
    [[' 　', '', ''], '食材の名前を入力してください。', 'pantry-name'],
    [['卵\u0001', '', ''], 'この名前は使えません。', 'pantry-name'],
    [['あ'.repeat(41), '', ''], '名前は40文字までです。', 'pantry-name'],
    [['玉ねぎ', '', 'g'], '単位を入れるときは、量も入力してください。', 'pantry-quantity'],
    [['玉ねぎ', '1', ''], '量を入れるときは、単位（g・ml・個など）も入力してください。', 'pantry-unit'],
    [['玉ねぎ', '1', '本'.repeat(9)], '単位は8文字までです。', 'pantry-unit'],
    [['玉ねぎ', '0', 'g'], '量は0より大きい数で入力してください（1,000,000まで）。', 'pantry-quantity'],
    [['塩', '', ''], SEASONING, 'pantry-name'],
    [['卵', '', ''], DUPLICATE, 'pantry-edit'],
  ];
  const original = await readStorage(page, PANTRY_KEY);
  for (const [values, message, focus] of errors) await expectError(page, values, message, focus);
  assert.equal(await call(page, 'attr', 'pantry-error', 'role'), 'alert');
  assert.equal(await readStorage(page, PANTRY_KEY), original);

  const items = Array.from({ length: 100 }, (_, index) => ({
    id: `p${index + 1}`, name: `食材${index + 1}`, ingredientId: null, quantity: null, unit: null,
  }));
  const full = JSON.stringify({ version: 1, nextId: 101, items });
  await writePantry(page, full);
  await reloadPantry(page);
  assert.equal(await raw(page, 'pantry-count'), '100品');
  await expectError(page, ['食材101', '', ''], '登録できるのは100品までです。');
  assert.equal(await raw(page, 'pantry-count'), '100品');
  assert.equal(await readStorage(page, PANTRY_KEY), full);
});

scenario(8, '調味料は日本語、英語と韓国語で入力しても登録できない', async (page) => {
  await open(page);
  for (const name of ['塩', 'salt', '소금']) {
    await expectError(page, [name, '', ''], SEASONING, 'pantry-name');
  }
  assert.deepEqual(await names(page), []);
});

scenario(9, '辞書にない名前を入力した文字のまま登録できる', async (page) => {
  await open(page);
  const unknown = ['ほうれん草', 'spinach', '시금치'];
  for (const name of unknown) await add(page, name);
  assert.deepEqual(await names(page), unknown);
  const { items } = JSON.parse(await readStorage(page, PANTRY_KEY));
  assert.deepEqual(items.map(({ ingredientId }) => ingredientId), [null, null, null]);
});

scenario(10, 'HTML の形をした名前を文字として表示する', async (page) => {
  await open(page);
  await page.eval('window.__pantryAlertCount = 0; window.alert = () => { window.__pantryAlertCount += 1; }; true');
  const name = '<img src=x onerror=alert(1)>';
  await add(page, name);
  assert.equal(await raw(page, 'pantry-item-name'), name);
  assert.equal(await page.eval('document.querySelectorAll("#pantry-view img, #pantry-view [onerror]").length'), 0);
  assert.equal(await page.eval('window.__pantryAlertCount'), 0);
});

scenario(11, '破損した保存データと保存失敗から操作を続けられる', async (page) => {
  const brokenJson = '{broken json';
  await writePantry(page, brokenJson);
  await reloadPantry(page);
  assert.equal(await visible(page, 'pantry-empty'), true);
  assert.equal(await visible(page, 'pantry-storage-warning'), false);
  await page.eval(`(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === ${JSON.stringify(PANTRY_KEY)}) throw new DOMException('quota', 'QuotaExceededError');
      setItem.call(this, key, value);
    };
  })()`);
  await add(page, '卵', '6', '個');
  assert.equal(await visible(page, 'pantry-storage-warning'), true);
  assert.equal(await call(page, 'attr', 'pantry-storage-warning', 'role'), 'status');
  assert.equal(await raw(page, 'pantry-storage-warning'), STORAGE_WARNING);
  await add(page, '玉ねぎ');
  await click(page, 'pantry-delete', 0);
  await click(page, 'pantry-delete-confirm');
  assert.deepEqual(await names(page), ['玉ねぎ']);
  assert.equal(await raw(page, 'pantry-storage-warning'), STORAGE_WARNING);
  assert.equal(await readStorage(page, PANTRY_KEY), brokenJson);
});

scenario(12, '検索欄へ引き渡し、検索の実行と通信は起こさない', async (page, traffic) => {
  await call(page, 'setValue', 'ingredient-input', '卵、ご飯、玉ねぎ');
  await click(page, 'search-button');
  assert.deepEqual(await call(page, 'attrs', 'recipe-card', 'data-recipe-id'), ['cn-onion-egg-chahan']);
  const before = [page.requests.length, traffic.paused.length];
  await page.eval(`(() => {
    window.__pantryResultUpdates = 0;
    new MutationObserver(() => { window.__pantryResultUpdates += 1; })
      .observe(document.getElementById('results'), { childList: true });
    __e2e.setValue('ingredient-input', 'にんじん');
    __e2e.click('open-pantry');
  })()`);
  await add(page, '계란');
  await add(page, 'onions');
  await add(page, 'ほうれん草');
  assert.equal(await raw(page, 'pantry-search'), 'この食材で料理を探す');
  await click(page, 'pantry-search');
  assert.equal(await visible(page, 'search-view'), true);
  assert.equal(await visible(page, 'pantry-view'), false);
  assert.equal(await call(page, 'value', 'ingredient-input'), '卵、玉ねぎ、ほうれん草');
  assert.equal(await active(page), 'ingredient-input');
  // The existing search debounces input changes for 300ms.
  await delay(450);
  assert.equal(await page.eval('window.__pantryResultUpdates'), 0);
  assert.deepEqual([page.requests.length, traffic.paused.length], before, 'no network activity');
});

scenario(13, '料理の詳細に未登録の材料だけを表示し、材料一覧の文字を保つ', async (page) => {
  const openRecipe = () => call(page, 'clickCard', 'jp-oyakodon');
  const ingredients = () => call(page, 'raws', 'detail-ingredient');
  await call(page, 'setValue', 'ingredient-input', '鶏肉、卵、玉ねぎ、ご飯');
  await click(page, 'search-button');
  await openRecipe();
  assert.equal(await visible(page, 'detail-pantry-status'), false);
  const original = await ingredients();
  assert.ok(original.includes('水　100ml') && original.includes('三つ葉　少々（なくてもOK）'));
  await click(page, 'detail-back');
  await open(page);
  await add(page, 'eggs', '1', '個');
  await click(page, 'pantry-back');
  await openRecipe();
  assert.equal(await visible(page, 'detail-pantry-status'), true);
  assert.equal(await raw(page, 'detail-pantry-status'), '登録にない材料：鶏肉、玉ねぎ、ご飯');
  assert.deepEqual(await ingredients(), original);
  await click(page, 'detail-back');
  await open(page);
  for (const name of ['닭고기', 'onions', '米饭']) await add(page, name);
  await click(page, 'pantry-back');
  await openRecipe();
  assert.equal(await raw(page, 'detail-pantry-status'), '必要な材料は、すべて登録されています。');
  assert.deepEqual(await ingredients(), original);
}, { seasonings: ['soy-sauce', 'mirin', 'sugar'] });

async function tabTo(page, id) {
  for (let presses = 0; presses < 20 && await active(page) !== id; presses += 1) await page.key('Tab');
  assert.equal(await active(page), id, `Tab reaches ${id}`);
}

async function auditMobile(page) {
  const { clientWidth, scrollWidth, bodyScrollWidth } = await call(page, 'metrics');
  assert.equal(clientWidth, 360);
  assert.ok(Math.max(scrollWidth, bodyScrollWidth) <= clientWidth, 'no horizontal scrolling');
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('#pantry-view input, #pantry-view button'))
    .filter((el) => el.getClientRects().length > 0).filter((el) => {
      const { width, height } = el.getBoundingClientRect();
      return width < 44 || height < 44 || (el.matches('input') && parseFloat(getComputedStyle(el).fontSize) < 16);
    }).map((el) => el.dataset.testid)`), [], 'controls at least 44px and input fonts at least 16px');
  assert.deepEqual((await call(page, 'contrast')).filter(({ ratio }) => ratio < 4.5), []);
  assert.deepEqual(await call(page, 'a11y'), []);
}

scenario(14, '360px 幅の表示とキーボードだけでの登録、編集、削除', async (page) => {
  await tabTo(page, 'open-pantry');
  await page.key('Enter');
  await auditMobile(page);
  await tabTo(page, 'pantry-name');
  assert.equal(await page.eval(`(() => {
    const css = getComputedStyle(document.activeElement);
    return parseFloat(css.outlineWidth) > 0 && css.outlineStyle !== 'none' && css.outlineColor !== 'rgba(0, 0, 0, 0)';
  })()`), true);
  const name = 'spinach'.repeat(5);
  await page.type(name);
  await page.key('Enter');
  assert.deepEqual(await names(page), [name]);
  await tabTo(page, 'pantry-edit');
  await page.key('Enter');
  await auditMobile(page);
  await tabTo(page, 'pantry-quantity');
  await page.type('2');
  await tabTo(page, 'pantry-unit');
  await page.type('個');
  await tabTo(page, 'pantry-submit');
  await page.key('Enter');
  assert.deepEqual(await quantities(page), ['2個']);
  await tabTo(page, 'pantry-delete');
  await page.key('Enter');
  await auditMobile(page);
  await tabTo(page, 'pantry-delete-confirm');
  await page.key('Enter');
  assert.deepEqual(await names(page), []);
  assert.equal(await active(page), 'pantry-name');
}, { viewport: { width: 360, height: 800, mobile: true } });

scenario(15, 'ページの静的な通信がすべて横取りされている', async (page, traffic) => {
  const expected = [...assets.keys()].map((pathname) => origin + pathname).sort();
  assert.deepEqual(page.requests.filter((url) => url !== 'data:,').sort(), expected);
  assert.deepEqual(traffic.paused.filter((url) => url !== 'data:,').sort(), expected);
});

scenario(16, '登録した食材で AI 検索し、失敗時は従来の料理詳細に未登録の材料を表示する', async (page, traffic) => {
  const requestCounts = () => [page.requests, traffic.paused].map((urls) => urls.filter((url) => url !== 'data:,').length);
  const beforeHandoff = requestCounts();
  await open(page);
  await add(page, '卵');
  await add(page, '豆腐');
  await click(page, 'pantry-search');
  assert.equal(await call(page, 'value', 'ingredient-input'), '卵、豆腐');
  assert.equal(await active(page), 'ingredient-input');
  // The input refresh uses a 300ms debounce.
  await delay(450);
  assert.deepEqual(requestCounts(), beforeHandoff, 'no network activity on handoff');
  assert.equal(await raw(page, 'results'), '');
  assert.equal(await raw(page, 'ai-region'), '');

  await click(page, 'search-button');
  await page.waitFor(`__e2e.active().testid === 'ai-region' && __e2e.vis('ai-recipe-card')`);
  assert.deepEqual(traffic.workerPosts, [{ request: '卵、豆腐', seasonings: ['salt', 'oil'], genres: [] }]);
  assert.equal(await raw(page, 'ai-recipe-name'), '豆腐の卵とじ');
  const aiResults = await raw(page, 'ai-region');
  const afterSuccess = requestCounts();

  await open(page);
  assert.equal(await visible(page, 'ai-region'), false);
  await click(page, 'pantry-back');
  assert.equal(await visible(page, 'ai-region'), true);
  assert.equal(await call(page, 'attr', 'ai-region', 'aria-live'), 'polite');
  assert.equal(await active(page), 'open-pantry');
  await call(page, 'setValue', 'ingredient-input', '卵、豆腐、砂糖');
  await delay(450);
  assert.equal(await page.eval('window.RecommendAI.isShowingAi()'), true);
  assert.equal(await raw(page, 'ai-region'), aiResults);
  assert.equal(await raw(page, 'results'), '');
  assert.deepEqual(requestCounts(), afterSuccess, 'no network activity on return or input');

  await click(page, 'search-button');
  await page.waitFor(`__e2e.active().testid === 'results' && __e2e.vis('ai-fallback-notice')`);
  assert.equal(traffic.workerPosts.length, 2);
  assert.equal(traffic.workerPosts[1].request, '卵、豆腐、砂糖');
  assert.equal(await visible(page, 'ai-recipe-card'), false);
  assert.match(await raw(page, 'ai-fallback-notice'), /いつもの検索結果を表示しています/);
  await call(page, 'clickCard', 'jp-tamagoyaki');
  assert.equal(await visible(page, 'detail-pantry-status'), true);
  assert.equal(await raw(page, 'detail-pantry-status'), '登録にない材料：砂糖');
}, { workerReplies: [
  [200, {
    status: 'ok', language: 'ja',
    understood: { ingredients: ['卵', '豆腐'], avoid: [], servings: 1, maxMinutes: 0, goals: [] },
    recipes: [{
      name: '豆腐の卵とじ', summary: '', minutes: 10, difficulty: 'easy', servings: 1,
      ingredients: [
        { name: '卵', amount: '1個', kind: 'main', have: true },
        { name: '豆腐', amount: '半丁', kind: 'main', have: true },
      ],
      missing: [], steps: ['豆腐と卵を加熱します。'], healthNotes: [],
    }],
    notices: [], usage: { dailyLimit: 20, dailyRemaining: 19 },
    meta: { provider: 'gemini', model: 'mock', inputTokens: 1, outputTokens: 1 },
  }],
  [503, { error: { code: 'ai_unavailable', message: '一時的に利用できません。' } }],
] });
