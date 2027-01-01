import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfig } from '../../worker/src/config.mjs';
import { validateBody } from '../../worker/src/validate.mjs';

const message = '卵';
const pair = [{ role: 'user', text: 'rice' }, { role: 'model', text: 'soup' }];
const validate = (value, limit) => validateBody(JSON.stringify(value), limit);

test('message length uses code points after trimming and accepts LF and tab', () => {
  assert.deepEqual(validate({ message: ' \t卵\nと\tご飯\n' }), { ok: true, message: '卵\nと\tご飯', history: [] });
  for (const text of ['a', 'a'.repeat(200), '🥚'.repeat(200)]) {
    assert.equal(validate({ message: text }).ok, true);
  }
  for (const text of ['a'.repeat(201), '🥚'.repeat(201), ' \t\n', '\u0000egg', 'egg\u000b', 'egg\u007f', '\u0085egg']) {
    assert.deepEqual(validate({ message: text }), { ok: false });
  }
  assert.equal(validate({ message: '🥚🥚' }, 1).ok, false);
});

test('message and body must have the specified JSON types', () => {
  for (const value of [null, [], {}, 'egg', { message: 2 }, { message: null }, { message: ['egg'] }]) {
    assert.deepEqual(validate(value), { ok: false });
  }
  assert.deepEqual(validateBody('not JSON'), { ok: false });
});

test('history validates roles, alternation and list structure', () => {
  const user = pair[0];
  const model = pair[1];
  for (const history of [
    null, {}, [user], [model, user], [user, user], [user, model, user],
    [user, { role: 'other', text: 'soup' }], [null, model], [user, { role: 'model', text: 2 }],
    [...pair, ...pair, ...pair, ...pair],
  ]) {
    assert.equal(validate({ message, history }).ok, false);
  }
  for (const history of [[], pair, [...pair, ...pair, ...pair]]) {
    assert.deepEqual(validate({ message, history }), { ok: true, message, history });
  }
});

test('history accepts 1200 code points per entry and 4800 in total', () => {
  const history = [...pair, ...pair].map(entry => ({ ...entry, text: '🥚'.repeat(1200) }));
  assert.equal(validate({ message, history }).ok, true);
  assert.equal(validate({ message, history: [...history, ...pair] }).ok, false);
  assert.equal(validate({ message, history: [{ ...pair[0], text: '🥚'.repeat(1201) }, pair[1]] }).ok, false);
  assert.equal(validate({ message, history: [{ ...pair[0], text: '' }, pair[1]] }).ok, false);
});

test('only the default Gemini host and plain HTTP on an explicit loopback port are allowed', () => {
  const base = 'https://generativelanguage.googleapis.com';
  for (const value of [
    undefined, base, 'https://evil.example', 'http://127.0.0.1', 'https://localhost:8080', 'http://localhost:0',
    'http://localhost:65536', 'http://localhost:8080/a', 'http://localhost:8080?x=y',
    'http://localhost:8080@evil.example', 'http://127.0.0.1.evil.example:8080',
  ]) {
    assert.equal(readConfig({ GEMINI_API_BASE: value }).apiBase, base);
  }
  for (const allowed of ['http://127.0.0.1:8080', 'http://localhost:33333']) {
    assert.equal(readConfig({ GEMINI_API_BASE: allowed }).apiBase, allowed);
  }
  assert.equal(readConfig({ GEMINI_MODEL: 'gemini-test.1' }).model, 'gemini-test.1');
  assert.equal(readConfig({ GEMINI_MODEL: '../elsewhere' }).model, 'gemini-3.5-flash-lite');
});

test('config validates numeric values and normalizes allow and block lists', () => {
  const config = readConfig({
    ALLOWED_ORIGINS: ' https://example.org/, , http://localhost:8080 ,',
    BLOCKED_COUNTRIES: ' gb , , Ch,',
    AI_ENABLED: 'TrUe',
    PER_IP_MINUTE_LIMIT: 7,
    PER_IP_DAILY_LIMIT: '11',
    GLOBAL_MINUTE_LIMIT: '0',
    GLOBAL_DAILY_LIMIT: '2.5',
    MAX_MESSAGE_CHARS: 'invalid',
    GEMINI_TIMEOUT_MS: '-1',
  });
  assert.deepEqual([...config.allowedOrigins], ['https://example.org', 'http://localhost:8080']);
  assert.deepEqual([...config.blockedCountries], ['GB', 'CH']);
  assert.deepEqual(config.limits, { perIpMinute: 7, perIpDaily: 11, globalMinute: 10, globalDaily: 200 });
  assert.equal(config.maxMessageChars, 200);
  assert.equal(config.timeoutMs, 25_000);
  assert.equal(config.aiEnabled, true);
  assert.equal(readConfig({}).aiEnabled, true);
  for (const setting of [true, 1, '1', ' true ', null, 'false']) {
    assert.equal(readConfig({ AI_ENABLED: setting }).aiEnabled, false);
  }
});
