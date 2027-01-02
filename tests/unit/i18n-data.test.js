'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { Script } = require('node:vm');
const { ITEMS, GENRES, RECIPES } = require('../../src/catalog.js');
const { ALLERGENS, PROFILE_GOALS } = require('../../profile/profile-core.js');
const messages = require('../../i18n/m-data.js');

const LANGUAGES = ['ja', 'en', 'ko', 'zh'];
const UNITS = ['個', '本', 'パック', '袋', '丁', '束'];
const expectedJa = Object.fromEntries([
  ...ITEMS.map(({ id, label }) => [`data.item.${id}`, label]),
  ...GENRES.map(({ id, label }) => [`data.genre.${id}`, label]),
  ...Object.entries(ALLERGENS).map(([id, { label }]) => [`data.allergen.${id}`, label]),
  ...Object.entries(PROFILE_GOALS).map(([id, label]) => [`data.goal.${id}`, label]),
  ...UNITS.map((unit) => [`data.unit.${unit}`, unit]),
]);
for (const { id, name, ingredients, steps } of RECIPES) {
  const key = `data.recipe.${id}`;
  expectedJa[`${key}.name`] = name;
  ingredients.forEach(({ id: itemId, amount, label }, index) => {
    expectedJa[`${key}.ing.${index}.amount`] = amount;
    if (itemId === undefined) expectedJa[`${key}.ing.${index}.label`] = label;
  });
  steps.forEach((step, index) => { expectedJa[`${key}.step.${index}`] = step; });
}

test('each language has exactly the catalog, profile and unit keys', () => {
  assert.deepEqual(Object.keys(messages).sort(), [...LANGUAGES].sort());
  const keys = Object.keys(expectedJa).sort();
  for (const lang of LANGUAGES) {
    assert.deepEqual(Object.keys(messages[lang]).sort(), keys, lang);
  }
});

test('Japanese values match the source labels, amounts and steps exactly', () => {
  assert.deepEqual(messages.ja, expectedJa);
});

test('keys have a data or unit namespace and values are plain non-empty text', () => {
  for (const lang of LANGUAGES) {
    for (const [key, value] of Object.entries(messages[lang])) {
      const context = `${lang} ${key}`;
      assert.match(key, /^(?:data|unit)\./, context);
      assert.equal(typeof value, 'string', context);
      assert.ok(value.trim(), context);
      assert.doesNotMatch(value, /[{}<>\p{Cc}]/u, context);
    }
  }
});

test('every translation preserves the Japanese numeric tokens in order', () => {
  const numbers = (text) => text.match(/\d+(?:[.,/]\d+)*/g) ?? [];
  for (const [key, value] of Object.entries(expectedJa)) {
    for (const lang of ['en', 'ko', 'zh']) {
      assert.deepEqual(numbers(messages[lang][key]), numbers(value), `${lang} ${key}`);
    }
  }
});

test('translated values use the expected scripts with no common traditional-only forms in zh', () => {
  const disallowed = {
    en: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}\p{Script=Hangul}ーｰ]/u,
    ko: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}ーｰ]/u,
    // 蛋など、簡体字でも使う字はこの一覧から外します。
    zh: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ーｰ裡裏爲為麼麽點麵鹽醬蔥雞豬飯湯蝦蕎帶腸頭鷄鍋鏟攪勻塊顆鬆熱溫達繼續鐘蓋開關後從側兩邊進轉灑瀝撈將調嚐輕單層並與讓葉藥漿燒捲壓餘濕滾]/u,
  };
  for (const [lang, pattern] of Object.entries(disallowed)) {
    for (const [key, value] of Object.entries(messages[lang])) {
      assert.doesNotMatch(value, pattern, `${lang} ${key}`);
    }
  }
});

test('pork and chicken steps retain 75 degrees Celsius and at least 1 minute', () => {
  const heating = {
    ja: /75℃.*1分以上/u,
    en: /75\s*(?:°C|℃).*(?:at least 1 minute\b|1 minute (?:or more|or longer)\b)/u,
    ko: /75\s*(?:°C|℃).*(?:1분 이상|최소 1분)/u,
    zh: /75\s*(?:摄氏度|°C|℃).*(?:至少1分钟|1分钟以上)/u,
  };
  for (const id of ['kr-pork-kimchi', 'jp-oyakodon']) {
    const key = `data.recipe.${id}.step.2`;
    for (const [lang, pattern] of Object.entries(heating)) {
      assert.match(messages[lang][key], pattern, `${lang} ${key}`);
    }
  }
});

test('the dictionary runs as a browser script with or without I18n', () => {
  const script = new Script(readFileSync(require.resolve('../../i18n/m-data.js'), 'utf8'));
  assert.doesNotThrow(() => script.runInNewContext({}));

  const registrations = [];
  script.runInNewContext({ I18n: { register: (value) => registrations.push(structuredClone(value)) } });
  assert.deepEqual(registrations, [messages]);
});
