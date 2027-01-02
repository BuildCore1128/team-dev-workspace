import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { SYSTEM_INSTRUCTION } from '../worker/src/prompt.mjs';
import { RECOMMEND_SYSTEM_INSTRUCTION } from '../worker/src/recommend/prompt.mjs';
import { RECOMMEND_SCHEMA } from '../worker/src/recommend/schema.mjs';
import { buildVisionPrompt, VISION_SYSTEM_INSTRUCTION } from '../worker/src/vision/prompt.mjs';
import { VISION_SCHEMA } from '../worker/src/vision/schema.mjs';
import { spawnWrangler, WORKER_CONFIG } from './worker-tool.mjs';

const host = '127.0.0.1';
const origin = 'https://example.org';
const key = ['AI', 'za', 'x'.repeat(35)].join('');
const modelPath = '/v1beta/models/gemini-3.5-flash-lite:generateContent';
const visionModel = 'gemini-vision-e2e';
const visionPath = `/v1beta/models/${visionModel}:generateContent`;
const calls = [];
const stop = new AbortController();
const startedAt = performance.now();
const deadlineMs = Number(process.env.WORKER_E2E_DEADLINE_MS ?? 540_000);
let activeWorker;
let passed = 0;
let failed = 0;
let redirectRequests = 0;

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, () => resolve(server.address().port));
  });
}

function close(server) {
  return new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  });
}

const redirectTarget = createServer((_request, response) => {
  redirectRequests++;
  response.writeHead(404).end();
});

const recommendUnderstood = { ingredients: [], avoid: [], servings: 0, maxMinutes: 0, goals: [] };
const omelet = {
  name: 'Omelet', summary: '', minutes: 10, difficulty: 'easy', servings: 1,
  ingredients: [
    { name: 'egg', amount: '1', kind: 'main', ref: 'u1' },
    { name: 'sea salt', amount: 'a pinch', kind: 'seasoning', ref: 's1' },
    { name: 'pepper', amount: '', kind: 'optional', ref: '' },
  ],
  steps: ['Cook.'], healthNotes: [],
};

function recommendAnswer(message) {
  const data = {
    status: 'ok', language: 'en', understood: {
      ...recommendUnderstood,
      ingredients: [{ id: 'u1', name: 'egg', quote: 'egg' }],
    }, recipes: [omelet],
  };
  if (message === 'off topic') {
    return JSON.stringify({ ...data, status: 'off_topic', understood: recommendUnderstood, recipes: [] });
  }
  if (message === 'not JSON') return 'invalid';
  if (message === 'missing required field') return JSON.stringify({ ...data, understood: undefined });
  if (message === 'reflect key') return JSON.stringify({ ...data, recipes: [{ ...omelet, summary: key }] });
  if (message === 'egg with no peanuts' || message === 'egg, avoid peanuts in every dish') {
    data.understood.avoid = [{ name: 'peanuts', quote: 'peanuts' }];
    const excluded = {
      ...omelet, name: 'Nut omelet',
      ingredients: [...omelet.ingredients, { name: 'peanut', amount: '1', kind: 'main', ref: '' }],
    };
    data.recipes = message === 'egg with no peanuts' ? [excluded, omelet] : [excluded];
  }
  return JSON.stringify(data);
}

const visionImage = { mimeType: 'image/jpeg', data: btoa('\xff\xd8\xffvision-sample') };
const malformedVisionImage = { ...visionImage, data: btoa('\xff\xd8\xffmalformed-answer') };
const visionCandidate = {
  id: 'upstream', name: '卵 10個入', ingredientName: '卵', quantity: 10, unit: '個', confident: true, note: '',
};

function visionAnswer(parts) {
  if (parts[0].inlineData.data === malformedVisionImage.data) return '{"status":"ok"}';
  if (parts[1].text === buildVisionPrompt('fridge')) {
    return JSON.stringify({ status: 'no_food', candidates: [visionCandidate], ignored: 0 });
  }
  return JSON.stringify({
    status: 'ok', ignored: 1,
    candidates: [{ ...visionCandidate, note: '￥１２０' }, { ...visionCandidate, name: '合計120円' }],
  });
}

const gemini = createServer(async (request, response) => {
  const vision = request.url === visionPath;
  if (request.method !== 'POST' || (!vision && request.url !== modelPath)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    calls.push({ apiKey: request.headers['x-goog-api-key'], headers: request.headers, path: request.url, body });
    if (vision) {
      const text = visionAnswer(body.contents.at(-1).parts);
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }],
        usageMetadata: { promptTokenCount: 25, candidatesTokenCount: 15 },
      }));
      return;
    }
    const structured = Object.hasOwn(body.generationConfig, 'responseJsonSchema');
    const text = body.contents.at(-1).parts[0].text;
    const message = structured ? JSON.parse(text).request : text;
    const answer = () => response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      candidates: structured
        ? [{ finishReason: 'STOP', content: { parts: [{ text: recommendAnswer(message) }] } }]
        : message === 'empty' ? [] : [{ content: { parts: [{ text: '卵焼き' }, { text: 'が作れます。' }] } }],
      ...(structured && { usageMetadata: { promptTokenCount: 25, candidatesTokenCount: 15, thoughtsTokenCount: 2 } }),
    }));
    if (message === 'unavailable') response.writeHead(500).end();
    else if (message === 'redirect') {
      response.writeHead(302, { Location: `http://${host}:${redirectTarget.address().port}/` }).end();
    } else if (message === 'slow') {
      const timer = setTimeout(answer, 2000);
      response.once('close', () => clearTimeout(timer));
    } else answer();
  } catch {
    response.writeHead(500).end();
  }
});

function ready(child, port) {
  return new Promise((resolve, reject) => {
    const signal = stop.signal;
    const timeout = setTimeout(() => finish(new Error('90 秒以内に workerd が準備できませんでした。')), 90_000);
    const onError = error => finish(new Error(`子プロセスの起動に失敗しました (${error.code ?? 'spawn'})。`));
    const onClose = code => finish(new Error(`準備前に Wrangler が終了しました (終了コード ${code})。`));
    const onAbort = () => finish(new Error('検査を中断しました。'));
    const onData = stream => {
      let tail = '';
      stream.setEncoding('utf8');
      stream.on('data', chunk => {
        const text = tail + chunk;
        if (text.includes(`Ready on http://${host}:${port}`)) finish();
        tail = text.slice(-512);
      });
    };

    function finish(error) {
      clearTimeout(timeout);
      child.off('error', onError);
      child.off('close', onClose);
      signal.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve();
    }

    child.once('error', onError);
    child.once('close', onClose);
    signal.addEventListener('abort', onAbort, { once: true });
    onData(child.stdout);
    onData(child.stderr);
    if (signal.aborted) onAbort();
  });
}

function stopWorker(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const result = spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
      stdio: 'ignore', windowsHide: true, timeout: 5000,
    });
    if (result.status !== 0) child.kill();
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
}

async function withWorker(temp, geminiPort, name, vars, verify, withKey = true, country = 'JP') {
  stop.signal.throwIfAborted();
  const directory = join(temp, name);
  const envFile = join(directory, '.env');
  const cfPath = join(directory, 'cf.json');
  const logs = join(directory, 'logs');
  await mkdir(logs, { recursive: true });
  await writeFile(envFile, withKey ? `GEMINI_API_KEY=${key}\n` : '', { mode: 0o600 });
  // Miniflare は更新日時が 30 日より古いファイルを使わず、国情報を取得し直す。
  await writeFile(cfPath, JSON.stringify({ country }), { mode: 0o600 });
  const { mtimeMs } = await stat(cfPath);
  assert.ok(Math.abs(Date.now() - mtimeMs) <= 5000, 'cf.json の更新日時が現在時刻から 5 秒以内ではありません。');
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: join(directory, 'config'),
    WRANGLER_LOG_PATH: logs,
    CI: '1',
    NO_COLOR: '1',
    WRANGLER_HIDE_BANNER: 'true',
    WRANGLER_SEND_METRICS: 'false',
  };
  for (const name of Object.keys(env)) {
    if ([
      'GEMINI_API_KEY', 'NPM_CONFIG_OFFLINE',
      'CLOUDFLARE_CF_FETCH_PATH', 'CLOUDFLARE_CF_FETCH_ENABLED',
    ].includes(name.toUpperCase())) delete env[name];
  }
  env.npm_config_offline = 'true';
  env.CLOUDFLARE_CF_FETCH_PATH = cfPath;
  // 地域を指定する既存の試験は cf.json を使う。画像の試験は国の取得を無効にしても動く。
  env.CLOUDFLARE_CF_FETCH_ENABLED = name === 'vision' ? process.env.CLOUDFLARE_CF_FETCH_ENABLED ?? 'true' : 'true';
  const listener = createServer();
  const port = await listen(listener);
  await close(listener);
  const settings = {
    ALLOWED_ORIGINS: origin,
    GEMINI_API_BASE: `http://${host}:${geminiPort}`,
    GEMINI_TIMEOUT_MS: 1000,
    PER_IP_MINUTE_LIMIT: 100,
    PER_IP_DAILY_LIMIT: 100,
    GLOBAL_MINUTE_LIMIT: 100,
    GLOBAL_DAILY_LIMIT: 100,
    ...vars,
  };
  stop.signal.throwIfAborted();
  const child = spawnWrangler([
    'dev', '--config', WORKER_CONFIG, '--port', String(port), '--ip', host,
    '--persist-to', join(directory, 'storage'), '--env-file', envFile,
    ...Object.entries(settings).flatMap(([name, value]) => ['--var', `${name}:${value}`]),
  ], { env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
  activeWorker = child;
  const closed = new Promise(resolve => child.once('close', () => {
    if (activeWorker === child) activeWorker = undefined;
    resolve(true);
  }));
  try {
    await ready(child, port);
    const request = (path, options) => fetch(`http://${host}:${port}${path}`, {
      ...options, signal: AbortSignal.any([stop.signal, AbortSignal.timeout(10_000)]), redirect: 'error',
    });
    const post = (message, details = {}) => request('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(details.headers ?? { Origin: origin }) },
      body: JSON.stringify({ message, history: details.history }),
    });
    await verify(request, post);
  } finally {
    stopWorker(child);
    let closeTimer;
    try {
      const didClose = await Promise.race([closed, new Promise(resolve => {
        closeTimer = setTimeout(resolve, 30_000, false);
      })]);
      if (!didClose) {
        failed++;
        console.error('Wrangler の終了を待ち切れませんでした。');
        child.stdout.destroy();
        child.stderr.destroy();
        child.unref();
      }
    } finally {
      clearTimeout(closeTimer);
    }
  }
}

async function check(name, verify) {
  stop.signal.throwIfAborted();
  console.log(`[worker:e2e] ${name} 経過 ${Math.floor((performance.now() - startedAt) / 1000)}s`);
  try {
    await verify();
    passed++;
    console.log(`ok ${name}`);
  } catch (error) {
    failed++;
    const message = typeof error?.message === 'string' ? error.message : '詳細不明';
    const detail = message.replaceAll(key, '***').replace(/[\r\n]+/g, ' ').slice(0, 300);
    console.log(`FAIL ${name}: ${detail}`);
  }
}

async function noKey(response) {
  const body = await response.text();
  assert.equal(body.includes(key), false);
  assert.equal([...response.headers].flat().some(value => value.includes(key)), false);
  try {
    return JSON.parse(body);
  } catch {
    assert.fail('Worker の応答が JSON ではありません。');
  }
}

async function expectError(response, status, code, retry = false) {
  assert.equal(response.status, status);
  const { error } = await noKey(response);
  assert.ok(error?.code === code, `応答のエラーコードが ${code} ではありません。`);
  if (retry) {
    assert.ok(Number.isInteger(error.retryAfterSeconds) && error.retryAfterSeconds > 0);
    assert.equal(response.headers.get('Retry-After'), String(error.retryAfterSeconds));
  } else {
    assert.equal(response.headers.get('Retry-After'), null);
    assert.equal(Object.hasOwn(error, 'retryAfterSeconds'), false);
  }
}

async function expectSuccess(response, remaining, dailyLimit = 8) {
  assert.equal(response.status, 200);
  const expected = {
    reply: '卵焼きが作れます。', usage: { dailyLimit, dailyRemaining: remaining },
  };
  assert.ok(isDeepStrictEqual(await noKey(response), expected), `成功応答の内容が期待値（残り ${remaining}/${dailyLimit} 回）と一致しません。`);
}

function postRecommendation(request, text, headers = { Origin: origin }) {
  return request('/api/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ request: text, seasonings: ['salt'], genres: ['western'] }),
  });
}

async function checkRecommendation(worker) {
  await worker('recommend', {}, async request => {
    const post = (text, headers) => postRecommendation(request, text, headers);
    await check('recommend の要求と成功応答', async () => {
      const before = calls.length;
      const response = await post('egg');
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
      const json = await noKey(response);
      assert.doesNotMatch(JSON.stringify(json), /"(?:ref|quote|id)"\s*:/);
      assert.deepEqual(json, {
        status: 'ok', language: 'en', understood: { ...recommendUnderstood, ingredients: ['egg'] },
        recipes: [{
          ...omelet, ingredients: [
            { name: 'egg', amount: '1', kind: 'main', have: true },
            { name: 'sea salt', amount: 'a pinch', kind: 'seasoning', have: true },
            { name: 'pepper', amount: '', kind: 'optional', have: false },
          ], missing: [],
        }], notices: [],
        usage: { dailyLimit: 100, dailyRemaining: 99 },
        meta: { provider: 'gemini', model: 'gemini-3.5-flash-lite', inputTokens: 25, outputTokens: 17 },
      });
      const [call] = calls.slice(before);
      assert.equal(calls.length - before, 1);
      assert.equal(call.path, modelPath);
      assert.ok(call.apiKey === key);
      assert.ok(Object.entries(call.headers).every(([name, value]) => name === 'x-goog-api-key' || !String(value).includes(key)));
      assert.equal(JSON.stringify(call.body).includes(key), false);
      assert.deepEqual(call.body, {
        systemInstruction: { parts: [{ text: RECOMMEND_SYSTEM_INSTRUCTION }] },
        contents: [{ role: 'user', parts: [{ text: JSON.stringify({
          request: 'egg', seasonings: [{ id: 's1', names: ['塩', 'salt', '소금', '盐'] }], genres: ['western'],
        }) }] }],
        generationConfig: {
          responseMimeType: 'application/json', responseJsonSchema: RECOMMEND_SCHEMA,
          maxOutputTokens: 3072, temperature: 0.4,
        },
      });
    });
    await check('recommend は根拠のない ref を足りない材料にする', async () => {
      const response = await post('tofu');
      assert.equal(response.status, 200);
      const { understood, recipes: [recipe] } = await noKey(response);
      assert.deepEqual(understood.ingredients, []);
      assert.equal(recipe.ingredients[0].have, false);
      assert.deepEqual(recipe.missing, ['egg']);
    });
    await check('recommend は除外条件に合わない料理を外す', async () => {
      const response = await post('egg with no peanuts');
      assert.equal(response.status, 200);
      const { recipes, notices } = await noKey(response);
      assert.deepEqual(recipes.map(({ name }) => name), ['Omelet']);
      assert.deepEqual(notices, ['recipes_removed']);
    });
    for (const [message, status, code] of [
      ['egg, avoid peanuts in every dish', 422, 'ai_no_answer'],
      ['not JSON', 422, 'ai_no_answer'],
      ['missing required field', 422, 'ai_no_answer'],
      ['slow', 504, 'ai_timeout'],
      ['redirect', 503, 'ai_unavailable'],
      ['reflect key', 422, 'ai_no_answer'],
    ]) {
      await check(`recommend ${message} → ${status}`, async () => {
        const before = calls.length;
        await expectError(await post(message), status, code);
        assert.equal(calls.length - before, 1);
        assert.equal(redirectRequests, 0);
      });
    }
    await check('recommend off_topic は 200 と空の料理一覧を返す', async () => {
      const response = await post('off topic');
      assert.equal(response.status, 200);
      const json = await noKey(response);
      assert.equal(json.status, 'off_topic');
      assert.deepEqual(json.recipes, []);
      assert.deepEqual(json.understood, recommendUnderstood);
    });
    await check('recommend の Origin と OPTIONS', async () => {
      const before = calls.length;
      const denied = { Origin: 'https://other.example.org' };
      await expectError(await post('egg', denied), 403, 'origin_not_allowed');
      const preflight = await request('/api/recommend', { method: 'OPTIONS', headers: { Origin: origin } });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
      assert.equal(preflight.headers.get('Access-Control-Allow-Methods'), 'GET, POST, OPTIONS');
      assert.equal(preflight.headers.get('Access-Control-Allow-Headers'), 'Content-Type');
      assert.equal(preflight.headers.get('Access-Control-Max-Age'), '600');
      await expectError(await request('/api/recommend', { method: 'OPTIONS', headers: denied }), 403, 'origin_not_allowed');
      assert.equal(calls.length, before);
    });
  });
  await worker('recommend-shared-limit', { PER_IP_DAILY_LIMIT: 2 }, (request, post) =>
    check('chat と recommend は利用回数を共有する', async () => {
      const before = calls.length;
      await expectSuccess(await post('egg'), 1, 2);
      const response = await postRecommendation(request, 'egg');
      assert.equal(response.status, 200);
      assert.deepEqual((await noKey(response)).usage, { dailyLimit: 2, dailyRemaining: 0 });
      await expectError(await postRecommendation(request, 'egg'), 429, 'daily_limit', true);
      assert.equal(calls.length - before, 2);
    }));
  await worker('recommend-region-GB', {}, request => check('recommend の地域制限 GB', async () => {
    const before = calls.length;
    await expectError(await postRecommendation(request, 'egg'), 403, 'region_not_supported');
    assert.equal(calls.length, before);
  }), true, 'GB');
}

async function checkVision(worker) {
  await worker('vision', { GEMINI_VISION_MODEL: visionModel, PER_IP_DAILY_LIMIT: 4 }, async (request, postChat) => {
    const postVision = (kind = 'receipt', image = visionImage) => request('/api/vision', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, image }),
    });
    await check('vision は画像を 1 回送り、金額を除いて候補を返す', async () => {
      const before = calls.length;
      const response = await postVision();
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('Cache-Control'), 'no-store');
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
      assert.deepEqual(await noKey(response), {
        status: 'ok', kind: 'receipt', candidates: [{ ...visionCandidate, id: 'c1' }],
        ignored: 1, notices: ['candidates_removed'],
        usage: { dailyLimit: 4, dailyRemaining: 3 },
        meta: { provider: 'gemini', model: visionModel, inputTokens: 25, outputTokens: 15 },
      });
      assert.equal(calls.length - before, 1);
      const { apiKey, path, body } = calls[before];
      assert.equal(path, visionPath);
      assert.ok(apiKey === key);
      assert.deepEqual(body.systemInstruction, { parts: [{ text: VISION_SYSTEM_INSTRUCTION }] });
      assert.ok(isDeepStrictEqual(body.contents, [{ role: 'user', parts: [
        { inlineData: visionImage }, { text: buildVisionPrompt('receipt') },
      ] }]));
      assert.deepEqual(body.generationConfig.responseJsonSchema, VISION_SCHEMA);
    });
    await check('vision は宣言と異なる署名を Gemini に送らない', async () => {
      const before = calls.length;
      const response = await postVision('receipt', { ...visionImage, mimeType: 'image/png' });
      assert.equal(response.status, 400);
      assert.deepEqual((await noKey(response)).error, {
        code: 'invalid_request', message: '写真を読み取れませんでした。別の写真でお試しください。',
      });
      assert.equal(calls.length, before);
    });
    await check('vision は形の不正な Gemini 応答を拒否する', async () => {
      const before = calls.length;
      await expectError(await postVision('receipt', malformedVisionImage), 422, 'ai_no_answer');
      assert.equal(calls.length - before, 1);
    });
    await check('vision の no_food は 200 と空の候補一覧を返す', async () => {
      const response = await postVision('fridge');
      assert.equal(response.status, 200);
      const { status, candidates, kind, usage } = await noKey(response);
      assert.equal(status, 'no_food');
      assert.equal(kind, 'fridge');
      assert.deepEqual(candidates, []);
      assert.deepEqual(usage, { dailyLimit: 4, dailyRemaining: 1 });
    });
    await check('chat と vision は利用回数を共有する', async () => {
      const before = calls.length;
      await expectSuccess(await postChat('egg'), 0, 4);
      await expectError(await postVision(), 429, 'daily_limit', true);
      assert.equal(calls.length - before, 1);
    });
  });
}

async function run(temp, port) {
  const worker = (name, vars, verify, withKey, country) => withWorker(temp, port, name, vars, verify, withKey, country);
  await worker('api', { PER_IP_DAILY_LIMIT: 8 }, async (request, post) => {
    await check('GET /api/health', async () => {
      const response = await request('/api/health');
      assert.equal(response.status, 200);
      assert.ok(isDeepStrictEqual(await noKey(response), { ok: true, aiEnabled: true }), 'ヘルスチェックの応答が期待値と一致しません。');
    });
    await check('OPTIONS /api/chat', async () => {
      const response = await request('/api/chat', { method: 'OPTIONS', headers: { Origin: origin } });
      assert.equal(response.status, 204);
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
      assert.equal(response.headers.get('Access-Control-Allow-Methods'), 'GET, POST, OPTIONS');
      assert.equal(response.headers.get('Access-Control-Allow-Headers'), 'Content-Type');
      assert.equal(response.headers.get('Access-Control-Max-Age'), '600');
    });
    await check('Origin', async () => {
      const response = await post('eggs', { headers: { Origin: 'https://other.example.org' } });
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
      await expectError(response, 403, 'origin_not_allowed');
      assert.equal(calls.length, 0);
    });
    await check('Gemini の要求と成功応答', async () => {
      const history = [{ role: 'user', text: 'rice' }, { role: 'model', text: 'soup' }];
      const response = await post('eggs', { history });
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
      await expectSuccess(response, 7);
      assert.equal(calls.length, 1);
      assert.ok(calls[0].apiKey === key);
      assert.equal(calls[0].path, modelPath);
      const expected = {
        systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
        contents: [...history, { role: 'user', text: 'eggs' }].map(({ role, text }) => ({ role, parts: [{ text }] })),
        generationConfig: { maxOutputTokens: 600, temperature: 0.6 },
      };
      assert.ok(isDeepStrictEqual(calls[0].body, expected), 'Gemini への要求本文が期待値と一致しません。');
    });
    for (const [message, status, code, remaining] of [
      ['unavailable', 503, 'ai_unavailable', 6],
      ['empty', 422, 'ai_no_answer', 4],
      ['slow', 504, 'ai_timeout', 3],
    ]) {
      await check(`${code} と残り利用回数`, async () => {
        const before = calls.length;
        await expectError(await post(message), status, code);
        await expectSuccess(await post('eggs'), remaining);
        assert.equal(calls.length - before, 2);
      });
    }
    await check('Gemini の 302 を追跡せず利用回数を戻す', async () => {
      const before = calls.length;
      const response = await post('redirect');
      assert.equal(redirectRequests, 0, 'リダイレクト先に要求が届きました。');
      assert.equal(calls.length - before, 1);
      await expectError(response, 503, 'ai_unavailable');
      await expectSuccess(await post('eggs'), 2);
    });
  });

  for (const [limit, status, code] of [
    ['PER_IP_MINUTE_LIMIT', 429, 'rate_limited'],
    ['PER_IP_DAILY_LIMIT', 429, 'daily_limit'],
    ['GLOBAL_MINUTE_LIMIT', 503, 'service_busy'],
    ['GLOBAL_DAILY_LIMIT', 503, 'service_daily_limit'],
  ]) {
    await worker(code, { [limit]: 1 }, (_request, post) => check(limit, async () => {
      if (limit.includes('MINUTE')) {
        const remainingMs = 60_000 - Date.now() % 60_000;
        if (remainingMs < 3000) await delay(remainingMs + 50, undefined, { signal: stop.signal });
      }
      const before = calls.length;
      assert.equal((await post('eggs')).status, 200);
      await expectError(await post('eggs'), status, code, true);
      assert.equal(calls.length - before, 1);
    }));
  }
  await worker('concurrent', { PER_IP_DAILY_LIMIT: 5 }, (_request, post) => check('20 件の同時実行', async () => {
    const before = calls.length;
    const responses = await Promise.all(Array.from({ length: 20 }, () => post('eggs')));
    assert.equal(responses.filter(response => response.status === 200).length, 5);
    assert.equal(responses.filter(response => response.status === 429).length, 15);
    for (const response of responses) {
      if (response.status === 429) await expectError(response, 429, 'daily_limit', true);
      else await noKey(response);
    }
    assert.equal(calls.length - before, 5);
  }));
  for (const [code, vars, status, withKey, country, label = code] of [
    ['region_not_supported', {}, 403, true, 'GB', 'region_not_supported（既定の遮断リストの国 GB）'],
    ['region_not_supported', { BLOCKED_COUNTRIES: 'JP' }, 403, true, 'JP', 'region_not_supported（遮断リスト JP）'],
    ['ai_disabled', { AI_ENABLED: 'false' }, 503, true],
    ['ai_not_configured', {}, 503, false],
  ]) {
    const name = country ? `${code}-${country}` : code;
    await worker(name, vars, (_request, post) => check(label, async () => {
      const before = calls.length;
      await expectError(await post('eggs'), status, code);
      assert.equal(calls.length, before);
    }), withKey, country);
  }
  await worker('region-allowed-US', {}, (_request, post) => check('遮断リストにない国 US は通す', async () => {
    const before = calls.length;
    await expectSuccess(await post('eggs'), 99, 100);
    assert.equal(calls.length - before, 1);
  }), true, 'US');
  await checkRecommendation(worker);
  await checkVision(worker);
}

const interrupt = () => stop.abort();
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);
let deadlineShutdown;
const deadline = setTimeout(() => {
  stop.abort();
  deadlineShutdown = delay(15_000).then(() => {
    try {
      stopWorker(activeWorker);
    } finally {
      failed++;
      try {
        writeSync(2, '全体の期限（9 分）を過ぎました。\n');
      } finally {
        process.exit(1);
      }
    }
  });
}, deadlineMs > 0 && deadlineMs <= 2 ** 31 - 1 ? deadlineMs : 540_000);
let temp;
try {
  const tempRoot = await realpath(tmpdir());
  temp = await mkdtemp(join(tempRoot, 'recipe-worker-'));
  try {
    await listen(redirectTarget);
    await run(temp, await listen(gemini));
  } finally {
    await Promise.all([close(gemini), close(redirectTarget)]);
    if (dirname(temp) === tempRoot) await rm(temp, { recursive: true, force: true, maxRetries: 5 });
  }
} catch (error) {
  failed++;
  const detail = typeof error.message === 'string' && /^(準備前に|90 秒|子プロセスの起動に|cf\.json の更新日時が)/.test(error.message)
    ? ` ${error.message}` : /^[A-Z_]+$/.test(error.code ?? '') ? ` (${error.code})` : '';
  console.log(`FAIL workerd の検査を完了できませんでした。${detail}`);
} finally {
  clearTimeout(deadline);
  await deadlineShutdown;
  process.off('SIGINT', interrupt);
  process.off('SIGTERM', interrupt);
}
console.log(`tests ${passed + failed} / pass ${passed} / fail ${failed}`);
process.exitCode = failed ? 1 : 0;
