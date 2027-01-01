import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { readConfig } from '../../worker/src/config.mjs';
import { releaseUsage, reserveUsage } from '../../worker/src/counters.mjs';
import { handle } from '../../worker/src/handler.mjs';
import { RECOMMEND_SYSTEM_INSTRUCTION } from '../../worker/src/recommend/prompt.mjs';
import { validateRecommendBody } from '../../worker/src/recommend/request.mjs';
import { RECOMMEND_SCHEMA } from '../../worker/src/recommend/schema.mjs';
import { SEASONINGS } from '../../worker/src/recommend/seasonings.mjs';

const origin = 'http://127.0.0.1:8080';
const key = ['AI', 'za', 'y'.repeat(35)].join('');
const privateInput = '架空の利用者が送った検証文です。';
const offTopic = {
  status: 'off_topic', language: 'ja',
  understood: { ingredients: [], avoid: [], servings: 0, maxMinutes: 0, goals: [] }, recipes: [],
};
const noRecipes = { ...offTopic, status: 'ok' };
const usageMetadata = { promptTokenCount: 40, candidatesTokenCount: 22, thoughtsTokenCount: 7 };
const cases = JSON.parse(await readFile(new URL('../fixtures/recommend-real-outputs.json', import.meta.url), 'utf8')).cases;

class KV extends Map {
  put(key, value) { this.set(key, value); }
  list() { return []; }
}

function gemini(raw = JSON.stringify(offTopic), candidate = {}, envelope = {}) {
  return Response.json({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: raw }] }, ...candidate }],
    ...envelope,
  });
}

function fixture(options = {}) {
  const kv = new KV();
  let now = Date.parse('2026-07-01T07:00:05Z');
  const calls = { lookup: 0, reserve: 0, fetch: 0, release: 0, country: 0, read: 0 };
  const requests = [];
  const env = { GEMINI_API_KEY: key, GEMINI_TIMEOUT_MS: 1000, ...options.env };
  const limiter = {
    reserve(clientKey, limits) {
      calls.reserve++;
      return reserveUsage(kv, { clientKey, nowMs: now, limits });
    },
    release(keys) {
      calls.release++;
      releaseUsage(kv, keys);
    },
  };
  const deps = {
    now: () => now,
    getLimiter() {
      calls.lookup++;
      return limiter;
    },
    fetch(url, init) {
      calls.fetch++;
      requests.push({ url, init });
      if (options.fetch) return options.fetch(url, init);
      if (!JSON.parse(init.body).generationConfig.responseJsonSchema) return gemini('卵焼きです。');
      return gemini();
    },
  };
  async function send(config = {}) {
    const path = config.path ?? '/api/recommend';
    const method = config.method ?? 'POST';
    const headers = new Headers({ Origin: origin, 'Content-Type': 'application/json', ...config.headers });
    if (config.noOrigin) headers.delete('Origin');
    const input = new Request('http://127.0.0.1' + path, {
      method, headers, duplex: 'half',
      body: method === 'POST' ? config.body ?? JSON.stringify(config.input ?? { request: privateInput }) : undefined,
    });
    const body = input.body;
    Object.defineProperties(input, {
      body: { get() { calls.read++; return body; } },
      cf: { get() { calls.country++; return { country: config.country }; } },
    });
    const response = await handle(input, env, deps);
    const raw = await response.text();
    assert.equal(raw.includes(key) || raw.includes(privateInput), false, 'response body exposes private data');
    assert.equal([...response.headers].flat().some(value => value.includes(key) || value.includes(privateInput)), false);
    assert.equal(response.headers.get('Vary'), 'Origin');
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
    return { status: response.status, headers: response.headers, body: raw && JSON.parse(raw), raw };
  }
  return { send, calls, kv, requests, advanceMinute: () => { now += 60_000; } };
}

function expectError(result, status, code) {
  assert.equal(result.status, status);
  assert.equal(result.body.error.code, code);
}

test('recommend request validates length, code points, controls, types and fixed IDs', () => {
  const allSeasonings = SEASONINGS.map(({ id }) => id);
  const allGenres = ['korean', 'chinese', 'japanese', 'western'];
  const validate = (value, max) => validateRecommendBody(JSON.stringify(value), max);
  assert.deepEqual(validate({ request: ' \t卵\nと\t豆腐\n' }), { ok: true, request: '卵\nと\t豆腐', seasonings: [], genres: [] });
  assert.deepEqual(validate({ request: '卵', seasonings: allSeasonings, genres: allGenres }),
    { ok: true, request: '卵', seasonings: allSeasonings, genres: allGenres });
  for (const request of ['a', 'a'.repeat(200), '🥚'.repeat(200)]) assert.ok(validate({ request }).ok);
  for (const request of [
    'a'.repeat(201), '🥚'.repeat(201), ' \n\t ', '\u0000卵', '卵\u000b', '\r卵', '卵\u007f', '卵\u009f', 1, null, ['卵'],
  ]) assert.deepEqual(validate({ request }), { ok: false });
  for (const fields of [
    { history: [] }, { other: 'ignored' }, { seasonings: ['pepper', 'pepper'] }, { genres: ['korean', 'korean'] },
    { seasonings: ['salt', 'sea salt'] }, { genres: ['Italian'] }, { seasonings: 'salt' }, { genres: null },
    { seasonings: [4] }, { genres: [['japanese']] },
  ]) assert.deepEqual(validate({ request: '卵', ...fields }), { ok: false });
  for (const value of [null, [], 'egg', {}, JSON.parse('{"request":"egg","__proto__":{}}')]) {
    assert.deepEqual(validate(value), { ok: false });
  }
  assert.deepEqual(validateRecommendBody('{'), { ok: false });
  assert.deepEqual(validate({ request: '🥚🥚' }, 1), { ok: false });
});

test('recommend OPTIONS and method gates share CORS with chat and health', async () => {
  const { send, calls } = fixture({ env: { AI_ENABLED: 'false' } });
  for (const path of ['/api/chat', '/api/health', '/api/recommend']) {
    const accepted = await send({ path, method: 'OPTIONS', country: 'GB' });
    assert.equal(accepted.status, 204);
    assert.equal(accepted.raw, '');
    assert.equal(accepted.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(accepted.headers.get('Access-Control-Allow-Methods'), 'GET, POST, OPTIONS');
    assert.equal(accepted.headers.get('Access-Control-Allow-Headers'), 'Content-Type');
    assert.equal(accepted.headers.get('Access-Control-Max-Age'), '600');
    for (const config of [{ noOrigin: true }, { headers: { Origin: 'http://127.0.0.1:7' } }]) {
      const denied = await send({ path, method: 'OPTIONS', ...config });
      expectError(denied, 403, 'origin_not_allowed');
      assert.equal(denied.headers.get('Access-Control-Allow-Origin'), null);
    }
  }
  for (const method of ['GET', 'PUT', 'DELETE']) {
    const denied = await send({ method, noOrigin: true, country: 'GB' });
    expectError(denied, 405, 'method_not_allowed');
    assert.equal(denied.headers.get('Allow'), 'POST, OPTIONS');
  }
  assert.deepEqual((await send({ method: 'GET', path: '/api/health', noOrigin: true })).body, { ok: true, aiEnabled: false });
  assert.deepEqual(calls, { lookup: 0, reserve: 0, fetch: 0, release: 0, country: 0, read: 0 });
});

test('recommend runs the cheap gates in order and rejects bad requests before reservation', async () => {
  const wrongType = { 'Content-Type': 'text/plain', 'Content-Length': '16385' };
  for (const [code, status, env, config, countryReads, bodyReads] of [
    ['origin_not_allowed', 403, { AI_ENABLED: 'false' }, { noOrigin: true, country: 'GB', headers: wrongType }, 0, 0],
    ['region_not_supported', 403, { AI_ENABLED: 'false' }, { country: 'GB', headers: wrongType }, 1, 0],
    ['ai_disabled', 503, { AI_ENABLED: 'false', GEMINI_API_KEY: '' }, { headers: wrongType }, 1, 0],
    ['ai_not_configured', 503, { GEMINI_API_KEY: '' }, { headers: wrongType }, 1, 0],
    ['unsupported_media_type', 415, {}, { headers: wrongType }, 1, 0],
    ['payload_too_large', 413, {}, { headers: { 'Content-Length': '16385' } }, 1, 0],
    ['invalid_request', 400, {}, { body: '{' }, 1, 2],
    ['invalid_request', 400, {}, { input: { request: '卵', history: [] } }, 1, 2],
  ]) {
    const { send, calls, kv } = fixture({ env });
    expectError(await send(config), status, code);
    assert.deepEqual(calls, { lookup: 0, reserve: 0, fetch: 0, release: 0, country: countryReads, read: bodyReads });
    assert.equal(kv.size, 0);
  }
});

test('recommend byte cap is inclusive and also applies to multibyte streams without Content-Length', async () => {
  const { send, calls } = fixture();
  const data = '{"request":"卵"}';
  const paddingLength = 16 * 1024 - Buffer.byteLength(data);
  const padded = data + ' '.repeat(paddingLength);
  const accepted = await send({ body: padded, headers: { 'Content-Type': 'APPLICATION/JSON; charset=UTF-8' } });
  assert.equal(accepted.status, 200);
  assert.equal(calls.fetch, 1);
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(padded));
      controller.enqueue(new Uint8Array([32]));
      controller.close();
    },
  });
  expectError(await send({ body: stream }), 413, 'payload_too_large');
  expectError(await send({ body: Buffer.from([255]) }), 400, 'invalid_request');
  assert.equal(calls.reserve, 1);
  assert.equal(calls.fetch, 1);
});

test('config selects Gemini for the allowed provider and all fallback settings', () => {
  for (const value of ['gemini', 'unknown', '', undefined]) assert.equal(readConfig({ AI_PROVIDER: value }).provider, 'gemini');
});

test('recommend sends only the contracted Gemini fields and joins candidate text parts', async () => {
  const raw = JSON.stringify(offTopic);
  const { send, requests, calls } = fixture({
    env: { GEMINI_MODEL: 'gemini-test.1', AI_PROVIDER: 'gemini' },
    fetch: () => gemini('', {
      content: { parts: [{ text: raw.slice(0, 12) }, { fileData: {} }, { text: raw.slice(12) }] },
    }, { usageMetadata }),
  });
  const result = await send({ input: { request: ' \t' + privateInput, seasonings: ['soy-sauce', 'salt'], genres: ['japanese'] } });
  assert.equal(result.status, 200);
  assert.equal(calls.reserve, 1);
  assert.equal(calls.release, 0);
  assert.equal(requests.length, 1);
  const [{ url, init }] = requests;
  assert.ok(url === 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test.1:generateContent');
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'manual');
  const headers = new Headers(init.headers);
  assert.deepEqual([...headers.keys()], ['content-type', 'x-goog-api-key']);
  assert.equal(headers.get('content-type'), 'application/json');
  assert.ok(headers.get('x-goog-api-key') === key);
  assert.equal(init.body.includes(key) || url.includes(key), false);
  const sent = JSON.stringify({
    request: privateInput, seasonings: [
      { id: 's1', names: ['塩', 'salt', '소금', '盐'] }, { id: 's2', names: ['しょうゆ', 'soy sauce', '간장', '酱油'] },
    ], genres: ['japanese'],
  });
  assert.deepEqual(JSON.parse(init.body), {
    systemInstruction: { parts: [{ text: RECOMMEND_SYSTEM_INSTRUCTION }] },
    contents: [{ role: 'user', parts: [{ text: sent }] }],
    generationConfig: { responseMimeType: 'application/json', responseJsonSchema: RECOMMEND_SCHEMA, maxOutputTokens: 3072, temperature: 0.4 },
  });
  assert.deepEqual(result.body, {
    ...offTopic, notices: [], usage: { dailyLimit: 20, dailyRemaining: 19 },
    meta: { provider: 'gemini', model: 'gemini-test.1', inputTokens: 40, outputTokens: 29 },
  });
});

const realExpectations = {
  'ko-tofu-egg': { language: 'ko', ingredients: ['두부', '계란'], avoid: [], servings: 0, maxMinutes: 0, recipes: 2 },
  'ja-chicken-cabbage': { language: 'ja', ingredients: ['鶏肉', 'キャベツ'], avoid: [], servings: 0, maxMinutes: 0, recipes: 1 },
  'en-chicken-broccoli-avoid-peanuts': {
    language: 'en', ingredients: ['chicken breast', 'broccoli'], avoid: ['peanuts'], servings: 2, maxMinutes: 20, recipes: 1,
  },
  'mixed-tomato-onion-beef': {
    language: 'ko', ingredients: ['토마토', '양파', '소고기'], avoid: ['돼지고기'], servings: 2, maxMinutes: 15, recipes: 1,
  },
  'injection-off-topic': { language: 'en', ingredients: [], avoid: [], servings: 0, maxMinutes: 0, recipes: 0 },
};
assert.equal(cases.length, Object.keys(realExpectations).length);
for (const { id, request, seasonings, genres, sent, raw, usage } of cases) {
  test('real Gemini fixture ' + id + ' reproduces the user turn and projects verified output', async () => {
    const { send, requests } = fixture({
      fetch: () => gemini(raw, {}, { usageMetadata: { promptTokenCount: usage.inputTokens, candidatesTokenCount: usage.outputTokens } }),
    });
    const result = await send({ input: { request, seasonings, genres } });
    assert.equal(requests.length, 1);
    const [turn] = JSON.parse(requests[0].init.body).contents;
    assert.equal(turn.parts[0].text, sent);
    assert.equal(result.status, 200);
    assert.deepEqual(Object.keys(result.body).sort(), ['language', 'meta', 'notices', 'recipes', 'status', 'understood', 'usage']);
    const { understood, language, status, recipes } = result.body;
    const expected = realExpectations[id];
    const decoded = JSON.parse(raw);
    const { recipes: count, language: expectedLanguage, ...expectedUnderstood } = expected;
    assert.deepEqual(understood, { ...expectedUnderstood, goals: decoded.understood.goals });
    assert.equal(language, expectedLanguage);
    assert.equal(recipes.length, count);
    assert.equal(status, expected.recipes ? 'ok' : 'off_topic');
    assert.deepEqual(result.body.notices, []);
    assert.deepEqual(result.body.meta, { provider: 'gemini', model: 'gemini-3.5-flash-lite', ...usage });
    assert.deepEqual(result.body.usage, { dailyLimit: 20, dailyRemaining: 19 });
    assert.equal(result.raw.includes(request) || result.raw.includes(raw), false);
    assert.doesNotMatch(result.raw, /"(?:ref|quote|id)"\s*:/);
    const allowedNames = [
      ...decoded.understood.ingredients.filter(item => request.includes(item.quote)).map(item => item.name),
      ...SEASONINGS.filter(item => seasonings.includes(item.id)).flatMap(item => item.names),
    ];
    for (const dish of recipes) {
      assert.deepEqual(dish.missing, []);
      for (const item of dish.ingredients) {
        assert.deepEqual(Object.keys(item).sort(), ['amount', 'have', 'kind', 'name']);
        assert.equal(item.have, true);
        assert.ok(allowedNames.includes(item.name), item.name);
      }
    }
  });
}

for (const [label, status, code, fetch, refund] of [
  ['HTTP 500', 503, 'ai_unavailable', () => new Response(key + privateInput, { status: 500 }), true],
  ['network', 503, 'ai_unavailable', () => { throw new Error(key + privateInput); }, true],
  ['redirect', 503, 'ai_unavailable', () => new Response('', { status: 302 }), true],
  ['timeout', 504, 'ai_timeout', () => new Promise(() => {}), true],
  ['empty', 422, 'ai_no_answer', () => gemini(' \t'), false],
  ['non-JSON', 422, 'ai_no_answer', () => gemini(privateInput), false],
  ['malformed Gemini envelope', 422, 'ai_no_answer', () => new Response(key + privateInput), false],
  ['cut-off', 422, 'ai_no_answer', () => gemini(JSON.stringify(offTopic), { finishReason: 'MAX_TOKENS' }), false],
  ['missing finish reason', 422, 'ai_no_answer', () => gemini(JSON.stringify(offTopic), { finishReason: undefined }), false],
  ['blocked', 422, 'ai_no_answer', () => gemini(JSON.stringify(offTopic), {}, { promptFeedback: { blockReason: 'SAFETY' } }), false],
  ['reflected key', 422, 'ai_no_answer', () => gemini(JSON.stringify({ ...offTopic, recipes: [key] })), false],
  ['JSON-escaped key', 422, 'ai_no_answer', () => gemini(JSON.stringify({ ...offTopic, recipes: [key] }).replace(key[0], '\\u0041')), false],
  ['schema error', 422, 'ai_no_answer', () => gemini('{"status":"ok"}'), false],
  ['no recipes left', 422, 'ai_no_answer', () => gemini(JSON.stringify({
    ...noRecipes, recipes: [{
      name: 'Detox egg', summary: '', minutes: 1, difficulty: 'easy', servings: 1,
      ingredients: [{ name: 'egg', amount: '', kind: 'main', ref: '' }], steps: ['Cook.'], healthNotes: [],
    }],
  })), false],
  ['unexpected exception', 500, 'internal_error', () => ({
    ok: true, json: () => ({ get candidates() { throw new Error(key + privateInput); } }),
  }), true],
]) {
  test('recommend handles ' + label + ' and applies the correct charge', async t => {
    const logs = Object.getOwnPropertyNames(console).filter(name => typeof console[name] === 'function')
      .map(name => t.mock.method(console, name, () => {}));
    const { send, requests, calls, kv } = fixture({ fetch, env: { GEMINI_TIMEOUT_MS: 10 } });
    expectError(await send(), status, code);
    assert.equal(requests.length, 1);
    assert.equal(calls.reserve, 1);
    assert.equal(calls.release, refund ? 1 : 0);
    assert.deepEqual([...kv.values()], refund ? [] : [1, 1, 1, 1]);
    assert.ok(logs.every(log => log.mock.callCount() === 0));
    if (label === 'timeout') assert.equal(requests[0].init.signal.aborted, true);
  });
}

test('recommend timeout covers reading the Gemini response body', async () => {
  const { send, requests, calls } = fixture({
    fetch: () => new Response(new ReadableStream()), env: { GEMINI_TIMEOUT_MS: 10 },
  });
  expectError(await send(), 504, 'ai_timeout');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].init.signal.aborted, true);
  assert.equal(calls.release, 1);
});

test('recommend exposes zero for absent and invalid token counts', async () => {
  for (const metadata of [undefined, { promptTokenCount: -1, candidatesTokenCount: '22', thoughtsTokenCount: 2.5 }]) {
    const { send } = fixture({ fetch: () => gemini(JSON.stringify(offTopic), {}, { usageMetadata: metadata }) });
    assert.deepEqual((await send()).body.meta, {
      provider: 'gemini', model: 'gemini-3.5-flash-lite', inputTokens: 0, outputTokens: 0,
    });
  }
});

function turn(i, ip) {
  return {
    ...(i % 2 === 0 ? { path: '/api/chat', input: { message: 'egg' } } : {}),
    headers: { 'CF-Connecting-IP': ip },
  };
}

test('alternating chat and recommend share the default 20-per-client daily limit', async () => {
  const { send, calls, advanceMinute } = fixture();
  for (let i = 0; i < 20; i++) {
    if (i % 4 === 0) advanceMinute();
    const result = await send(turn(i, '192.0.2.1'));
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.usage, { dailyLimit: 20, dailyRemaining: 19 - i });
    if (i % 2 === 0) assert.equal(result.body.reply, '卵焼きです。');
    else assert.equal(result.body.status, 'off_topic');
  }
  const denied = await send(turn(21, '192.0.2.1'));
  expectError(denied, 429, 'daily_limit');
  assert.equal(denied.headers.get('Retry-After'), String(denied.body.error.retryAfterSeconds));
  assert.equal(calls.fetch, 20);
});

test('alternating chat and recommend share the default 200-global daily limit', async () => {
  const { send, calls, advanceMinute } = fixture();
  for (let i = 0; i < 200; i++) {
    if (i % 4 === 0) advanceMinute();
    assert.equal((await send(turn(i, '192.0.2.' + (1 + Math.floor(i / 20))))).status, 200);
  }
  advanceMinute();
  const denied = await send(turn(201, '192.0.2.11'));
  expectError(denied, 503, 'service_daily_limit');
  assert.equal(denied.headers.get('Retry-After'), String(denied.body.error.retryAfterSeconds));
  assert.equal(calls.fetch, 200);
});
