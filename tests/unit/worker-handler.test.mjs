import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handle } from '../../worker/src/handler.mjs';
import { releaseUsage, reserveUsage } from '../../worker/src/counters.mjs';
import { SYSTEM_INSTRUCTION } from '../../worker/src/prompt.mjs';

const origin = 'https://example.org';
const key = ['AI', 'za', 'z'.repeat(35)].join('');
const privateInput = '利用者の検証用の文章';
const nowMs = Date.parse('2026-07-01T07:00:05Z');

class KV extends Map {
  put(key, value) { this.set(key, value); }
  list() { return []; }
}

function gemini(...parts) {
  return Response.json({ candidates: [{ content: { parts } }] });
}

function fixture(t, options = {}) {
  const kv = new KV();
  const calls = { lookup: 0, reserve: 0, release: 0, upstream: 0, country: 0, read: 0 };
  const env = { ALLOWED_ORIGINS: ` , ${origin}/ ,`, GEMINI_API_KEY: key, ...options.env };
  const logs = Object.getOwnPropertyNames(console).filter(name => typeof console[name] === 'function')
    .map(name => t.mock.method(console, name, () => {}));
  const limiter = {
    reserve(clientKey, limits) {
      calls.reserve++;
      if (options.reserveThrows) throw new Error(key);
      if (options.fill) reserveUsage(kv, { clientKey, nowMs, limits });
      return reserveUsage(kv, { clientKey, nowMs, limits });
    },
    release(keys) {
      calls.release++;
      if (options.releaseThrows) throw new Error(key);
      releaseUsage(kv, keys);
    },
  };
  const deps = {
    now: () => nowMs,
    getLimiter() {
      calls.lookup++;
      if (options.lookupThrows) throw new Error(key);
      return limiter;
    },
    fetch(url, init) {
      calls.upstream++;
      return options.fetch ? options.fetch(url, init) : gemini({ text: '卵焼きです。' });
    },
  };
  function request(config = {}) {
    const method = config.method ?? 'POST';
    const headers = new Headers({ Origin: origin, 'Content-Type': 'application/json', ...config.headers });
    if (config.noOrigin) headers.delete('Origin');
    const input = new Request(`https://worker.example.org${config.path ?? '/api/chat'}`, {
      method, headers, duplex: 'half',
      body: method === 'POST' ? config.body ?? JSON.stringify({ message: privateInput }) : undefined,
    });
    Object.defineProperty(input, 'cf', { get() { calls.country++; return config.cf; } });
    const body = input.body;
    Object.defineProperty(input, 'body', { get() { calls.read++; return body; } });
    return input;
  }

  async function reply(config, depsOverride = {}) {
    const response = await handle(request(config), env, { ...deps, ...depsOverride });
    const raw = await response.text();
    assert.equal(raw.includes(key), false, 'response body exposes the key');
    assert.equal([...response.headers].flat().some(value => value.includes(key)), false, 'a response header exposes the key');
    assert.equal(raw.includes(privateInput), false, 'response exposes the original request');
    assert.ok(logs.every(log => log.mock.callCount() === 0), 'worker called console');
    assert.equal(response.headers.get('Vary'), 'Origin');
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
    return { status: response.status, headers: response.headers, body: raw && JSON.parse(raw) };
  }
  return { reply, calls, kv };
}

const errorCases = [
  ['origin_not_allowed', 403, 'このページからは利用できません。',
    {}, { noOrigin: true, cf: { country: 'GB' }, body: '{' }],
  ['region_not_supported', 403, 'お住まいの地域では、このAIチャットをご利用いただけません。料理の検索は今までどおりお使いいただけます。',
    { env: { AI_ENABLED: 'false' } }, { cf: { country: 'GB' }, body: '{' }],
  ['not_found', 404, '見つかりませんでした。', {}, { path: '/other', method: 'GET', noOrigin: true }],
  ['method_not_allowed', 405, 'この操作は使えません。', {}, { method: 'GET', noOrigin: true }],
  ['ai_disabled', 503, 'AIチャットは、いまお休み中です。料理の検索は今までどおりお使いいただけます。',
    { env: { AI_ENABLED: 'false', GEMINI_API_KEY: '' } }, { body: '{' }],
  ['ai_not_configured', 503, 'AIチャットは、いまお休み中です。料理の検索は今までどおりお使いいただけます。',
    { env: { GEMINI_API_KEY: undefined } }],
  ['unsupported_media_type', 415, '送信の形式が正しくありません。',
    {}, { headers: { 'Content-Type': 'application/json-malformed', 'Content-Length': '16385' } }],
  ['payload_too_large', 413, '送る内容が長すぎます。短くして、もう一度お試しください。',
    {}, { headers: { 'Content-Length': '16385' }, body: '{' }],
  ['invalid_request', 400, '入力を確認してください（質問は1〜200文字です）。', {}, { body: '{' }],
  ['rate_limited', 429, '続けて送りすぎです。少し待ってから、もう一度お試しください。',
    { fill: true, env: { PER_IP_MINUTE_LIMIT: 1 } }, {}, 55],
  ['daily_limit', 429, '今日の利用回数の上限に達しました。時間をおいて、またお試しください。',
    { fill: true, env: { PER_IP_DAILY_LIMIT: 1 } }, {}, 86_395],
  ['service_busy', 503, 'ただいま混み合っています。少し待ってから、もう一度お試しください。',
    { fill: true, env: { GLOBAL_MINUTE_LIMIT: 1 } }, {}, 55],
  ['service_daily_limit', 503, '今日は、みなさんの利用回数が上限に達しました。時間をおいて、またお試しください。料理の検索は今までどおりお使いいただけます。',
    { fill: true, env: { GLOBAL_DAILY_LIMIT: 1 } }, {}, 86_395],
  ['limiter_unavailable', 503, 'ただいま混み合っています。少し待ってから、もう一度お試しください。', { reserveThrows: true }],
  ['ai_timeout', 504, 'AIの返事に時間がかかりすぎました。もう一度お試しください。',
    { env: { GEMINI_TIMEOUT_MS: 5 }, fetch: () => new Promise(() => {}) }, {}, undefined, 'refund'],
  ['ai_unavailable', 503, 'いまAIにつながりません。少し待ってから、もう一度お試しください。',
    { fetch: () => new Response(key + privateInput, { status: 500 }) }, {}, undefined, 'refund'],
  ['ai_no_answer', 422, 'うまく答えられませんでした。言い方を変えて、もう一度お試しください。',
    { fetch: () => gemini({ text: '   ' }, { fileData: { fileUri: key } }) }, {}, undefined, 'charged'],
  ['internal_error', 500, 'うまくいきませんでした。もう一度お試しください。',
    { fetch: () => ({ ok: true, json: () => ({ get candidates() { throw new Error(key + privateInput); } }) }) },
    {}, undefined, 'refund'],
];

for (const [code, status, message, options, input, retry, charge] of errorCases) {
  test(`error contract: ${code}`, async t => {
    const { reply, calls, kv } = fixture(t, options);
    const result = await reply(input);
    assert.equal(result.status, status);
    const expectedError = retry === undefined ? { code, message } : { code, message, retryAfterSeconds: retry };
    assert.deepEqual(result.body, { error: expectedError });
    assert.equal(result.headers.get('Retry-After'), retry === undefined ? null : String(retry));
    assert.equal(result.headers.get('Access-Control-Allow-Origin'), input?.noOrigin ? null : origin);
    assert.equal(result.headers.get('Access-Control-Allow-Credentials'), null);
    const shouldReserve = options.fill || options.reserveThrows || charge;
    assert.equal(calls.lookup, shouldReserve ? 1 : 0);
    assert.equal(calls.reserve, shouldReserve ? 1 : 0);
    assert.equal(calls.upstream, charge ? 1 : 0);
    assert.equal(calls.release, charge === 'refund' ? 1 : 0);
    assert.deepEqual([...kv.values()], options.fill || charge === 'charged' ? [1, 1, 1, 1] : []);
    if (code === 'method_not_allowed') assert.equal(result.headers.get('Allow'), 'POST, OPTIONS');
    if (code === 'origin_not_allowed') assert.equal(calls.country, 0);
    if (!shouldReserve && code !== 'invalid_request') assert.equal(calls.read, 0);
  });
}

test('health, OPTIONS and untrusted origins apply CORS and route checks', async t => {
  const { reply, calls } = fixture(t, { env: { AI_ENABLED: 'false' } });
  const health = await reply({ path: '/api/health?probe=1', method: 'GET', noOrigin: true, cf: { country: 'GB' } });
  assert.deepEqual(health.body, { ok: true, aiEnabled: false });
  assert.equal(health.status, 200);
  assert.equal(health.headers.get('Access-Control-Allow-Origin'), null);
  for (const path of ['/api/health', '/api/chat']) {
    const preflight = await reply({ path, method: 'OPTIONS' });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.body, '');
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(preflight.headers.get('Access-Control-Allow-Methods'), 'GET, POST, OPTIONS');
    assert.equal(preflight.headers.get('Access-Control-Allow-Headers'), 'Content-Type');
    assert.equal(preflight.headers.get('Access-Control-Max-Age'), '600');
    const rejected = await reply({ path, method: 'OPTIONS', headers: { Origin: 'https://other.example.org' } });
    assert.equal(rejected.status, 403);
    assert.equal(rejected.headers.get('Access-Control-Allow-Origin'), null);
    assert.equal(rejected.body.error.code, 'origin_not_allowed');
  }
  const forbidden = await reply({ headers: { Origin: origin + '.other.example.org' }, cf: { country: 'GB' } });
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(forbidden.body.error.code, 'origin_not_allowed');
  const method = await reply({ path: '/api/health' });
  assert.equal(method.status, 405);
  assert.equal(method.headers.get('Allow'), 'GET, OPTIONS');
  assert.deepEqual(calls, { lookup: 0, reserve: 0, release: 0, upstream: 0, country: 0, read: 0 });
});

test('Gemini request uses only approved fields and sends the key only in a header', async t => {
  const { reply } = fixture(t, {
    fetch(url, init) {
      assert.ok(url === 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
        'unexpected URL');
      assert.equal(url.includes(key), false);
      assert.equal(init.method, 'POST');
      const headers = new Headers(init.headers);
      assert.equal(headers.get('content-type'), 'application/json');
      assert.ok(headers.get('x-goog-api-key') === key);
      assert.equal(init.redirect, 'manual');
      assert.deepEqual(JSON.parse(init.body), {
        systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
        contents: [
          { role: 'user', parts: [{ text: 'ご飯' }] },
          { role: 'model', parts: [{ text: 'おかゆ' }] },
          { role: 'user', parts: [{ text: '卵' }] },
        ],
        generationConfig: { maxOutputTokens: 600, temperature: 0.6 },
      });
      return gemini({ text: '卵' }, { text: '焼きです。' }, { other: 'ignored' });
    },
  });
  const result = await reply({
    headers: { 'Content-Type': 'Application/JSON; charset=UTF-8' },
    body: JSON.stringify({
      message: ' \t卵  ', extra: 'ignored',
      history: [{ role: 'user', text: 'ご飯', ignored: true }, { role: 'model', text: 'おかゆ', ignored: true }],
    }),
  });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('Access-Control-Allow-Origin'), origin);
  assert.deepEqual(result.body, { reply: '卵焼きです。', usage: { dailyLimit: 20, dailyRemaining: 19 } });
});

test('Gemini redirect returns 503 without following it and refunds usage', async t => {
  const { reply, calls, kv } = fixture(t, {
    fetch: () => new Response(key, { status: 302, headers: { Location: 'https://other.example.org/' } }),
  });
  const result = await reply();
  assert.equal(result.status, 503);
  assert.equal(result.body.error.code, 'ai_unavailable');
  assert.equal(calls.upstream, 1);
  assert.equal(calls.reserve, 1);
  assert.equal(calls.release, 1);
  assert.deepEqual([...kv.values()], []);
});

test('the byte cap applies to a stream without Content-Length', async t => {
  const { reply, calls } = fixture(t);
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(JSON.stringify({ message: '卵', ignored: 'x'.repeat(8500) }).slice(0, -2)));
      controller.enqueue(encoder.encode('x'.repeat(8000) + '"}'));
      controller.close();
    },
  });
  const result = await reply({ body });
  assert.equal(result.status, 413);
  assert.equal(result.body.error.code, 'payload_too_large');
  assert.equal(calls.lookup, 0);
  assert.equal(calls.upstream, 0);
});

test('the byte cap includes exactly 16 KiB and rejects malformed UTF-8', async t => {
  const { reply } = fixture(t);
  const prefix = '{"message":"eggs","ignored":"';
  assert.equal((await reply({ body: prefix + 'x'.repeat(16384 - prefix.length - 2) + '"}' })).status, 200);
  const malformed = new TextEncoder().encode('{"message":"?"}');
  malformed[malformed.indexOf(63)] = 255;
  assert.equal((await reply({ body: malformed })).body.error.code, 'invalid_request');
});

test('response truncation counts supplementary code points and includes the ellipsis', async t => {
  const { reply } = fixture(t, { fetch: () => gemini({ text: '🥚'.repeat(1201) }) });
  const result = await reply();
  assert.equal(result.body.reply, '🥚'.repeat(1199) + '…');
  assert.equal(result.body.usage.dailyRemaining, 19);
});

test('unknown Cloudflare country codes pass even when included in the block list', async t => {
  const { reply } = fixture(t, { env: { BLOCKED_COUNTRIES: 'xx,t1,gb' } });
  for (const country of [undefined, '', 'XX', 'T1']) {
    assert.equal((await reply({ cf: { country } })).status, 200);
  }
});

test('lookup fails closed and an unsuccessful release preserves the upstream error', async t => {
  const unavailable = fixture(t, { lookupThrows: true });
  assert.equal((await unavailable.reply()).body.error.code, 'limiter_unavailable');
  assert.equal(unavailable.calls.upstream, 0);
  const problem = fixture(t, { releaseThrows: true, fetch: () => { throw new Error(key + privateInput); } });
  assert.equal((await problem.reply()).body.error.code, 'ai_unavailable');
  assert.equal(problem.calls.upstream, 1);
  assert.equal(problem.calls.release, 1);
});

test('a successful upstream response cannot surface a reflected key or raw malformed JSON', async t => {
  const reflected = fixture(t, { fetch: () => gemini({ text: key.slice(0, 10) }, { text: key.slice(10) }) });
  assert.equal((await reflected.reply()).body.error.code, 'ai_no_answer');
  const malformed = fixture(t, { fetch: () => new Response(key + privateInput) });
  assert.equal((await malformed.reply()).body.error.code, 'ai_no_answer');
});

test('a timeout also covers reading the upstream body and aborts without retrying', async t => {
  let signal;
  const { reply, calls } = fixture(t, {
    env: { GEMINI_TIMEOUT_MS: 5 },
    fetch: (_url, init) => {
      signal = init.signal;
      return new Response(new ReadableStream());
    },
  });
  assert.equal((await reply()).body.error.code, 'ai_timeout');
  assert.equal(signal.aborted, true);
  assert.equal(calls.upstream, 1);
  assert.equal(calls.release, 1);
});

test('chat schedules anonymous usage without waiting for storage or exposing its failure', async t => {
  const { reply } = fixture(t, { fetch: () => Response.json({
    candidates: [{ content: { parts: [{ text: 'answer' }] } }],
    usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 },
  }) });
  const pending = Promise.withResolvers();
  let scheduled;
  let recorded;
  const result = await reply({}, {
    getLimiter: () => ({
      reserve: () => ({ ok: true, keys: [], dailyRemaining: 19 }),
      recordTokens(...args) { recorded = args; return pending.promise; },
    }),
    waitUntil(task) { scheduled = task; },
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.reply, 'answer');
  assert.deepEqual(recorded, ['chat', { inputTokens: 5, outputTokens: 2 }]);
  assert.ok(scheduled instanceof Promise);
  pending.reject(new Error('storage unavailable'));
  await scheduled;
});
