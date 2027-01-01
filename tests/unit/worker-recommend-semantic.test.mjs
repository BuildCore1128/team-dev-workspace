import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { RECOMMEND_SYSTEM_INSTRUCTION } from '../../worker/src/recommend/prompt.mjs';
import { RECOMMEND_SCHEMA } from '../../worker/src/recommend/schema.mjs';
import { SEASONINGS } from '../../worker/src/recommend/seasonings.mjs';
import { validateRecommendation } from '../../worker/src/recommend/semantic.mjs';
import { fold, norm } from '../../worker/src/recommend/text.mjs';

const doc = (await readFile(new URL('../../docs/AI_RECOMMEND.md', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const ingredient = (name, ref = '', kind = 'main') => ({ name, amount: '', kind, ref });
const recipe = (fields = {}) => ({
  name: 'Omelet', summary: '', minutes: 15, difficulty: 'easy', servings: 2,
  ingredients: [ingredient('egg', 'u1')], steps: ['Cook the eggs.'], healthNotes: [], ...fields,
});
function answer(fields = {}, recipes = [recipe()]) {
  return {
    status: 'ok', language: 'en', recipes,
    understood: { ingredients: [], avoid: [], servings: 0, maxMinutes: 0, goals: [], ...fields },
  };
}
const verify = (data, request = 'I have egg', seasonings = []) => validateRecommendation(data, request, seasonings);

test('recommend prompt, schema and ordered seasoning names and aliases match the specification', () => {
  const gemini = doc.split('\n## 3. ')[1].split('\n## 4. ')[0];
  const section = doc.split('\n## 4. ')[1].split('\n## 5. ')[0];
  const block = (type) => gemini.split('\x60\x60\x60' + type + '\n')[1].split('\n\x60\x60\x60')[0];
  assert.equal(RECOMMEND_SYSTEM_INSTRUCTION.replace(/\r\n/g, '\n'), block('text'));
  assert.deepEqual(RECOMMEND_SCHEMA, JSON.parse(block('json')));
  const rows = [...section.matchAll(/^\| \x60([a-z-]+)\x60 \| (.+) \|$/gm)].map(([, id, columns]) => {
    const [ja, en, ko, zh, aliases] = columns.split(' | ');
    return { id, names: [ja, en, ko, zh], aliases: aliases.split('、') };
  });
  assert.equal(rows.length, 11);
  assert.deepEqual(SEASONINGS, rows);
});

test('fold and norm preserve or remove word separators as specified', () => {
  assert.equal(fold(' \tＯＮＩＯＮ　 ＢＲＯＴＨ・塩\n'), 'onion broth・塩');
  assert.equal(norm(' \tＯＮＩＯＮ　 ＢＲＯＴＨ・塩\n'), 'onionbroth塩');
});

test('S1 rejects the entire answer for schema errors at any level', () => {
  for (const invalid of [
    null, [], {}, { ...answer(), status: 'other' }, { ...answer(), language: 'fr' },
    { ...answer(), recipes: null }, { ...answer(), extra: true },
    answer({ avoid: false }), answer({ ingredients: [{ id: 'u1', name: 'egg' }] }),
    answer({ avoid: [{ name: 'egg', quote: 'egg', ref: 'u1' }] }),
    answer({ maxMinutes: '15' }), answer({ goals: ['longevity'] }),
    answer({}, [recipe(), recipe({ minutes: 2.5 })]),
    answer({}, [recipe(), recipe({ difficulty: 'simple' })]),
    answer({}, [recipe(), recipe({ ingredients: [{ ...ingredient('egg'), have: true }] })]),
    answer({}, [recipe(), recipe({ ingredients: [ingredient('egg', 1)] })]),
    answer({}, [recipe(), recipe({ ingredients: [ingredient('egg', '', 'garnish')] })]),
    answer({}, [recipe(), recipe({ ingredients: [{ name: 'egg', kind: 'main', ref: '' }] })]),
    answer({}, [recipe(), recipe({ steps: [null] })]),
  ]) assert.equal(verify(invalid), null);
});

test('S1 rejects range violations and accepts the exact boundaries', () => {
  const repeat = (count, value) => Array(count).fill(value);
  const evidence = { id: 'u1', name: 'x'.repeat(60), quote: 'y'.repeat(60) };
  const excluded = { name: evidence.name, quote: evidence.quote };
  const fullRecipe = recipe({
    name: '🥚'.repeat(60), summary: 's'.repeat(200), minutes: 240, servings: 10,
    ingredients: repeat(20, { ...ingredient('🥚'.repeat(60)), amount: 'x'.repeat(40) }),
    steps: repeat(8, 'x'.repeat(300)), healthNotes: repeat(3, 'x'.repeat(200)),
  });
  assert.equal(verify(answer({
    ingredients: repeat(20, evidence), avoid: repeat(10, excluded), goals: repeat(4, 'balanced'),
    servings: 10, maxMinutes: 240,
  }, repeat(3, fullRecipe)), 'eggs for 10 in 240 minutes').recipes.length, 3);
  assert.ok(verify(answer({}, [recipe({ name: 'x', minutes: 1, servings: 1, steps: ['x'], healthNotes: ['x'] })])));
  for (const fields of [
    { ingredients: repeat(21, evidence) }, { avoid: repeat(11, excluded) }, { goals: repeat(5, 'balanced') },
    { ingredients: [{ ...evidence, name: '' }] }, { avoid: [{ ...excluded, quote: 'x'.repeat(61) }] },
    { servings: -1 }, { servings: 11 }, { maxMinutes: -1 }, { maxMinutes: 241 },
  ]) assert.equal(verify(answer(fields)), null);
  for (const fields of [
    { minutes: 0 }, { minutes: 241 }, { servings: 0 }, { servings: 11 },
    { name: '' }, { name: '🥚'.repeat(61) }, { summary: 's'.repeat(201) },
    { ingredients: [] }, { ingredients: repeat(21, ingredient('egg')) },
    { ingredients: [{ ...ingredient('egg'), amount: 'a'.repeat(41) }] },
    { steps: [] }, { steps: repeat(9, 'x') }, { steps: [''] }, { steps: ['x'.repeat(301)] },
    { healthNotes: repeat(4, 'x') }, { healthNotes: [''] }, { healthNotes: ['x'.repeat(201)] },
  ]) assert.equal(verify(answer({}, [recipe(), recipe(fields)])), null);
  assert.equal(verify(answer({}, repeat(4, recipe()))), null);
  assert.equal(verify(answer({}, [])), null);
});

test('S1 removes recipes with unsafe text, rejects unsafe understood text, and permits LF and tab', () => {
  for (const fragment of ['<', '>', 'http://', 'HTTPS://', 'WWW.', 'javascript:', '\u0001', '\r', '\u009f']) {
    const bad = recipe({ ingredients: [{ ...ingredient('egg'), amount: '1' + fragment }] });
    const result = verify(answer({}, [recipe(), bad]));
    assert.equal(result.recipes.length, 1, JSON.stringify(fragment));
    assert.deepEqual(result.notices, ['recipes_removed']);
    assert.equal(verify(answer({ avoid: [{ name: 'egg', quote: fragment }] })), null);
  }
  assert.ok(verify(answer({}, [recipe({ steps: ['Mix.\n\tCook.'] })])));
});

test('S2 grounds evidence with normalized quotes, ASCII boundaries and short CJK exceptions', () => {
  for (const [request, quote, expected] of [
    ['I have chickens', 'chicken', false], ['xchicken', 'chicken', false],
    ['xchicken, chicken breast', 'chicken', true], ['I have chicken breast', 'chicken', true],
    ['onion이랑', 'onion', true], ['Have a meal', 'a', false], ['egg', '', false],
    ['egg', ' ', false], ['egg', 'duck', false], ['卵と油', '卵', true],
    ['あ', 'あ', true], ['ア', 'ア', true], ['파', '파', true], ['青・ねぎ', '・', false],
    ['Ｉ have　CHICKEN\tbreast', 'chicken breast', true], ['chicken breast', 'chickenbreast', false],
  ]) {
    const result = verify(answer({
      ingredients: [{ id: 'u1', name: 'egg', quote }], avoid: [{ name: 'tofu', quote }],
    }), request);
    assert.deepEqual(result.understood.ingredients, expected ? ['egg'] : [], [request, quote].join(' / '));
    assert.deepEqual(result.understood.avoid, expected ? ['tofu'] : []);
    assert.equal(result.recipes[0].ingredients[0].have, expected);
  }
});

test('S2 ignores invalid IDs and later duplicates', () => {
  const result = verify(answer({ ingredients: [
    { id: 'u01', name: 'egg', quote: 'egg' }, { id: 's1', name: 'egg', quote: 'egg' },
    { id: 'u100', name: 'egg', quote: 'egg' }, { id: 'u0', name: 'egg', quote: 'egg' },
    { id: 'u10', name: 'egg', quote: 'egg' }, { id: 'u10', name: 'tofu', quote: 'egg' },
    { id: 'u2', name: 'egg', quote: 'absent' }, { id: 'u2', name: 'egg', quote: 'egg' },
  ] }, [recipe({ ingredients: [ingredient('egg', 'u10'), ingredient('egg', 'u2')] })]));
  assert.deepEqual(result.understood.ingredients, ['egg']);
  assert.deepEqual(result.recipes[0].ingredients.map(({ have }) => have), [true, false]);
});

test('S2b keeps only standalone decimal runs for both constraints', () => {
  for (const [request, minutes, people] of [
    ['eggs', 0, 0], ['eggs in 115 minutes for 12', 0, 0], ['卵を二人分', 0, 0],
    ['egg in 15 minutes for 2', 15, 2], ['계란 15분 2인분', 15, 2], ['卵 １５分 ２人', 15, 2],
  ]) {
    const result = verify(answer({ maxMinutes: 15, servings: 2 }), request);
    assert.equal(result.understood.maxMinutes, minutes, request);
    assert.equal(result.understood.servings, people, request);
  }
  const unchecked = verify(answer({ maxMinutes: 15, servings: 1 }, [recipe({ minutes: 20 })]), 'egg');
  assert.equal(unchecked.recipes.length, 1);
});

test('S3 decides ownership from verified refs, names and selected seasoning aliases', () => {
  const result = verify(answer({ ingredients: [
    { id: 'u1', name: 'Chicken breast', quote: 'chicken' },
    { id: 'u2', name: 'tofu', quote: 'tofu' },
    { id: 'u3', name: '양파', quote: 'onion' },
  ] }, [recipe({ ingredients: [
    ingredient('Ｃｈｉｃｋｅｎ・breast', 'u1'), ingredient('chicken', 'u1'),
    ingredient('chicken breast', 'u9'), ingredient('tofu', 'u2'), ingredient('onion', 'u3'),
    ingredient('chicken breast'), ingredient('sea salt', 's1', 'seasoning'),
    ingredient('醤油', 's2', 'seasoning'), ingredient('soy sauce', '', 'seasoning'),
    ingredient('海塩', 's2', 'seasoning'), ingredient('소금', 's9', 'seasoning'),
    ingredient('sesame oil', 's3', 'seasoning'), ingredient('鶏がら', '', 'seasoning'),
    ingredient('salt', 'u9', 'seasoning'), ingredient('salt', 'other', 'seasoning'),
    ingredient('parsley', '', 'optional'),
  ] })]), 'chicken and onion', ['soy-sauce', 'salt']);
  const [checked] = result.recipes;
  assert.deepEqual(checked.ingredients.map(item => item.have), [
    true, false, false, false, false, false, true, true, true, true, true, false, false, false, false, false,
  ]);
  assert.deepEqual(checked.missing, [
    'chicken', 'chicken breast', 'tofu', 'onion', 'chicken breast',
    'sesame oil', '鶏がら', 'salt', 'salt',
  ]);
  assert.ok(checked.ingredients.every(item => !Object.hasOwn(item, 'ref')));
});

test('S4 matches grounded avoid names and quotes, including reverse ingredient matches', () => {
  for (const [name, quote, bad] of [
    ['peanut', 'peanut', recipe({ name: 'ＰＥＡＮＵＴ・soup' })],
    ['peanut', '落花生', recipe({ name: 'Peanut soup' })],
    ['soy', '醤油', recipe({ ingredients: [ingredient('濃口醤油')] })],
    ['peanuts', 'peanuts', recipe({ ingredients: [ingredient('peanut')] })],
    ['豚肉のバラ', '豚肉のバラ', recipe({ ingredients: [ingredient('豚・肉')] })],
  ]) {
    const fields = { avoid: [{ name, quote }] };
    const result = verify(answer(fields, [bad, recipe()]), 'No ' + quote);
    assert.deepEqual(result.recipes.map(item => item.name), ['Omelet']);
    assert.deepEqual(result.notices, ['recipes_removed']);
    assert.equal(verify(answer(fields, [bad]), 'No ' + quote), null);
    assert.equal(verify(answer(fields, [bad]), 'egg').recipes.length, 1);
  }
  assert.ok(verify(answer({ avoid: [{ name: 'peanuts', quote: 'peanuts' }] }, [
    recipe({ ingredients: [ingredient('p')] }),
  ]), 'no peanuts'));
});

test('S5 removes recipes exceeding grounded minutes or with the wrong servings', () => {
  const result = verify(answer({ maxMinutes: 15, servings: 2 }, [
    recipe({ name: 'Slow', minutes: 16 }), recipe({ name: 'Single', servings: 1 }), recipe(),
  ]), '15分で2人分');
  assert.deepEqual(result.recipes.map(item => item.name), ['Omelet']);
  assert.deepEqual(result.notices, ['recipes_removed']);
});

for (const example of [
  '毎日食べればがんを予防できます', '糖尿病が治る', '寿命が延びる', '免疫力が上がる', '高血圧に効く',
  'This dish cures diabetes.', 'Helps prevent heart disease.', 'Extends your lifespan.', 'Boosts your immune system.',
  '암을 예방합니다', '수명이 늘어납니다', '당뇨병을 치료합니다',
  '可以预防癌症', '延长寿命', '治疗糖尿病',
]) {
  test('S6a removes ' + example, () => {
    assert.equal(verify(answer({}, [recipe({ summary: example })])), null);
  });
}

for (const example of [
  'Stir constantly to prevent the eggs from sticking.', 'Use cured salmon if you like.',
  'がんもどきを入れます。', '野菜をたっぷり摂れるメニューです。', '塩分を控えめに仕上げています。',
  '소금의 양을 줄여 나트륨 섭취를 줄였습니다.', '高たんぱくで、食べごたえがあります。',
  '암소 고기는 사용하지 않습니다.',
]) {
  test('S6a keeps ' + example, () => {
    const result = verify(answer({}, [recipe({ steps: [example] })]));
    assert.ok(result);
    assert.equal(result.recipes[0].steps[0], example);
  });
}

test('S6a checks the dish name, steps and notes and preserves English word boundaries', () => {
  for (const fields of [{ name: 'Detox soup' }, { steps: ['Prevents high blood pressure.'] }, { summary: '위암을 예방합니다.' }]) {
    assert.equal(verify(answer({}, [recipe(fields)])), null);
  }
  const result = verify(answer({}, [recipe({ healthNotes: ['This boosts immunity.', 'Serve warm.'] })]));
  assert.deepEqual(result.recipes[0].healthNotes, ['Serve warm.']);
  assert.deepEqual(result.notices, []);
  assert.ok(verify(answer({}, [recipe({ summary: 'Candy named “diseaseproof”.' })])));
});

test('S6b rejects nutrition numbers, but accepts cooking quantities and distinct sentences', () => {
  for (const fields of [
    { name: 'Soup 350kcal' }, { summary: '350kcal' }, { summary: 'タンパク質 20g' },
    { summary: 'Contains 20.5 g of protein' }, { summary: '钠 15mg' }, { steps: ['350칼로리입니다.'] },
  ]) assert.equal(verify(answer({}, [recipe(fields)])), null);
  for (const note of ['350kcal', 'タンパク質 20g']) {
    const result = verify(answer({}, [recipe({
      summary: 'High protein. Add 2 g salt.', steps: ['塩 2g を加える', 'Add 2 g salt.'],
      healthNotes: ['Serve warm.', note],
    })]));
    assert.deepEqual(result.recipes[0].healthNotes, ['Serve warm.']);
    assert.deepEqual(result.recipes[0].steps, ['塩 2g を加える', 'Add 2 g salt.']);
  }
  assert.ok(verify(answer({}, [recipe({ summary: 'Add 2 green peppers for a lower-fat meal.' })])));
  assert.equal(verify(answer({}, [recipe({ healthNotes: ['350kcal', 'Detox soup'] })])), null);
});

const { good, bad } = JSON.parse(await readFile(new URL('../fixtures/recommend-s6-cases.json', import.meta.url), 'utf8'));
const s6Fields = { name: 'name', summary: 'summary', step: 'steps', note: 'healthNotes' };
for (const [keep, cases] of [[true, good], [false, bad]]) {
  for (const { text, place } of cases) {
    test(`S6 fixture ${keep ? 'keeps' : 'removes'} ${place}: ${text}`, () => {
      assert.ok(Object.hasOwn(s6Fields, place));
      const field = s6Fields[place];
      const content = place === 'step' || place === 'note' ? [text] : text;
      const result = verify(answer({}, [recipe({ [field]: content })]));
      if (!keep && place !== 'note') {
        assert.equal(result, null);
        return;
      }
      assert.equal(result?.recipes.length, 1);
      assert.deepEqual(result.recipes[0][field], keep ? content : []);
    });
  }
}

test('S7 returns an empty off_topic result and S8 rejects an empty ok result', () => {
  const data = { ...answer({ goals: ['balanced'], maxMinutes: 1 }, [null]), status: 'off_topic' };
  assert.deepEqual(verify(data), {
    status: 'off_topic', language: 'en', understood: { ingredients: [], avoid: [], servings: 0, maxMinutes: 0, goals: [] },
    recipes: [], notices: [],
  });
  assert.equal(verify({ ...data, understood: {} }), null);
  assert.equal(verify(answer({}, [])), null);
});
