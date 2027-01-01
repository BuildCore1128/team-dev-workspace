'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DIFFICULTIES, GOALS, validateRequest, buildRequest, cacheKey, createCache, validResponse, missingIngredients, fallbackFor,
} = require('../../recommend/recommend-core.js');

test('requests are trimmed, required, and limited to 200 code points', () => {
  for (const empty of ['', ' \t　\n', null]) assert.ok(validateRequest(empty).error);
  for (const character of ['卵', '🍳']) {
    const request = character.repeat(200);
    assert.deepEqual(validateRequest(`　${request} `), { request });
    assert.deepEqual(validateRequest(request + character), { error: 'AI で探せるのは 200 文字までです' });
  }
  assert.deepEqual(validateRequest('卵\n\t納豆'), { request: '卵\n\t納豆' });
  for (const character of ['\0', '\r', '\u007f', '\u0085']) assert.ok(validateRequest(`卵${character}納豆`).error);
});

test('the request only contains the text and deduplicated, allowed settings IDs', () => {
  const request = '豆腐＆卵';
  const seasonings = ['salt', 'oil', 'soy-sauce', 'miso', 'ketchup', 'sugar', 'pepper', 'mirin', 'sesame-oil', 'chicken-stock', 'dashi'];
  const genres = ['korean', 'chinese', 'japanese', 'western'];
  assert.deepEqual(buildRequest(request, [...seasonings, 'unknown', 'salt'], [...genres, 'other', 'western']),
    { request, seasonings, genres });
});

test('the cache key normalizes width, case, whitespace, middle dots and settings order', () => {
  const body = Object.freeze({ request: ' ＴＯＦＵ ・ 卵\t', seasonings: Object.freeze(['salt', 'oil']), genres: Object.freeze(['western', 'japanese']) });
  const equivalent = { request: 'tofu卵', seasonings: ['oil', 'salt'], genres: ['japanese', 'western'] };
  assert.equal(cacheKey(body), cacheKey(equivalent));
  assert.notEqual(cacheKey(body), cacheKey({ ...equivalent, request: 'tofu豆' }));
  assert.notEqual(cacheKey(body), cacheKey({ ...equivalent, seasonings: ['oil'] }));
  assert.notEqual(cacheKey(body), cacheKey({ ...equivalent, genres: ['japanese'] }));
});

test('a cache entry returns its value until the exact ten-minute expiration', () => {
  const cache = createCache();
  const entry = { status: 'ok' };
  const now = 12345;
  assert.equal(cache.get('unknown', now), undefined);
  for (const elapsed of [600_000, 600_001]) {
    cache.set('request', entry, now);
    assert.equal(cache.get('request', now + 599_999), entry);
    assert.equal(cache.get('request', now + elapsed), undefined);
  }
  assert.equal(createCache().get('request', now), undefined);
});

test('the twenty-first entry evicts the oldest even when that entry was read recently', () => {
  const cache = createCache();
  for (let i = 0; i < 20; i += 1) cache.set(`request ${i}`, i, i);
  assert.equal(cache.get('request 0', 20), 0);
  cache.set('request 20', 20, 20);
  assert.equal(cache.get('request 0', 20), undefined);
  for (let i = 1; i <= 20; i += 1) assert.equal(cache.get(`request ${i}`, 20), i);
});

function response() {
  return {
    status: 'ok', language: 'ko',
    understood: { ingredients: ['토마토'], avoid: ['돼지고기'], servings: 2, maxMinutes: 15, goals: ['more_vegetables'] },
    recipes: [{
      name: '토마토 볶음', summary: '', minutes: 15, difficulty: 'easy', servings: 2,
      ingredients: [
        { name: '토마토', amount: '2개', kind: 'main', have: true },
        { name: '양파', amount: '1개', kind: 'main', have: false },
        { name: '올리브유', amount: '1큰술', kind: 'seasoning', have: false },
        { name: '후추', amount: '', kind: 'optional', have: false },
      ],
      missing: ['양파', '올리브유'], steps: ['볶습니다.'], healthNotes: ['채소를 듬뿍 넣습니다.'],
    }],
    notices: ['recipes_removed'],
    usage: { dailyLimit: 20, dailyRemaining: 0 },
    meta: { provider: 'gemini', model: 'gemini-3.5-flash-lite', inputTokens: 0, outputTokens: 693 },
  };
}

const emptyUnderstood = { ingredients: [], avoid: [], servings: 0, maxMinutes: 0, goals: [] };

test('valid Worker results include 1–3 recipes and support limits in code points', () => {
  const data = response();
  const recipe = data.recipes[0];
  assert.equal(validResponse(data), true);
  assert.deepEqual(missingIngredients(recipe.ingredients), recipe.missing);
  recipe.name = '🍳'.repeat(60);
  recipe.summary = 'a'.repeat(200);
  recipe.steps[0] = 'a'.repeat(300);
  recipe.minutes = 240;
  recipe.servings = 10;
  data.recipes.push(recipe, recipe);
  assert.equal(validResponse(data), true);
  assert.equal(validResponse({ ...data, status: 'off_topic', recipes: [], understood: emptyUnderstood }), true);
});

test('response fields, nested shapes, enumerations, and usage must match the contract', () => {
  for (const value of [null, [], 'ok', {}, { ...response(), status: 'bad' }, { ...response(), language: 'fr' }]) {
    assert.equal(validResponse(value), false);
  }
  for (const [field, update] of [
    ['top-level missing', (d) => delete d.meta],
    ['top-level extra', (d) => { d.history = []; }],
    ['understood missing', (d) => delete d.understood.avoid],
    ['understood extra', (d) => { d.understood.quote = '卵'; }],
    ['understood name type', (d) => { d.understood.ingredients = [{ name: '卵' }]; }],
    ['goal enumeration', (d) => { d.understood.goals = ['constructor']; }],
    ['recipe types', (d) => { d.recipes = [null]; }],
    ['recipe missing', (d) => delete d.recipes[0].summary],
    ['recipe extra', (d) => { d.recipes[0].calories = 10; }],
    ['ingredient extra', (d) => { d.recipes[0].ingredients[0].ref = 'u1'; }],
    ['ingredient missing', (d) => delete d.recipes[0].ingredients[0].have],
    ['have type', (d) => { d.recipes[0].ingredients[0].have = 'true'; }],
    ['kind enumeration', (d) => { d.recipes[0].ingredients[0].kind = 'other'; }],
    ['difficulty enumeration', (d) => { d.recipes[0].difficulty = 'constructor'; }],
    ['step type', (d) => { d.recipes[0].steps = [2]; }],
    ['notice enumeration', (d) => { d.notices = ['other']; }],
    ['usage type', (d) => { d.usage.dailyLimit = '20'; }],
    ['usage range', (d) => { d.usage.dailyRemaining = 21; }],
    ['usage extra', (d) => { d.usage.extra = 0; }],
    ['provider', (d) => { d.meta.provider = 'other'; }],
    ['model type', (d) => { d.meta.model = null; }],
    ['token type', (d) => { d.meta.inputTokens = 1.5; }],
    ['token range', (d) => { d.meta.outputTokens = -1; }],
  ]) {
    const data = response();
    update(data);
    assert.equal(validResponse(data), false, field);
  }
});

test('response lists, text and integers enforce the S1 ranges', () => {
  const list = (length, value) => Array(length).fill(value);
  for (const [field, badValues] of Object.entries({
    ingredients: [list(21, '卵'), ['卵'.repeat(61)]], avoid: [list(11, '卵'), ['']],
    goals: [list(5, 'balanced')], servings: [-1, 11], maxMinutes: [241],
  })) {
    for (const value of badValues) {
      const data = response();
      data.understood[field] = value;
      assert.equal(validResponse(data), false, `understood.${field}`);
    }
  }
  const data = response();
  const [recipe] = data.recipes;
  for (const recipes of [[], list(4, recipe)]) assert.equal(validResponse({ ...data, recipes }), false);
  for (const [field, badValues] of Object.entries({
    name: ['', '🍳'.repeat(61)], summary: ['卵'.repeat(201), '卵\u0001'], minutes: [0, 241, 1.5], servings: [0, 11],
    ingredients: [[], list(21, recipe.ingredients[0]), [{ ...recipe.ingredients[0], amount: 'a'.repeat(41) }]],
    steps: [[], list(9, '卵'), [''], ['卵'.repeat(301)]], healthNotes: [list(4, '卵'), [''], ['卵'.repeat(201)]],
  })) {
    for (const value of badValues) assert.equal(validResponse({ ...data, recipes: [{ ...recipe, [field]: value }] }), false, field);
  }
});

test('missing must match every absent required ingredient in order', () => {
  const data = response();
  for (const missing of [[], ['올리브유', '양파'], ['양파', '후추'], ['양파', '올리브유', '후추'], ['양파', '토마토'], '양파']) {
    data.recipes[0].missing = missing;
    assert.equal(validResponse(data), false);
  }
});

test('off-topic responses require empty recipes and empty understood conditions', () => {
  const data = { ...response(), status: 'off_topic', understood: emptyUnderstood };
  assert.equal(validResponse(data), false);
  data.recipes = [];
  for (const understood of [{ ingredients: ['卵'] }, { avoid: ['卵'] }, { servings: 1 }, { maxMinutes: 1 }, { goals: ['balanced'] }]) {
    assert.equal(validResponse({ ...data, understood: { ...emptyUnderstood, ...understood } }), false);
  }
});

test('all fallback messages and blocking durations match §6', () => {
  const cases = [
    [['region_not_supported', 'ai_disabled', 'ai_not_configured', 'not_found'],
      'この環境では AI 検索が使えないため、いつもの検索結果を表示しています。', Infinity],
    [['daily_limit', 'service_daily_limit'],
      '今日の AI 検索の回数の上限に達したため、いつもの検索結果を表示しています。', Infinity],
    [['rate_limited'], '続けて送りすぎです。少し待つと AI 検索が使えます。いつもの検索結果を表示しています。', 60_000],
    [['origin_not_allowed', 'invalid_request', 'payload_too_large', 'unsupported_media_type', 'method_not_allowed'],
      'AI 検索を使えませんでした。いつもの検索結果を表示しています。', 0],
    [['service_busy', 'limiter_unavailable', 'ai_timeout', 'ai_unavailable', 'ai_no_answer', 'internal_error',
      undefined, 'invalid_response', 'unknown_code', 'constructor'],
    'AI がうまく答えられなかったため、いつもの検索結果を表示しています。もう一度押すと、AI で探し直します。', 0],
  ];
  for (const [codes, message, blockMs] of cases) {
    for (const code of codes) assert.deepEqual(fallbackFor(code), { message, blockMs }, code);
  }
  assert.equal(fallbackFor('rate_limited', 12).blockMs, 12_000);
  for (const invalid of [-1, '12', null, Infinity, 1.5]) assert.equal(fallbackFor('rate_limited', invalid).blockMs, 60_000);
  assert.equal(fallbackFor('service_busy', 12).blockMs, 0);
});

test('difficulty and health goal labels match §6', () => {
  assert.deepEqual(DIFFICULTIES, { easy: 'かんたん', normal: 'ふつう', hard: 'むずかしい' });
  assert.deepEqual(GOALS, {
    balanced: 'バランス', low_sodium: '塩分控えめ', high_protein: '高たんぱく', more_vegetables: '野菜多め',
    low_calorie: '低カロリー', low_sugar: '糖質控えめ', low_fat: '脂質控えめ',
  });
});
