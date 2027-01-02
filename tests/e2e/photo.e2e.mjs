import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { after, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Browser } from './cdp.mjs';

const subpath = '/team-dev-workspace/';
const workerUrl = 'https://shokulink-api.ehj8464.workers.dev/api/vision';
const pantryKey = 'recipe-app:pantry:v1';
const privacy = '写真は、読み取りのためにGoogle（Gemini）に送られ、保存されません。送る前に、カード番号・氏名・住所などが写っていないか確認してください。';
const unreadable = 'この写真は読み取れませんでした。別の写真でお試しください。';
const unavailable = 'この環境では、写真の読み取りが使えません。食材は手で登録できます。';
const daily = '今日のAIの回数の上限に達しました。食材は手で登録できます。';
const rate = '続けて送りすぎです。少し待ってから、もう一度お試しください。';
const retry = '読み取れませんでした。もう一度お試しください。食材は手で登録できます。';
const noFood = '食材が見つかりませんでした。別の写真でお試しください。';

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
  contentType: mime[file.split('.').at(-1)],
  body: fs.readFileSync(new URL(`../../${file}`, import.meta.url)),
}]));

const browser = await Browser.launch();
after(() => browser.close());
const server = http.createServer((req, res) => {
  const asset = assets.get(req.url);
  if (req.method !== 'GET' || !asset) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': `${asset.contentType}; charset=utf-8`, 'cache-control': 'no-store' });
  res.end(asset.body);
});
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
after(() => new Promise((resolve) => server.close(resolve)));
const origin = `http://127.0.0.1:${server.address().port}`;

function intercept(page) {
  const posts = [];
  const paused = [];
  const observed = [];
  const problems = [];
  const expectedProblems = new Set([`unexpected request: ${workerUrl}`]);
  const allowed = ({ url, method }) => method === 'GET' && (url === 'data:,' ||
    (url.startsWith(origin) && assets.has(url.slice(origin.length))));

  function fulfill(requestId, responseCode, body) {
    if (responseCode >= 400) expectedProblems.add(`HTTP ${responseCode}: ${workerUrl}`);
    return page.send('Fetch.fulfillRequest', {
      requestId,
      responseCode,
      responseHeaders: [
        { name: 'Access-Control-Allow-Origin', value: origin },
        { name: 'Access-Control-Allow-Methods', value: 'POST, OPTIONS' },
        { name: 'Access-Control-Allow-Headers', value: 'Content-Type' },
        { name: 'Content-Type', value: 'application/json; charset=utf-8' },
        { name: 'Cache-Control', value: 'no-store' },
      ],
      ...(body === undefined ? {} : { body: Buffer.from(body).toString('base64') }),
    });
  }

  async function onPaused({ requestId, networkId, request }) {
    if (request.url === workerUrl && ['OPTIONS', 'POST'].includes(request.method)) {
      if (networkId || request.method === 'POST') paused.push(`${networkId} ${request.method}`);
      if (request.method === 'OPTIONS') await fulfill(requestId, 204);
      else posts.push({ requestId, networkId, request });
    } else if (allowed(request)) {
      await page.send('Fetch.continueRequest', { requestId });
    } else {
      problems.push(`blocked ${request.method} ${request.url}`);
      await page.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
    }
  }

  const off = page.cdp.on(({ sessionId, method, params }) => {
    if (sessionId !== page.sessionId) return;
    if (method === 'Fetch.requestPaused') onPaused(params).catch((error) => problems.push(error.message));
    if (method === 'Network.requestWillBeSent') {
      const { requestId, request } = params;
      if (request.url === workerUrl) observed.push(`${requestId} ${request.method}`);
      else if (!allowed(request)) problems.push(`unexpected ${request.method} ${request.url}`);
    }
    if (method === 'Network.webSocketCreated' || method === 'Network.webTransportCreated') {
      problems.push(`${method} ${params.url}`);
    }
  });

  return {
    off, posts, observed,
    async nextPost(number) {
      const deadline = Date.now() + 4000;
      while (posts.length < number && Date.now() < deadline) await delay(20);
      assert.equal(posts.length, number, 'intercepted POST count');
      const { requestId, networkId, request } = posts[number - 1];
      const postData = request.postData ?? (await page.send('Network.getRequestPostData', { requestId: networkId })).postData;
      const type = Object.entries(request.headers).find(([name]) => name.toLowerCase() === 'content-type')?.[1];
      assert.equal(type, 'application/json');
      return {
        body: JSON.parse(postData),
        respond: (status, body) => fulfill(requestId, status, JSON.stringify(body)),
        brokenJson: () => fulfill(requestId, 200, '{broken json'),
        expectAbort: () => {
          expectedProblems.add(`request failed: net::ERR_ABORTED ${networkId}`);
          expectedProblems.add(`log.error(network): Failed to load resource: net::ERR_ABORTED ${workerUrl}`);
        },
        fail: () => {
          expectedProblems.add(`request failed: net::ERR_CONNECTION_FAILED ${networkId}`);
          expectedProblems.add(`log.error(network): Failed to load resource: net::ERR_CONNECTION_FAILED ${workerUrl}`);
          return page.send('Fetch.failRequest', { requestId, errorReason: 'ConnectionFailed' });
        },
      };
    },
    check() {
      assert.deepEqual(observed.sort(), paused.sort(), 'every Worker request was intercepted');
      const pageProblems = page.problems.filter((problem) => {
        if (expectedProblems.has(problem)) return false;
        const httpLog = problem.match(/^log\.error\(network\): Failed to load resource: the server responded with a status of (\d+)\b.* (\S+)$/);
        return !httpLog || !expectedProblems.has(`HTTP ${httpLog[1]}: ${httpLog[2]}`);
      });
      assert.deepEqual([...problems, ...pageProblems], [], 'browser problems');
    },
  };
}

const call = (page, method, ...args) => page.eval(`__e2e.${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`);
const click = (page, id, index) => index === undefined ? call(page, 'click', id) : call(page, 'click', id, index);
const visible = (page, id) => call(page, 'vis', id);
const raw = (page, id) => call(page, 'raw', id);
const active = async (page) => (await call(page, 'active')).testid;
const select = (id) => `document.querySelector('[data-testid="${id}"]')`;
const enabled = `!${select('photo-submit')}.disabled`;
const open = (page) => click(page, 'open-photo');
const submit = (page) => click(page, 'photo-submit');
const forceSubmit = (page) => page.eval(`(() => {
  const button = ${select('photo-submit')};
  button.form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: button }));
})()`);
const storage = (page) => page.eval('({local: Object.entries(localStorage), session: Object.entries(sessionStorage)})');
const savedItems = (page) => page.eval(`JSON.parse(localStorage.getItem(${JSON.stringify(pantryKey)}))?.items ?? []`);
const waitVisible = (page, id) => page.waitFor(`__e2e.vis(${JSON.stringify(id)})`);

function scenario(name, run, { initScript = '', viewport, disableRecommend = false } = {}) {
  test(name, { timeout: 20_000 }, async (t) => {
    const page = await browser.newPage({
      origin, viewport,
      initScript: `window.__RECOMMEND_AI_DISABLED__ = ${disableRecommend};
        document.addEventListener('securitypolicyviolation', (event) => {
          console.error('CSP violation', event.violatedDirective, event.blockedURI);
        });
        ${initScript}`,
    });
    const mock = intercept(page);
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
    await click(page, 'setup-save');
    await run(page, mock);
  });
}

const exifTag = 'PHOTO_E2E_ORIGINAL';
const exifDescription = Buffer.from(`${exifTag}\0`);
const exif = Buffer.concat([
  Buffer.from('ffe1000045786966000049492a000800000001000e010200', 'hex'),
  Buffer.from([exifDescription.length, 0, 0, 0, 26, 0, 0, 0, 0, 0, 0, 0]),
  exifDescription,
]);
exif.writeUInt16BE(exif.length - 2, 2);

function chooseFile(page, { type = 'image/png', bytes, prefix = [], width = 48, height = 32, withExif = false } = {}) {
  return page.eval(`(async () => {
    const type = ${JSON.stringify(type)};
    let contents;
    if (${bytes !== undefined}) {
      const data = new Uint8Array(${bytes ?? 0});
      data.set(${JSON.stringify(prefix)});
      contents = [data];
    } else {
      const canvas = document.createElement('canvas');
      canvas.width = ${width};
      canvas.height = ${height};
      const drawing = canvas.getContext('2d');
      drawing.fillStyle = '#d07536';
      drawing.fillRect(0, 0, canvas.width, canvas.height);
      drawing.fillStyle = '#2b482b';
      drawing.fillRect(0, 0, canvas.width / 2, canvas.height / 3);
      const image = await new Promise((resolve) => canvas.toBlob(resolve, type));
      contents = ${withExif}
        ? [image.slice(0, 2), Uint8Array.from(atob('${exif.toString('base64')}'), (ch) => ch.charCodeAt(0)), image.slice(2)]
        : [image];
    }
    const transfer = new DataTransfer();
    const file = new File(contents, 'photo-e2e.' + type.split('/')[1], { type });
    const sourceHasExif = ${withExif} && new TextDecoder().decode(await file.arrayBuffer()).includes(${JSON.stringify(exifTag)});
    transfer.items.add(file);
    const input = ${select('photo-file')};
    input.files = transfer.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return sourceHasExif;
  })()`);
}

async function prepare(page, kind = 'receipt', file) {
  await click(page, `photo-kind-${kind}`);
  const sourceHasExif = await chooseFile(page, file);
  await page.waitFor(enabled);
  return sourceHasExif;
}

function candidate(index, ingredientName, fields = {}) {
  return { id: `c${index}`, name: ingredientName, ingredientName,
    quantity: null, unit: null, confident: true, note: '', ...fields };
}

function success(kind = 'receipt', candidates = [candidate(1, '卵')], status = 'ok') {
  return { status, kind, candidates, ignored: 3, notices: [],
    usage: { dailyLimit: 20, dailyRemaining: 17 },
    meta: { provider: 'gemini', model: 'mock', inputTokens: 1200, outputTokens: 240 } };
}

async function expectText(page, id, message) {
  await page.waitFor(`__e2e.vis(${JSON.stringify(id)}) && __e2e.raw(${JSON.stringify(id)}) === ${JSON.stringify(message)}`);
}

async function expectError(page, message) {
  await expectText(page, 'photo-error', message);
  assert.equal(await raw(page, 'photo-loading'), '');
  assert.equal(await visible(page, 'photo-candidates'), false);
  assert.equal(await visible(page, 'photo-register'), false);
}

function rowValue(page, index, field, value) {
  return page.eval(`(() => {
    const control = document.querySelectorAll('[data-testid="photo-candidate-${field}"]')[${index}];
    if (${value !== undefined}) {
      control.value = ${JSON.stringify(value ?? '')};
      control.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return control.value;
  })()`);
}

async function noPosts(page, mock, count) {
  await page.eval('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  assert.equal(mock.posts.length, count);
  if (count === 0) assert.deepEqual(mock.observed, [], 'no request or preflight to Worker');
}

scenario('写真の入口、種類、ファイル指定と送る前の案内', async (page, mock) => {
  assert.equal(await visible(page, 'photo-view'), false);
  assert.equal(await raw(page, 'open-photo'), '写真から食材を読み取る');
  await open(page);
  for (const id of ['search-view', 'pantry-view']) assert.equal(await visible(page, id), false);
  assert.equal(await visible(page, 'photo-view'), true);
  assert.equal(await page.eval('document.activeElement.id'), 'photo-title');
  assert.equal(await raw(page, 'photo-privacy-note'), privacy);
  assert.equal(await call(page, 'attr', 'photo-file', 'type'), 'file');
  assert.equal(await call(page, 'attr', 'photo-file', 'accept'), 'image/jpeg,image/png,image/webp');
  assert.equal(await call(page, 'attr', 'photo-file', 'capture'), null);
  for (const kind of ['receipt', 'fridge']) {
    const control = `photo-kind-${kind}`;
    assert.equal(await call(page, 'attr', control, 'type'), 'radio');
    assert.deepEqual(await call(page, 'checked', control), []);
  }
  assert.equal(await page.eval(enabled), false);
  await click(page, 'photo-kind-receipt');
  assert.equal(await page.eval(enabled), false);
  await chooseFile(page);
  await page.waitFor(enabled);
  await noPosts(page, mock, 0);
  await click(page, 'photo-back');
  assert.equal(await active(page), 'open-photo');
  assert.equal(await visible(page, 'search-view'), true);

  await click(page, 'open-pantry');
  assert.equal(await raw(page, 'pantry-open-photo'), '写真から食材を読み取る');
  await click(page, 'pantry-open-photo');
  assert.equal(await visible(page, 'photo-view'), true);
  assert.equal(await visible(page, 'pantry-view'), false);
  assert.deepEqual(await call(page, 'checked', 'photo-kind-receipt'), []);
  assert.equal(await page.eval(`${select('photo-file')}.files.length`), 0);
  await chooseFile(page);
  await noPosts(page, mock, 0);
  assert.equal(await page.eval(enabled), false);
  await submit(page);
  await forceSubmit(page);
  await noPosts(page, mock, 0);
  await click(page, 'photo-kind-fridge');
  await page.waitFor(enabled);
  await click(page, 'photo-back');
  assert.equal(await active(page), 'pantry-open-photo');
  assert.equal(await visible(page, 'pantry-view'), true);
  await noPosts(page, mock, 0);
});

scenario('形式、大きさ、壊れた写真と変換後の上限を通信の前に検査する', async (page, mock) => {
  await open(page);
  await click(page, 'photo-kind-receipt');
  for (const [file, message] of [
    [{ type: 'text/plain', bytes: 16 }, '写真はJPEG・PNG・WebPのいずれかにしてください。'],
    [{ bytes: 10_000_001 }, '写真が大きすぎます（10 MBまで）。'],
    [{ bytes: 16 }, unreadable],
    [{ type: 'image/jpeg', bytes: 16, prefix: [0xff, 0xd8, 0xff] }, unreadable],
  ]) {
    await chooseFile(page, file);
    await expectError(page, message);
    assert.equal(await page.eval(enabled), false);
    await submit(page);
    await noPosts(page, mock, 0);
  }

  await page.eval(`(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      if (type === 'image/jpeg') callback(new Blob([new Uint8Array(1_050_001)], { type }));
      else encode.call(this, callback, type, quality);
    };
    window.restorePhotoEncoding = () => { HTMLCanvasElement.prototype.toBlob = encode; };
  })()`);
  await chooseFile(page);
  await expectError(page, unreadable);
  assert.equal(await page.eval(enabled), false);
  await noPosts(page, mock, 0);
  await page.eval('restorePhotoEncoding()');
  await chooseFile(page, { type: 'image/webp' });
  await page.waitFor(enabled);
  assert.equal(await visible(page, 'photo-error'), false);
  await noPosts(page, mock, 0);
});

scenario('レシートの JPEG 縮小、候補の修正と明示的な登録、再読み込み後の在庫', async (page, mock) => {
  const before = await storage(page);
  await page.eval(`(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    window.photoEncodes = [];
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      window.photoEncodes.push([type, quality]);
      encode.call(this, callback, type, quality);
    };
  })()`);
  await open(page);
  const sourceHasExif = await prepare(page, 'receipt', { type: 'image/jpeg', width: 1600, height: 800, withExif: true });
  assert.equal(sourceHasExif, true, 'source JPEG has the EXIF tag');
  assert.deepEqual(await page.eval('window.photoEncodes'), [['image/jpeg', null], ['image/jpeg', 0.8]]);
  await noPosts(page, mock, 0);
  await submit(page);
  const post = await mock.nextPost(1);
  assert.deepEqual(Object.keys(post.body).sort(), ['image', 'kind']);
  assert.equal(post.body.kind, 'receipt');
  assert.deepEqual(Object.keys(post.body.image).sort(), ['data', 'mimeType']);
  const { data, mimeType } = post.body.image;
  assert.equal(mimeType, 'image/jpeg');
  assert.ok(data.length <= 1_400_000);
  assert.match(data, /^[A-Za-z0-9+/]+={0,2}$/);
  const bytes = Buffer.from(data, 'base64');
  assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  assert.equal(bytes.includes('Exif\0\0'), false);
  assert.equal(bytes.includes(exifTag), false);
  assert.deepEqual(await page.eval(`(async () => {
    const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), (ch) => ch.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
    const size = [bitmap.width, bitmap.height];
    bitmap.close();
    return size;
  })()`), [1280, 640]);
  await post.respond(200, success('receipt', [
    candidate(1, '卵', { name: '卵 10個入', quantity: 10, unit: '個' }),
    candidate(2, '牛乳', { name: '牛乳 1L', quantity: 1, unit: 'L' }),
    candidate(3, 'トマト', { name: 'ﾄﾏﾄ', confident: false, note: '量は読み取れません' }),
    candidate(4, '豆腐'),
  ]));
  await waitVisible(page, 'photo-candidates');
  const rows = await call(page, 'raws', 'photo-candidate');
  assert.equal(rows.length, 4);
  assert.match(rows[0], /卵 10個入/);
  assert.match(rows[1], /牛乳 1L/);
  assert.match(rows[2], /ﾄﾏﾄ/);
  assert.match(rows[2], /確認が必要/);
  assert.match(rows[2], /量は未設定/);
  assert.equal(await rowValue(page, 2, 'quantity'), '');
  assert.equal(await rowValue(page, 2, 'unit'), '');
  assert.equal(await rowValue(page, 0, 'name'), '卵');
  assert.equal(await rowValue(page, 0, 'quantity'), '10');
  assert.equal(await rowValue(page, 0, 'unit'), '個');
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('[data-testid="photo-candidate-include"]'), (input) => input.checked)`),
    [true, true, false, true]);
  assert.deepEqual(await storage(page), before, 'selection and recognition leave storage unchanged');
  await click(page, 'photo-candidate-include', 1);
  await click(page, 'photo-candidate-include', 2);
  await rowValue(page, 2, 'name', 'ミニトマト');
  await rowValue(page, 2, 'quantity', '0.5');
  await rowValue(page, 2, 'unit', 'kg');
  assert.equal(await call(page, 'count', 'photo-candidate-unset'), 1);
  await click(page, 'photo-register');
  assert.equal(await raw(page, 'photo-result'), '3品を登録しました（0品は登録できませんでした）');
  assert.deepEqual((await savedItems(page)).map(({ name, quantity, unit }) => [name, quantity, unit]),
    [['卵', 10, 'piece'], ['ミニトマト', 500, 'g'], ['豆腐', null, null]]);
  const saved = await storage(page);
  assert.deepEqual(saved.local.filter(([key]) => key !== pantryKey), before.local);
  assert.deepEqual(saved.session, before.session);
  const persisted = JSON.stringify(saved);
  for (const text of [data, exifTag, '卵 10個入', '牛乳 1L', '量は読み取れません']) assert.ok(!persisted.includes(text));
  assert.deepEqual(await page.eval('indexedDB.databases()'), []);
  assert.deepEqual(await page.eval('caches.keys()'), []);

  await page.reload();
  assert.equal(await visible(page, 'photo-view'), false);
  await click(page, 'open-pantry');
  assert.deepEqual(await call(page, 'raws', 'pantry-item-name'), ['卵', 'ミニトマト', '豆腐']);
  assert.deepEqual(await call(page, 'raws', 'pantry-item-qty'), ['10個', '500 g', '量は未設定']);
  await click(page, 'pantry-open-photo');
  assert.equal(await visible(page, 'photo-candidates'), false);
  assert.equal(await visible(page, 'photo-to-search'), false);
  assert.equal(await page.eval(`${select('photo-file')}.files.length`), 0);
  await noPosts(page, mock, 1);
});

scenario('冷蔵庫の写真で食材が見つからないときは案内し、選び直して候補を確認する', async (page, mock) => {
  await click(page, 'open-pantry');
  await click(page, 'pantry-open-photo');
  await click(page, 'photo-kind-fridge');
  for (const n of [1, 2]) {
    await chooseFile(page, { type: 'image/webp' });
    await page.waitFor(enabled);
    await submit(page);
    const post = await mock.nextPost(n);
    assert.equal(post.body.kind, 'fridge');
    assert.equal(post.body.image.mimeType, 'image/jpeg');
    await post.respond(200, success('fridge', [], 'no_food'));
    await expectText(page, 'photo-result', noFood);
    assert.equal(await visible(page, 'photo-error'), false);
    assert.equal(await visible(page, 'photo-candidate'), false);
    assert.equal(await visible(page, 'photo-register'), false);
    assert.deepEqual(await savedItems(page), []);
  }
  await noPosts(page, mock, 2);
  await chooseFile(page);
  await page.waitFor(enabled);
  await submit(page);
  const post = await mock.nextPost(3);
  assert.equal(post.body.kind, 'fridge');
  await post.respond(200, success('fridge', [candidate(1, '玉ねぎ', { name: '袋に入った玉ねぎ', confident: false })]));
  await waitVisible(page, 'photo-candidates');
  assert.equal(await raw(page, 'photo-result'), '');
  assert.match(await raw(page, 'photo-candidate'), /袋に入った玉ねぎ/);
  assert.match(await raw(page, 'photo-candidate'), /確認が必要/);
  assert.equal(await rowValue(page, 0, 'quantity'), '');
  assert.deepEqual(await call(page, 'checked', 'photo-candidate-include'), []);
  assert.deepEqual(await savedItems(page), []);
});

scenario('重複、調味料と不正な量の行の横に理由を出し、残りの候補を登録する', async (page, mock) => {
  await open(page);
  await prepare(page);
  await submit(page);
  await (await mock.nextPost(1)).respond(200, success('receipt', [
    candidate(1, '卵'), candidate(2, '계란'), candidate(3, '塩'),
    candidate(4, '牛乳', { quantity: 1, unit: 'L' }), candidate(5, '豆腐'),
  ]));
  await waitVisible(page, 'photo-candidates');
  await rowValue(page, 3, 'quantity', '0');
  await click(page, 'photo-register');
  assert.equal(await raw(page, 'photo-result'), '2品を登録しました（3品は登録できませんでした）');
  assert.deepEqual(await call(page, 'raws', 'photo-candidate-error'), [
    '「卵」はすでに登録されています。量を変えるときは、一覧の「編集」を使ってください。',
    '調味料は「設定」で管理します。',
    '量は0より大きい数で入力してください（1,000,000まで）。',
  ]);
  assert.deepEqual((await savedItems(page)).map(({ name }) => name), ['卵', '豆腐']);
});

const nearlyFull = JSON.stringify({ version: 1, nextId: 100,
  items: Array.from({ length: 99 }, (_, i) => ({ id: `p${i + 1}`, name: `食材${i + 1}`, ingredientId: null, quantity: null, unit: null })),
});

scenario('100 品目まで登録し、次の候補だけに上限を表示する', async (page, mock) => {
  await open(page);
  await prepare(page);
  await submit(page);
  await (await mock.nextPost(1)).respond(200, success('receipt', [candidate(1, '豆腐'), candidate(2, '卵')]));
  await waitVisible(page, 'photo-candidates');
  await click(page, 'photo-register');
  assert.equal(await raw(page, 'photo-result'), '1品を登録しました（1品は登録できませんでした）');
  assert.equal(await raw(page, 'photo-candidate-error'), '登録できるのは100品までです。');
  const items = await savedItems(page);
  assert.equal(items.length, 100);
  assert.equal(items.at(-1).name, '豆腐');
}, { initScript: `localStorage.setItem(${JSON.stringify(pantryKey)}, ${JSON.stringify(nearlyFull)});` });

function workerError(code, retryAfterSeconds) {
  return { error: { code, message: '<b data-photo-probe>Worker の文言</b>',
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }) } };
}

for (const [status, code, message] of [
  [403, 'origin_not_allowed', retry], [403, 'region_not_supported', unavailable],
  [404, 'not_found', unavailable], [405, 'method_not_allowed', retry],
  [503, 'ai_disabled', unavailable], [503, 'ai_not_configured', unavailable],
  [415, 'unsupported_media_type', retry], [413, 'payload_too_large', retry], [400, 'invalid_request', retry],
  [429, 'daily_limit', daily], [503, 'service_busy', retry], [503, 'service_daily_limit', daily],
  [503, 'limiter_unavailable', retry], [504, 'ai_timeout', retry], [503, 'ai_unavailable', retry],
  [422, 'ai_no_answer', retry], [500, 'internal_error', retry], [500, 'unknown_code', retry],
]) {
  scenario(`写真の読み取りに失敗したときの案内と再試行 ${code}`, async (page, mock) => {
    await open(page);
    await prepare(page);
    await submit(page);
    await (await mock.nextPost(1)).respond(status, workerError(code, code === 'service_busy' ? 60 : undefined));
    await expectError(page, message);
    assert.equal(await page.eval('document.querySelectorAll("[data-photo-probe]").length'), 0);
    assert.deepEqual(await savedItems(page), []);
    await noPosts(page, mock, 1);

    if (message === retry) {
      await page.waitFor(enabled);
      await submit(page);
      await (await mock.nextPost(2)).respond(200, success());
      await waitVisible(page, 'photo-candidates');
    } else {
      await submit(page);
      assert.equal(await page.eval(enabled), false);
      await click(page, 'photo-back');
      await open(page);
      await click(page, 'photo-kind-fridge');
      await chooseFile(page);
      await noPosts(page, mock, 1);
      await submit(page);
      await forceSubmit(page);
      assert.equal(await page.eval(enabled), false);
      await noPosts(page, mock, 1);

      await page.reload();
      await open(page);
      await prepare(page);
      await submit(page);
      await (await mock.nextPost(2)).respond(200, success());
      await waitVisible(page, 'photo-candidates');
    }
  });
}

scenario('通信失敗、壊れた JSON と応答の検査後に再試行し、手入力からも検索できる', async (page, mock) => {
  await open(page);
  await prepare(page);
  await submit(page);
  await (await mock.nextPost(1)).fail();
  await expectError(page, retry);
  await submit(page);
  await (await mock.nextPost(2)).brokenJson();
  await expectError(page, retry);
  await submit(page);
  await (await mock.nextPost(3)).respond(200, success('receipt', [candidate(1, '卵', { quantity: 1 })]));
  await expectError(page, retry);
  await submit(page);
  await (await mock.nextPost(4)).respond(200, success('fridge'));
  await expectError(page, retry);
  assert.deepEqual(await savedItems(page), []);
  await click(page, 'photo-back');
  await click(page, 'open-pantry');
  await call(page, 'setValue', 'pantry-name', '卵');
  await click(page, 'pantry-submit');
  assert.deepEqual(await call(page, 'raws', 'pantry-item-name'), ['卵']);
  await click(page, 'pantry-search');
  assert.equal(await call(page, 'value', 'ingredient-input'), '卵');
  await click(page, 'search-button');
  assert.equal(await visible(page, 'search-view'), true);
  assert.ok(await page.eval('document.querySelector("#results").textContent.length > 0'));
  await noPosts(page, mock, 4);
}, { disableRecommend: true });

for (const seconds of [7, undefined]) {
  const elapsed = (seconds ?? 60) * 1000;
  scenario(`rate_limited は ${seconds === undefined ? '既定の 60 秒' : `${seconds} 秒`}が経つまで閉じて開き直しても再送しない`, async (page, mock) => {
    await open(page);
    await prepare(page);
    await submit(page);
    await (await mock.nextPost(1)).respond(429, workerError('rate_limited', seconds));
    await expectError(page, rate);
    await page.eval(`window.photoClockOffset = ${elapsed - 1}`);
    await submit(page);
    await forceSubmit(page);
    await noPosts(page, mock, 1);
    await click(page, 'photo-back');
    await open(page);
    await click(page, 'photo-kind-fridge');
    await chooseFile(page);
    await noPosts(page, mock, 1);
    await submit(page);
    assert.equal(await page.eval(enabled), false);
    await noPosts(page, mock, 1);

    await page.eval(`window.photoClockOffset = ${elapsed}`);
    await click(page, 'photo-kind-receipt');
    await page.waitFor(enabled);
    await noPosts(page, mock, 1);
    await submit(page);
    await (await mock.nextPost(2)).respond(200, success());
    await waitVisible(page, 'photo-candidates');
  }, { initScript: 'const photoStartTime = Date.now(); window.photoClockOffset = 0; Date.now = () => photoStartTime + window.photoClockOffset;' });
}

scenario('読み取り中はクリックと Enter の二重送信を防ぎ、状態を読み上げる', async (page, mock) => {
  await open(page);
  await prepare(page);
  await call(page, 'focus', 'photo-submit');
  await page.key('Enter');
  const post = await mock.nextPost(1);
  assert.equal(await page.eval(enabled), false);
  await expectText(page, 'photo-loading', '読み取っています…');
  assert.match(await call(page, 'attr', 'photo-loading', 'aria-live'), /^(polite|assertive)$/);
  await page.key('Enter');
  await submit(page);
  await forceSubmit(page);
  await noPosts(page, mock, 1);
  await post.respond(200, success());
  await waitVisible(page, 'photo-candidates');
  assert.equal(await raw(page, 'photo-loading'), '');
});

scenario('Worker の無応答を 30 秒で中断し、再度読み取れる', async (page, mock) => {
  await open(page);
  await prepare(page);
  await submit(page);
  const post = await mock.nextPost(1);
  post.expectAbort();
  await expectText(page, 'photo-loading', '読み取っています…');
  assert.equal(await page.eval('typeof window.triggerPhotoTimeout'), 'function');
  await page.eval('window.triggerPhotoTimeout()');
  await expectError(page, retry);
  await page.waitFor(enabled);
  await noPosts(page, mock, 1);
  await submit(page);
  await (await mock.nextPost(2)).respond(200, success());
  await waitVisible(page, 'photo-candidates');
}, { initScript: `const nativeTimeout = window.setTimeout;
  window.setTimeout = (callback, ms, ...args) => {
    if (ms !== 30_000) return nativeTimeout(callback, ms, ...args);
    const id = nativeTimeout(callback, ms, ...args);
    window.triggerPhotoTimeout = () => { clearTimeout(id); callback(...args); };
    return id;
  };` });

scenario('候補のタグに見える文字と利用者の修正をテキストとして扱う', async (page, mock) => {
  const name = '<img src=x onerror=alert(1)>';
  const typed = '<i data-photo-probe>卵</i>';
  const before = await storage(page);
  await page.eval('window.photoAlerts = 0; window.alert = () => { window.photoAlerts += 1; };');
  await open(page);
  await prepare(page);
  await submit(page);
  await (await mock.nextPost(1)).respond(200, success('receipt', [candidate(1, name)]));
  await waitVisible(page, 'photo-candidates');
  assert.ok((await raw(page, 'photo-candidate')).includes(name));
  assert.equal(await rowValue(page, 0, 'name'), name);
  assert.deepEqual(await storage(page), before);
  await rowValue(page, 0, 'name', typed);
  await click(page, 'photo-register');
  await click(page, 'photo-to-search');
  assert.equal(await call(page, 'value', 'ingredient-input'), typed);
  await click(page, 'open-pantry');
  assert.equal(await raw(page, 'pantry-item-name'), typed);
  assert.deepEqual((await savedItems(page)).map(({ name }) => name), [typed]);
  assert.equal(await page.eval('document.querySelectorAll("#photo-view img, #photo-view [onerror], [data-photo-probe]").length'), 0);
  assert.equal(await page.eval('window.photoAlerts'), 0);
});

scenario('登録できた今回の候補だけを検索欄に入れ、自動検索も通信もしない', async (page, mock) => {
  await click(page, 'open-pantry');
  await call(page, 'setValue', 'pantry-name', '豆腐');
  await click(page, 'pantry-submit');
  await click(page, 'pantry-open-photo');
  await prepare(page);
  await submit(page);
  await (await mock.nextPost(1)).respond(200, success('receipt', [
    candidate(1, 'たまご'), candidate(2, '豆腐'), candidate(3, '玉ねぎ', { confident: false }),
    candidate(4, 'ほうれん草'),
  ]));
  await waitVisible(page, 'photo-candidates');
  assert.equal(await visible(page, 'photo-to-search'), false);
  await click(page, 'photo-register');
  assert.equal(await raw(page, 'photo-to-search'), 'この食材で料理を探す');
  const requestCount = page.requests.length;
  await click(page, 'photo-to-search');
  assert.equal(await visible(page, 'search-view'), true);
  assert.equal(await visible(page, 'photo-view'), false);
  assert.equal(await active(page), 'ingredient-input');
  assert.equal(await call(page, 'value', 'ingredient-input'), '卵、ほうれん草');
  await delay(450); // Existing search debounces input changes for 300 ms.
  assert.equal(await raw(page, 'results'), '');
  assert.equal(await page.eval('document.getElementById("ai-region").textContent'), '');
  assert.equal(page.requests.length, requestCount);
  assert.equal(mock.posts.length, 1);
});

async function tabTo(page, id) {
  for (let presses = 0; presses < 20 && await active(page) !== id; presses += 1) await page.key('Tab');
  assert.equal(await active(page), id, `Tab reaches ${id}`);
}

async function auditMobile(page) {
  const { clientWidth, scrollWidth, bodyScrollWidth } = await call(page, 'metrics');
  assert.equal(clientWidth, 360);
  assert.ok(Math.max(scrollWidth, bodyScrollWidth) <= clientWidth, 'no horizontal scrolling');
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('#photo-view input, #photo-view button'))
    .filter((el) => el.getClientRects().length > 0).filter((el) => {
      const target = el.matches('[type="radio"], [type="checkbox"]') ? el.labels[0] : el;
      const { width, height } = target.getBoundingClientRect();
      return width < 44 || height < 44 || parseFloat(getComputedStyle(target).fontSize) < 16;
    }).map((el) => el.dataset.testid)`), [], 'controls and labels at least 44px, fonts at least 16px');
  assert.deepEqual((await call(page, 'contrast')).filter(({ ratio }) => ratio < 4.5), []);
  assert.deepEqual((await call(page, 'typography')).small, []);
  assert.deepEqual(await call(page, 'a11y'), []);
}

scenario('360px 幅でキーボードから写真を選び、候補を直して登録できる', async (page, mock) => {
  await tabTo(page, 'open-photo');
  await page.key('Enter');
  await auditMobile(page);
  await tabTo(page, 'photo-kind-receipt');
  await page.key('Space');
  await tabTo(page, 'photo-file');
  assert.equal(await page.eval(`(() => {
    const css = getComputedStyle(document.activeElement);
    return parseFloat(css.outlineWidth) > 0 && css.outlineStyle !== 'none' && css.outlineColor !== 'rgba(0, 0, 0, 0)';
  })()`), true);
  await page.send('Page.setInterceptFileChooserDialog', { enabled: true });
  const chooser = page.waitEvent('Page.fileChooserOpened');
  await page.key('Enter');
  await chooser;
  await chooseFile(page);
  await page.waitFor(enabled);
  await tabTo(page, 'photo-submit');
  await page.key('Enter');
  await (await mock.nextPost(1)).respond(200, success('receipt', [
    candidate(1, '玉ねぎ', { name: 'o'.repeat(60), confident: false }),
  ]));
  await waitVisible(page, 'photo-candidates');
  await auditMobile(page);
  await tabTo(page, 'photo-candidate-quantity');
  await page.type('2');
  await tabTo(page, 'photo-candidate-unit');
  await page.type('個');
  await tabTo(page, 'photo-candidate-include');
  await page.key('Space');
  await tabTo(page, 'photo-register');
  await page.key('Enter');
  assert.equal(await raw(page, 'photo-result'), '1品を登録しました（0品は登録できませんでした）');
  assert.deepEqual((await savedItems(page)).map(({ name, quantity }) => [name, quantity]), [['玉ねぎ', 2]]);
  await auditMobile(page);
  await tabTo(page, 'photo-to-search');
  await page.key('Enter');
  assert.equal(await active(page), 'ingredient-input');
  assert.equal(await call(page, 'value', 'ingredient-input'), '玉ねぎ');
  await noPosts(page, mock, 1);
}, { viewport: { width: 360, height: 800, mobile: true } });
