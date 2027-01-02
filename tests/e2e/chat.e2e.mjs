import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Browser } from './cdp.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const SUBPATH = '/team-dev-workspace/';
const WORKER_URL = 'https://shokulink-api.ehj8464.workers.dev/api/chat';
const COMMUNICATION_ERROR = '通信できませんでした。インターネットの接続を確認して、もう一度お試しください。';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const files = new Set([
  'index.html', 'styles.css', 'src/catalog.js', 'src/segment.js', 'src/search.js', 'src/planner.js', 'src/storage.js', 'src/app.js',
  'i18n/i18n-core.js', 'i18n/m-static.js', 'i18n/m-app.js', 'i18n/m-ai.js', 'i18n/m-pantry.js',
  'i18n/m-plan.js', 'i18n/m-health.js', 'i18n/m-data.js', 'i18n/i18n.js', 'i18n/i18n.css',
  'chat.html', 'chat/config.js', 'chat/chat-core.js', 'chat/chat.js', 'chat/chat.css',
  'recommend/config.js', 'recommend/recommend-core.js', 'recommend/recommend.js', 'recommend/recommend.css',
  'pantry/pantry-core.js', 'pantry/pantry.js', 'pantry/pantry.css',
  'photo/photo-core.js', 'photo/photo.js', 'photo/photo.css',
  'profile/profile-core.js', 'profile/profile-ui-core.js', 'profile/profile.js', 'profile/profile.css',
  'plan/plan-core.js', 'plan/plan-ui-core.js', 'plan/plan.js', 'plan/plan.css',
  'shopping/shopping-core.js', 'shopping/shopping.js', 'shopping/shopping.css',
  'nutrition/nutrition-core.js', 'substitute/substitute-core.js',
  'detail/detail-health-core.js', 'detail/detail-health.js', 'detail/detail-health.css',
]);

function relativeFile(pathname) {
  if (pathname === SUBPATH) return 'index.html';
  return pathname.startsWith(SUBPATH) ? pathname.slice(SUBPATH.length) : '';
}

function startServer(timeoutMs) {
  const server = http.createServer((req, res) => {
    const file = relativeFile(new URL(req.url, 'http://127.0.0.1').pathname);
    if (req.method !== 'GET' || !files.has(file)) {
      res.writeHead(404).end();
      return;
    }
    let body = fs.readFileSync(path.join(root, file), 'utf8');
    if (file === 'chat/config.js' && timeoutMs !== undefined) {
      body = body.replace(/\btimeoutMs:\s*30000\b/, `timeoutMs: ${timeoutMs}`);
    }
    res.writeHead(200, { 'content-type': `${MIME[path.extname(file)]}; charset=utf-8`, 'cache-control': 'no-store' });
    res.end(body);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const call = (page, fn, ...args) => page.eval(`__e2e.${fn}(${args.map((arg) => JSON.stringify(arg)).join(',')})`);

function intercept(page, origin) {
  const workerRequests = [];
  const pausedWorkerRequests = [];
  const unexpected = [];
  const protocolErrors = [];
  const expectedProblems = new Set([`unexpected request: ${WORKER_URL}`]);
  const posts = [];
  const allowStatic = ({ url, method }) => {
    if (url === 'about:blank' || url === 'data:,') return true;
    const parsed = new URL(url);
    return method === 'GET' && parsed.origin === origin && files.has(relativeFile(parsed.pathname));
  };

  async function fulfill(requestId, responseCode, body, type = 'application/json') {
    if (responseCode >= 400) expectedProblems.add(`HTTP ${responseCode}: ${WORKER_URL}`);
    await page.send('Fetch.fulfillRequest', {
      requestId,
      responseCode,
      responseHeaders: [
        { name: 'Access-Control-Allow-Origin', value: origin },
        { name: 'Access-Control-Allow-Methods', value: 'POST, OPTIONS' },
        { name: 'Access-Control-Allow-Headers', value: 'Content-Type' },
        { name: 'Content-Type', value: `${type}; charset=utf-8` },
        { name: 'Cache-Control', value: 'no-store' },
      ],
      ...(body === undefined ? {} : { body: Buffer.from(body).toString('base64') }),
    });
  }

  async function onPaused({ requestId, networkId, request }) {
    if (request.url === WORKER_URL) {
      pausedWorkerRequests.push({ id: networkId, method: request.method });
      if (request.method === 'OPTIONS') {
        await fulfill(requestId, 204);
        return;
      }
      if (request.method === 'POST') {
        posts.push({ requestId, networkId, request });
        return;
      }
    } else if (allowStatic(request)) {
      await page.send('Fetch.continueRequest', { requestId });
      return;
    }
    unexpected.push(`${request.method} ${request.url}`);
    await page.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
  }

  const off = page.cdp.on(({ sessionId, method, params }) => {
    if (sessionId !== page.sessionId) return;
    if (method === 'Fetch.requestPaused') onPaused(params).catch((error) => protocolErrors.push(error.message));
    if (method === 'Network.requestWillBeSent') {
      const { request, requestId } = params;
      if (request.url === WORKER_URL) workerRequests.push({ id: requestId, method: request.method });
      else if (!allowStatic(request)) unexpected.push(`${request.method} ${request.url}`);
    }
  });

  return {
    off,
    posts,
    workerRequests,
    async nextPost(number) {
      const deadline = Date.now() + 4000;
      while (posts.length < number && Date.now() < deadline) await delay(20);
      assert.equal(posts.length, number, 'intercepted POST count');
      const { networkId, requestId, request } = posts[number - 1];
      const postData = request.postData ?? (await page.send('Network.getRequestPostData', { requestId: networkId })).postData;
      return {
        request,
        body: JSON.parse(postData),
        respond: (code, body) => fulfill(requestId, code, JSON.stringify(body)),
        unreadable: () => fulfill(requestId, 200, 'not JSON', 'text/plain'),
        fail: () => {
          expectedProblems.add(`request failed: net::ERR_CONNECTION_FAILED ${networkId}`);
          expectedProblems.add(`log.error(network): Failed to load resource: net::ERR_CONNECTION_FAILED ${WORKER_URL}`);
          return page.send('Fetch.failRequest', { requestId, errorReason: 'ConnectionFailed' });
        },
      };
    },
    async check() {
      const requestKeys = (requests) => requests.map(({ id, method }) => `${id} ${method}`).sort();
      // A paused preflight without a Network ID has no corresponding Network event.
      const counted = pausedWorkerRequests.filter(({ id, method }) => id || method !== 'OPTIONS');
      assert.deepEqual(requestKeys(workerRequests), requestKeys(counted), 'every observed Worker request was intercepted');
      assert.deepEqual(unexpected, [], 'only static resources and Worker POST/OPTIONS are requested');
      assert.deepEqual(protocolErrors, [], 'interception protocol errors');
      assert.deepEqual(await page.eval('window.__chatCspViolations'), [], 'CSP violations');
      assert.deepEqual(page.problems.filter((problem) => {
        if (expectedProblems.has(problem)) return false;
        const httpLog = problem.match(/^log\.error\(network\): Failed to load resource: the server responded with a status of (\d+)\b.* (\S+)$/);
        return !httpLog || httpLog[2] !== WORKER_URL || !expectedProblems.has(`HTTP ${httpLog[1]}: ${WORKER_URL}`);
      }), [], 'page problems');
    },
  };
}

const browser = await Browser.launch();
after(() => browser.close());

function scenario(name, run, { start = 'chat.html', timeoutMs, viewport } = {}) {
  test(name, { timeout: 20000 }, async (t) => {
    const server = await startServer(timeoutMs);
    const origin = `http://127.0.0.1:${server.address().port}`;
    const base = `${origin}${SUBPATH}`;
    let page;
    let mock;
    let loaded = false;
    t.after(async () => {
      try {
        if (loaded) await mock.check();
      } finally {
        try {
          await page?.close();
        } finally {
          mock?.off();
          await new Promise((resolve) => server.close(resolve));
        }
      }
    });
    page = await browser.newPage({
      origin,
      viewport,
      initScript: `window.__chatCspViolations = [];
        document.addEventListener('securitypolicyviolation', (event) => {
          window.__chatCspViolations.push(event.violatedDirective + ' ' + event.blockedURI);
        });`,
    });
    mock = intercept(page, origin);
    // Pause all requests before navigation so an unexpected destination cannot go live.
    await page.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    await page.goto(`${base}${start}`);
    loaded = true;
    await run(page, mock, base);
  });
}

const success = (reply, dailyRemaining = 19) => ({ reply, usage: { dailyLimit: 20, dailyRemaining } });
const disabled = `document.getElementById('chat-send').disabled`;

async function submit(page, mock, number, message, enter = false) {
  await call(page, 'setValue', 'chat-input', message);
  if (enter) {
    await call(page, 'focus', 'chat-input');
    await page.key('Enter');
  } else {
    await call(page, 'click', 'chat-send');
  }
  return mock.nextPost(number);
}

async function expectError(page, message, draft) {
  await page.waitFor(`!${disabled} && __e2e.vis('chat-error')`);
  assert.equal(await page.eval(`document.getElementById('chat-error').textContent`), message);
  assert.equal(await call(page, 'value', 'chat-input'), draft);
  assert.equal(await call(page, 'vis', 'chat-status'), false);
}

scenario('initial notices, examples, blank input and log, and no Worker request', async (page, mock) => {
  assert.deepEqual(await page.eval(`Array.from(document.querySelectorAll('[data-testid="chat-notice"] p'), p => p.textContent)`), [
    'AIが答えます。間違うことがあるので、参考にしてください。',
    '入力した内容はGoogleに送られ、サービスの改善に使われることがあります。名前・住所・電話番号などの個人情報は入力しないでください。',
    'このチャットは18歳以上の方向けです。1日20回までご利用いただけます。',
  ]);
  assert.deepEqual(await call(page, 'texts', 'chat-example'), [
    '卵とキムチと納豆で、何か作れますか？',
    '豚肉と玉ねぎがあります。簡単な夕食を教えてください。',
    '余ったご飯で、おやつを作りたいです。',
  ]);
  assert.equal(await call(page, 'value', 'chat-input'), '');
  assert.equal(await call(page, 'raw', 'chat-log'), '');
  assert.deepEqual(mock.workerRequests, []);
  assert.deepEqual(mock.posts, []);
});

scenario('an example fills the input without sending', async (page, mock) => {
  await call(page, 'click', 'chat-example', 1);
  assert.equal(await call(page, 'value', 'chat-input'), '豚肉と玉ねぎがあります。簡単な夕食を教えてください。');
  assert.deepEqual(mock.workerRequests, []);
  assert.deepEqual(mock.posts, []);
});

scenario('button submission has the expected payload and blocks duplicate submissions', async (page, mock) => {
  const message = '卵で何が作れますか？';
  const post = await submit(page, mock, 1, `　${message} `);
  assert.equal(post.request.method, 'POST');
  assert.equal(Object.entries(post.request.headers).find(([name]) => name.toLowerCase() === 'content-type')?.[1], 'application/json');
  assert.deepEqual(post.body, { message, history: [] });
  assert.equal(await page.eval(disabled), true);
  assert.equal(await call(page, 'text', 'chat-status'), '考え中…');
  await call(page, 'focus', 'chat-input');
  await page.key('Enter');
  // Exercise the submit handler too, since the browser blocks Enter on a disabled submit button.
  await page.eval(`document.getElementById('chat-form').dispatchEvent(new Event('submit', { cancelable: true }))`);
  await post.respond(200, success('**卵焼き**が作れます。'));
  await page.waitFor(`__e2e.count('chat-message') === 2 && !${disabled}`);
  assert.equal(mock.posts.length, 1);
  assert.deepEqual(await call(page, 'attrs', 'chat-message', 'data-role'), ['user', 'model']);
  assert.deepEqual(await call(page, 'raws', 'chat-message'), [message, '卵焼きが作れます。']);
  assert.equal(await call(page, 'value', 'chat-input'), '');
  assert.equal((await call(page, 'active')).testid, 'chat-input');
  assert.equal(await call(page, 'vis', 'chat-status'), false);
  assert.equal(await call(page, 'text', 'chat-remaining'), '今日はあと19回（1日20回まで）');
});

scenario('Enter sends and history contains the last three successful turns', async (page, mock) => {
  const history = [];
  for (let number = 1; number <= 5; number += 1) {
    const message = `質問 ${number}`;
    const reply = `答え ${number}`;
    const post = await submit(page, mock, number, message, true);
    assert.deepEqual(post.body, { message, history: history.slice(-6) });
    await post.respond(200, success(reply));
    await page.waitFor(`__e2e.count('chat-message') === ${number * 2} && !${disabled}`);
    history.push({ role: 'user', text: message }, { role: 'model', text: reply });
  }
});

scenario('Worker errors use the provided message, keep the draft, and permit retry', async (page, mock) => {
  const errors = [
    [429, 'daily_limit', '今日の利用回数の上限に達しました。時間をおいて、またお試しください。'],
    [429, 'rate_limited', '続けて送りすぎです。少し待ってから、もう一度お試しください。'],
    [503, 'service_busy', 'ただいま混み合っています。少し待ってから、もう一度お試しください。'],
    [503, 'ai_disabled', 'AIチャットは、いまお休み中です。料理の検索は今までどおりお使いいただけます。'],
    [403, 'region_not_supported', 'お住まいの地域では、このAIチャットをご利用いただけません。料理の検索は今までどおりお使いいただけます。'],
    [504, 'ai_timeout', 'AIの返事に時間がかかりすぎました。もう一度お試しください。'],
    [422, 'ai_no_answer', 'うまく答えられませんでした。言い方を変えて、もう一度お試しください。'],
  ];
  const draft = '豆腐の料理を教えてください。';
  await call(page, 'setValue', 'chat-input', draft);
  for (const [index, [status, code, message]] of errors.entries()) {
    await call(page, 'click', 'chat-send');
    const post = await mock.nextPost(index + 1);
    assert.deepEqual(post.body, { message: draft, history: [] });
    await post.respond(status, { error: { code, message } });
    await expectError(page, message, draft);
    assert.equal(await call(page, 'raw', 'chat-log'), '');
  }
  await call(page, 'click', 'chat-send');
  const retry = await mock.nextPost(errors.length + 1);
  assert.deepEqual(retry.body, { message: draft, history: [] });
  await retry.respond(200, success('湯豆腐が作れます。'));
  await page.waitFor(`__e2e.count('chat-message') === 2 && !${disabled}`);
  assert.equal(await call(page, 'vis', 'chat-error'), false);
});

scenario('connection failure and unreadable JSON show the fixed message', async (page, mock) => {
  const draft = '納豆は使えますか？';
  const failed = await submit(page, mock, 1, draft);
  await failed.fail();
  await expectError(page, COMMUNICATION_ERROR, draft);
  const unreadable = await submit(page, mock, 2, draft);
  await unreadable.unreadable();
  await expectError(page, COMMUNICATION_ERROR, draft);
});

scenario('a pending request is aborted after the configured timeout', async (page, mock) => {
  const draft = '夕食の献立を教えてください。';
  await submit(page, mock, 1, draft);
  await expectError(page, COMMUNICATION_ERROR, draft);
}, { timeoutMs: 750 });

scenario('blank and overlong questions are rejected without a request', async (page, mock) => {
  assert.equal(await call(page, 'attr', 'chat-input', 'maxlength'), '200');
  for (const [draft, message] of [[' 　', '質問を入力してください。'], ['卵'.repeat(201), '質問は200文字までです。']]) {
    await call(page, 'setValue', 'chat-input', draft);
    await call(page, 'click', 'chat-send');
    await expectError(page, message, draft);
  }
  assert.deepEqual(mock.workerRequests, []);
  assert.deepEqual(mock.posts, []);
});

scenario('reply markup stays literal text', async (page, mock) => {
  const post = await submit(page, mock, 1, '何を作れますか？');
  const reply = '<img src=x onerror=alert(1)>\n<script>料理</script>';
  await post.respond(200, success(`**${reply}**`));
  await page.waitFor(`__e2e.count('chat-message') === 2`);
  assert.equal(await call(page, 'raw', 'chat-message', 1), reply);
  assert.equal(await page.eval(`document.querySelectorAll('#chat-log img, #chat-log script').length`), 0);
});

scenario('new conversation clears the display and discards history', async (page, mock) => {
  const first = await submit(page, mock, 1, '卵はあります。');
  await first.respond(200, success('卵焼きが作れます。'));
  await page.waitFor(`__e2e.count('chat-message') === 2`);
  await call(page, 'setValue', 'chat-input', '書きかけ');
  await call(page, 'click', 'chat-reset');
  assert.equal(await call(page, 'raw', 'chat-log'), '');
  assert.equal(await call(page, 'value', 'chat-input'), '');
  assert.equal(await call(page, 'vis', 'chat-remaining'), false);
  assert.equal(await call(page, 'vis', 'chat-error'), false);
  const second = await submit(page, mock, 2, 'ご飯はあります。');
  assert.deepEqual(second.body, { message: 'ご飯はあります。', history: [] });
  await second.respond(200, success('雑炊が作れます。'));
  await page.waitFor(`__e2e.count('chat-message') === 2`);
});

scenario('360px layout has readable type, contrast, labels, live roles and keyboard focus', async (page, mock) => {
  await page.key('Tab');
  assert.equal((await call(page, 'active')).testid, 'ui-lang');
  assert.equal(await page.eval(`(() => {
    const css = getComputedStyle(document.activeElement);
    return parseFloat(css.outlineWidth) > 0 && css.outlineStyle !== 'none' && css.outlineColor !== 'rgba(0, 0, 0, 0)';
  })()`), true);
  assert.equal(await page.eval(`(() => {
    const select = document.activeElement;
    return parseFloat(getComputedStyle(select).fontSize) >= 16 && select.getBoundingClientRect().height >= 44;
  })()`), true);
  await page.key('Tab');
  assert.equal((await call(page, 'active')).testid, 'back-to-search');
  assert.equal(await page.eval(`(() => {
    const css = getComputedStyle(document.activeElement);
    return parseFloat(css.outlineWidth) > 0 && css.outlineStyle !== 'none' && css.outlineColor !== 'rgba(0, 0, 0, 0)';
  })()`), true);
  assert.equal(await page.eval(`(() => {
    const css = getComputedStyle(document.querySelector('[data-testid="back-to-search"]'));
    return parseFloat(css.fontSize) >= 16 && css.color === getComputedStyle(document.querySelector('h1')).color;
  })()`), true);
  const post = await submit(page, mock, 1, 'ご飯'.repeat(100));
  await post.respond(200, success(`ご飯\n${'abc'.repeat(300)}`));
  await page.waitFor(`__e2e.count('chat-message') === 2`);
  assert.deepEqual(await call(page, 'a11y'), []);
  assert.equal(await call(page, 'attr', 'chat-log', 'role'), 'log');
  assert.equal(await call(page, 'attr', 'chat-log', 'aria-live'), 'polite');
  assert.equal(await page.eval(`document.querySelector('[data-testid="chat-error"]').getAttribute('role')`), 'alert');
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('[data-role="model"]')).whiteSpace`), 'pre-wrap');
  const typography = await call(page, 'typography');
  assert.ok(typography.bodyFont >= 16);
  assert.deepEqual(typography.small, []);
  assert.deepEqual((await call(page, 'contrast')).filter(({ ratio }) => ratio < 4.5), []);
  const metrics = await call(page, 'metrics');
  assert.equal(metrics.clientWidth, 360);
  assert.ok(Math.max(metrics.scrollWidth, metrics.bodyScrollWidth) <= metrics.clientWidth, JSON.stringify(metrics));
}, { viewport: { width: 360, height: 800, mobile: true } });

scenario('search and chat links work under the deployment subpath', async (page, mock, base) => {
  for (const [id, target] of [['open-chat', 'chat.html'], ['back-to-search', 'index.html']]) {
    const loaded = page.waitEvent('Page.loadEventFired');
    await call(page, 'click', id);
    await loaded;
    assert.equal(await page.eval('location.href'), `${base}${target}`);
  }
  assert.deepEqual(mock.workerRequests, []);
}, { start: 'index.html' });
