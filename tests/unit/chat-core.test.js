'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  COMMUNICATION_ERROR, validateQuestion, buildHistory, buildRequest, parseResponse, formatReply, formatRemaining,
} = require('../../chat/chat-core.js');

test('questions are trimmed and require at least one character', () => {
  assert.deepEqual(validateQuestion(' \t　\n'), { error: '質問を入力してください。' });
  assert.deepEqual(validateQuestion('　卵 \n'), { message: '卵' });
});

test('the 200-character limit counts code points', () => {
  for (const character of ['卵', '🍳']) {
    const message = character.repeat(200);
    assert.deepEqual(validateQuestion(` ${message} `), { message });
    assert.deepEqual(validateQuestion(message + character), { error: '質問は 200 文字までです。' });
  }
});

test('questions may contain newlines and tabs but no other control characters', () => {
  assert.deepEqual(validateQuestion('卵\n\t納豆'), { message: '卵\n\t納豆' });
  for (const character of ['\0', '\r', '\u007f', '\u0085']) {
    assert.deepEqual(validateQuestion(`卵${character}納豆`), { error: '入力を確認してください（質問は 1〜200 文字です）。' });
  }
});

const turns = Object.freeze(Array.from({ length: 4 }, (_, i) => Object.freeze({ message: `質問${i}`, reply: `答え${i}` })));
for (const [count, indexes] of [[0, []], [1, [0]], [3, [0, 1, 2]], [4, [1, 2, 3]]]) {
  test(`history for ${count} successful turns has only the latest complete pairs`, () => {
    const expected = indexes.flatMap((i) => [
      { role: 'user', text: `質問${i}` }, { role: 'model', text: `答え${i}` },
    ]);
    const successful = Object.freeze(turns.slice(0, count));
    assert.deepEqual(buildHistory(successful), expected);
    assert.deepEqual(JSON.parse(buildRequest('次の質問', successful)), { message: '次の質問', history: expected });
  });
}

test('the request body drops the oldest whole turn if the UTF-8 byte limit would be exceeded', () => {
  const message = '🍳'.repeat(200);
  const reply = '🍙'.repeat(1200);
  const successful = ['🥚', '🥬', '🥔'].map((food) => ({ message: food.repeat(200), reply }));
  assert.ok(Buffer.byteLength(JSON.stringify({ message, history: buildHistory(successful) })) > 16 * 1024);
  const body = buildRequest(message, successful);
  assert.ok(Buffer.byteLength(body) <= 16 * 1024);
  assert.deepEqual(JSON.parse(body), { message, history: buildHistory(successful.slice(1)) });
});

test('success requires a usable reply and valid usage values', () => {
  const response = { reply: '🍳'.repeat(1200), usage: { dailyLimit: 20, dailyRemaining: 0 } };
  assert.deepEqual(parseResponse(JSON.stringify(response), true), response);
  assert.deepEqual(parseResponse(JSON.stringify(response), false), { error: COMMUNICATION_ERROR });
  for (const bad of [
    { ...response, reply: '' }, { ...response, reply: '　' }, { ...response, reply: response.reply + '卵' },
    { reply: '回答' }, { ...response, usage: { dailyLimit: 20, dailyRemaining: -1 } },
    { ...response, usage: { dailyLimit: 20, dailyRemaining: 21 } },
    { ...response, usage: { dailyLimit: 20, dailyRemaining: '1' } },
  ]) {
    assert.deepEqual(parseResponse(JSON.stringify(bad), true), { error: COMMUNICATION_ERROR });
  }
});

test('the server error message is returned as-is', () => {
  const error = ' この操作は使えません。\n';
  const raw = JSON.stringify({ error: { code: 'method_not_allowed', message: error } });
  assert.deepEqual(parseResponse(raw, false), { error });
});

test('unreadable responses or missing error messages get the fixed communication message', () => {
  for (const raw of ['<p>エラー</p>', '{', 'null', '{}', '{"error":{"code":"ai_disabled"}}', '{"error":{"message":" "}}']) {
    assert.deepEqual(parseResponse(raw, false), { error: COMMUNICATION_ERROR });
  }
  assert.deepEqual(parseResponse('not json', true), { error: COMMUNICATION_ERROR });
});

test('reply formatting removes only pairs of asterisks', () => {
  assert.equal(formatReply('**卵**\n# *納豆*・***ご飯***'), '卵\n# *納豆*・*ご飯*');
  assert.equal(formatReply('料理です。'), '料理です。');
});

test('remaining usage includes the limit and displays zero', () => {
  assert.equal(formatRemaining({ dailyLimit: 20, dailyRemaining: 0 }), '今日はあと 0 回（1 日 20 回まで）');
  assert.equal(formatRemaining({ dailyLimit: 40, dailyRemaining: 39 }), '今日はあと 39 回（1 日 40 回まで）');
});
