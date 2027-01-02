'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateFile, validImageSignature, resizeDimensions, validBase64, validResponse,
  candidateToPantry, fallbackFor, NO_FOOD_MESSAGE,
} = require('../../photo/photo-core.js');

test('the source file must declare a supported MIME type and fit the 10 MB limit', () => {
  for (const type of ['image/jpeg', 'image/png', 'image/webp']) {
    assert.equal(validateFile({ type, size: 10_000_000 }), null);
    assert.equal(validateFile({ type, size: 10_000_001 }), 'file_size');
  }
  for (const type of ['', 'image/jpg', 'image/gif', 'image/heic']) {
    assert.equal(validateFile({ type, size: 200 }), 'file_type');
  }
  for (const size of [0, -1, 1.5, '200', NaN, Infinity, Symbol()]) {
    assert.equal(validateFile({ type: 'image/jpeg', size }), 'image_unreadable');
  }
});

test('the JPEG, PNG and WebP signatures must match the declared format', () => {
  const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0);
  const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  const webp = Uint8Array.from('RIFF1234WEBP', (value) => value.charCodeAt(0));
  const gif = Uint8Array.from('GIF89a00', (value) => value.charCodeAt(0));
  for (const [type, bytes] of [['image/jpeg', jpeg], ['image/png', png], ['image/webp', webp]]) {
    assert.equal(validImageSignature(type, bytes), true);
    assert.equal(validImageSignature(type, bytes.slice(0, -1)), false);
    assert.equal(validImageSignature(type, gif), false);
  }
  assert.equal(validImageSignature('image/jpeg', png), false);
  assert.equal(validImageSignature('image/png', jpeg), false);
  assert.equal(validImageSignature('image/webp', Uint8Array.from('JUNK1234WEBP', (value) => value.charCodeAt(0))), false);
  assert.equal(validImageSignature('image/gif', gif), false);
});

test('resizing caps the long edge, retains the aspect ratio and never enlarges', () => {
  assert.deepEqual(resizeDimensions(4000, 3000), { width: 1280, height: 960 });
  assert.deepEqual(resizeDimensions(3000, 4000), { width: 960, height: 1280 });
  assert.deepEqual(resizeDimensions(3000, 3000), { width: 1280, height: 1280 });
  assert.deepEqual(resizeDimensions(1280, 960), { width: 1280, height: 960 });
  assert.deepEqual(resizeDimensions(640, 480), { width: 640, height: 480 });
  assert.deepEqual(resizeDimensions(4000, 1), { width: 1280, height: 1 });
  for (const size of [0, -1, 1.5, NaN, Infinity, '640']) {
    assert.equal(resizeDimensions(size, 480), null);
    assert.equal(resizeDimensions(640, size), null);
  }
});

test('base64 is nonempty, unbroken and at most 1,400,000 characters', () => {
  const limit = 'A'.repeat(1_400_000);
  assert.equal(validBase64(limit), true);
  assert.equal(validBase64(limit + 'AAAA'), false);
  for (const value of ['AA==', 'AAE=', '/+AA']) assert.equal(validBase64(value), true);
  for (const value of [null, '', 'AAA', 'AAA\n', 'AA A', 'AA_A', 'A===', 'A=AA']) {
    assert.equal(validBase64(value), false);
  }
});

function response() {
  return {
    status: 'ok', kind: 'receipt',
    candidates: [
      { id: 'c1', name: '卵 10個入', ingredientName: '卵', quantity: 10, unit: '個', confident: true, note: '' },
      { id: 'c2', name: 'ﾄﾏﾄ', ingredientName: 'トマト', quantity: null, unit: null, confident: false, note: '量は読み取れません' },
    ],
    ignored: 3, notices: [],
    usage: { dailyLimit: 20, dailyRemaining: 17 },
    meta: { provider: 'gemini', model: 'gemini-3.5-flash-lite', inputTokens: 1200, outputTokens: 240 },
  };
}

test('valid receipt and fridge responses include empty, uncertain and duplicate candidates', () => {
  const data = response();
  assert.equal(validResponse(data, 'receipt'), true);
  assert.equal(validResponse({ ...data, kind: 'fridge' }, 'fridge'), true);
  assert.equal(validResponse({ ...data, candidates: [] }), true);
  assert.equal(validResponse({ ...data, status: 'no_food', candidates: [] }), true);
  data.notices = ['candidates_removed', 'candidates_removed'];
  data.usage.dailyRemaining = 0;
  data.meta.inputTokens = data.meta.outputTokens = 0;
  data.ignored = 0;
  data.candidates = Array.from({ length: 40 }, (_, index) => ({
    ...data.candidates[0], id: `c${index + 1}`, name: '🍅'.repeat(60), ingredientName: '🍅'.repeat(40),
    quantity: 1_000_000, unit: 'g', note: '🍅'.repeat(80),
  }));
  assert.equal(validResponse(data), true);
  for (const unit of ['g', 'kg', 'ml', 'L', '個', '本', 'パック', '袋', '丁', '束']) {
    data.candidates[0] = { ...data.candidates[0], quantity: 0.5, unit };
    assert.equal(validResponse(data), true, unit);
  }
});

test('a malformed response is rejected before any candidate can be used', () => {
  for (const value of [null, [], 'ok', {}]) assert.equal(validResponse(value), false);
  assert.equal(validResponse(response(), 'fridge'), false);
  for (const [label, change] of [
    ['unknown status', (data) => { data.status = 'other'; }],
    ['unknown kind', (data) => { data.kind = 'other'; }],
    ['no_food with candidates', (data) => { data.status = 'no_food'; }],
    ['41 candidates', (data) => {
      data.candidates = Array.from({ length: 41 }, (_, index) => ({ ...data.candidates[0], id: `c${index + 1}` }));
    }],
    ['non-array candidates', (data) => { data.candidates = {}; }],
    ['sparse candidates', (data) => { delete data.candidates[1]; }],
    ['missing response key', (data) => { delete data.kind; }],
    ['extra response key', (data) => { data.receipt = []; }],
    ['negative ignored', (data) => { data.ignored = -1; }],
    ['fractional ignored', (data) => { data.ignored = 0.5; }],
    ['unknown notice', (data) => { data.notices = ['other']; }],
    ['mixed notices', (data) => { data.notices = ['candidates_removed', 'other']; }],
    ['non-array notices', (data) => { data.notices = 'candidates_removed'; }],
    ['extra usage key', (data) => { data.usage.extra = 0; }],
    ['missing usage key', (data) => { delete data.usage.dailyLimit; }],
    ['dailyLimit type', (data) => { data.usage.dailyLimit = '20'; }],
    ['dailyLimit zero', (data) => { data.usage = { dailyLimit: 0, dailyRemaining: 0 }; }],
    ['dailyRemaining too high', (data) => { data.usage.dailyRemaining = 21; }],
    ['dailyRemaining too low', (data) => { data.usage.dailyRemaining = -1; }],
    ['dailyRemaining fractional', (data) => { data.usage.dailyRemaining = 1.5; }],
    ['extra meta key', (data) => { data.meta.extra = 'text'; }],
    ['missing meta key', (data) => { delete data.meta.model; }],
    ['unknown provider', (data) => { data.meta.provider = 'other'; }],
    ['empty model', (data) => { data.meta.model = ''; }],
    ['invalid model type', (data) => { data.meta.model = 42; }],
    ['invalid model characters', (data) => { data.meta.model = 'gemini\n'; }],
    ['negative input tokens', (data) => { data.meta.inputTokens = -1; }],
    ['fractional input tokens', (data) => { data.meta.inputTokens = 1.5; }],
    ['negative output tokens', (data) => { data.meta.outputTokens = -1; }],
    ['fractional output tokens', (data) => { data.meta.outputTokens = 1.5; }],
  ]) {
    const data = response();
    change(data);
    assert.equal(validResponse(data), false, label);
  }
});

test('candidates enforce exact fields, consecutive IDs, text and quantity limits', () => {
  for (const [key, invalidValues] of Object.entries({
    id: ['c0', 'c01', 'c2', 1],
    name: ['', '🍅'.repeat(61), '牛乳\0', 2],
    ingredientName: ['', '🍅'.repeat(41), '牛乳\n', 2],
    quantity: ['10', 0, -1, 1_000_001, Infinity, NaN, null],
    unit: [null, 'l', 'ounce'],
    confident: ['true', 1, null],
    note: ['🍅'.repeat(81), 'メモ\t', 'メモ\u0085', null],
    price: [10],
  })) {
    for (const value of invalidValues) {
      const data = response();
      data.candidates[0][key] = value;
      assert.equal(validResponse(data), false, key);
    }
  }
  const data = response();
  data.candidates[1].id = 'c1';
  assert.equal(validResponse(data), false);
  data.candidates[1].id = 'c2';
  delete data.candidates[1].note;
  assert.equal(validResponse(data), false);
});

test('price and contact markers are rejected in every candidate text field after NFKC', () => {
  const disallowed = [
    '￥１００', '１００円', '＄５', '税込', '税抜', '小計', '合計', 'お釣り', 'お預かり',
    ['０００', '００００', '００００'].join('－'), '０'.repeat(13), '＠', 'ＨＴＴＰ：／／', '〒', '０'.repeat(3) + '－' + '０'.repeat(4),
  ];
  for (const mark of disallowed) {
    for (const field of ['name', 'ingredientName', 'note']) {
      const data = response();
      data.candidates[0][field] = `卵 ${mark}`;
      assert.equal(validResponse(data), false, field);
    }
  }
  for (const ingredientName of ['レジ袋', 'ビニール袋', '日用品', 'ポイント', '消費税', 'ビール', '薬', 'ＣＯＵＰＯＮ']) {
    const data = response();
    data.candidates[0].ingredientName = ingredientName;
    assert.equal(validResponse(data), false, ingredientName);
  }
  const data = response();
  data.candidates[0].name = '<img src=x onerror=alert(1)>';
  data.candidates[0].ingredientName = 'ビール酵母';
  assert.equal(validResponse(data), true);
});

test('pantry conversion uses the ingredient name and preserves unquantified and edited values', () => {
  const { candidates } = response();
  assert.deepEqual(candidateToPantry(candidates[0]), { name: '卵', quantity: 10, unit: '個' });
  assert.deepEqual(candidateToPantry(candidates[1]), { name: 'トマト', quantity: null, unit: null });
  assert.deepEqual(candidateToPantry({ ingredientName: '牛乳', quantity: '１.５', unit: 'L' }),
    { name: '牛乳', quantity: '１.５', unit: 'L' });
});

test('the local and Worker failure messages and retry durations match the photo specification', () => {
  for (const [codes, message, blockMs] of [
    [['file_type'], '写真は JPEG・PNG・WebP のいずれかにしてください。', 0],
    [['file_size'], '写真が大きすぎます（10 MB まで）。', 0],
    [['image_unreadable'], 'この写真は読み取れませんでした。別の写真でお試しください。', 0],
    [['region_not_supported', 'ai_disabled', 'ai_not_configured', 'not_found'],
      'この環境では、写真の読み取りが使えません。食材は手で登録できます。', Infinity],
    [['daily_limit', 'service_daily_limit'],
      '今日の AI の回数の上限に達しました。食材は手で登録できます。', Infinity],
    [['rate_limited'], '続けて送りすぎです。少し待ってから、もう一度お試しください。', 60_000],
    [['service_busy', 'limiter_unavailable', 'ai_timeout', 'ai_unavailable', 'ai_no_answer', 'internal_error',
      'origin_not_allowed', 'method_not_allowed', 'invalid_request', 'payload_too_large', 'unsupported_media_type',
      'invalid_response', 'unknown_code', undefined],
    '読み取れませんでした。もう一度お試しください。食材は手で登録できます。', 0],
  ]) {
    for (const code of codes) assert.deepEqual(fallbackFor(code), { message, blockMs }, code);
  }
  assert.equal(fallbackFor('rate_limited', 12).blockMs, 12_000);
  for (const value of [-1, '12', null, Infinity, 1.5]) assert.equal(fallbackFor('rate_limited', value).blockMs, 60_000);
  assert.equal(NO_FOOD_MESSAGE, '食材が見つかりませんでした。別の写真でお試しください。');
});
