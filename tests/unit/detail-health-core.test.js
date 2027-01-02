'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');
const { read, deepFreeze } = require('../helpers/load.js');
const { RECIPES } = require('../../src/catalog.js');
const nutrition = require('../../nutrition/nutrition-core.js');
const { ALLERGENS, emptyProfile } = require('../../profile/profile-core.js');
const { suggestSubstitutes, SUBSTITUTE_RULES } = require('../../substitute/substitute-core.js');
const { TARGET_GOALS, nutritionView, substituteView } = require('../../detail/detail-health-core.js');

const recipes = new Map(RECIPES.map((recipe) => [recipe.id, deepFreeze(structuredClone(recipe))]));
const pork = recipes.get('kr-pork-kimchi');
const napolitan = recipes.get('west-napolitan');
const { NUTRIENTS, ESTIMATE_NOTE, SOURCES } = nutrition;
const caveat = 'これは、決まった表から出した案です。商品の表示や、ご自身の条件をあらためて確認してください。';
const hint = '「条件」で、塩分控えめ・糖質控えめ・脂質控えめ・低カロリーのどれかを選ぶと、材料のくふうの案を出せます。';
const withheldText = (count) => `あなたの条件に合わない案${count}件は、表示していません。`;
const pieceText = (names) => `個数の材料（${names}）は、1個の重さの目安（米国の標準の大きさ）で計算しています。`;
const noNutrition = { state: 'none', rows: [], partial: '', piece: '', foodNotes: [], note: '', sources: [] };
const hidden = { state: 'hidden', goals: '', items: [], none: false, withheld: '', caveat: '', hint: '' };

const expectedNutrition = {
  'kr-pork-kimchi': [259, 18.9, 19.3, 4.4],
  'kr-kimchi-chahan': [397, 12.3, 5.8, 77.1],
  'kr-egg-soup': [71, 6.1, 5.1, 0.2],
  'cn-onion-egg-chahan': [392, 11.4, 5.7, 76.7],
  'cn-tomato-egg': [167, 13.1, 10.3, 6.2],
  'jp-oyakodon': [615, 30.8, 22.2, 76.9],
  'jp-tamagoyaki': [142, 12.2, 10.2, 0.4],
  'jp-tofu-miso-soup': null,
  'west-napolitan': [356, 13.2, 1.8, 75.4],
  'west-cheese-omelet': [236, 19, 18, 0.8],
};

test('all ten recipes preserve the one-serving values, notes and sources', () => {
  assert.equal(recipes.size, 10);
  for (const [id, recipe] of recipes) {
    const expected = expectedNutrition[id];
    const estimate = nutrition.estimateRecipe(recipe, 1);
    const view = nutritionView(recipe);
    if (expected === null) {
      assert.equal(estimate.total, null, id);
      assert.deepEqual(view, noNutrition, id);
      continue;
    }

    assert.deepEqual(NUTRIENTS.map(({ id }) => estimate.perServing[id]), expected, id);
    assert.equal(view.state, 'numbers', id);
    assert.deepEqual(view.rows, NUTRIENTS.map(({ label, unit }, i) => ({
      label, text: `${label}　${expected[i]} ${unit}`,
    })), id);
    assert.equal(Boolean(view.partial), !estimate.complete, id);
    assert.equal(Boolean(view.piece), estimate.hasPieceEstimate, id);
    assert.deepEqual(view.foodNotes, estimate.lines.filter(({ status, note }) => status !== 'unknown' && note)
      .map(({ name, note }) => `${name}：${note}`), id);
    assert.equal(view.note, ESTIMATE_NOTE, id);
    assert.deepEqual(view.sources, estimate.sources, id);
  }
});

test('the catalog examples show exact text, including material order and partial results', () => {
  const porkView = nutritionView(pork);
  assert.equal(porkView.partial, '');
  assert.equal(porkView.piece, '');
  assert.deepEqual(porkView.sources, [SOURCES.mext]);
  assert.match(porkView.foodNotes[0], /^豚肉：部位で大きく変わります/u);
  const eggView = nutritionView(recipes.get('jp-tamagoyaki'));
  assert.equal(eggView.piece, pieceText('卵'));
  assert.deepEqual(eggView.sources, [SOURCES.mext, SOURCES.usda]);
  assert.equal(nutritionView(recipes.get('jp-oyakodon')).piece, pieceText('卵、玉ねぎ'));
  const pastaView = nutritionView(napolitan);
  assert.equal(pastaView.partial, '計算に入れなかった材料（未確定）：ソーセージ。この数字は、計算に入れた材料だけの合計です。');
  assert.equal(pastaView.piece, pieceText('玉ねぎ'));
});

test('empty or malformed profiles show the hint and absent profiles hide the section', () => {
  for (const value of [null, undefined, 5, 'x', [], {}]) {
    assert.deepEqual(nutritionView(value), noNutrition);
    assert.doesNotThrow(() => substituteView(value, emptyProfile()));
    assert.deepEqual(substituteView(pork, value), value == null ? hidden : { ...hidden, state: 'hint', hint });
  }
  for (const goals of [[], ['balanced', 'high_protein', 'more_vegetables']]) {
    assert.deepEqual(substituteView(pork, { ...emptyProfile(), goals }), { ...hidden, state: 'hint', hint });
  }
});

test('target goals display in profile order and only compatible suggestions appear', () => {
  assert.deepEqual(TARGET_GOALS, ['low_sodium', 'low_sugar', 'low_fat', 'low_calorie']);
  assert.ok(Object.isFrozen(TARGET_GOALS));
  const sodium = deepFreeze({ ...emptyProfile(), goals: ['low_sodium'] });
  const view = substituteView(pork, sodium);
  assert.deepEqual(view, {
    state: 'list', goals: '選んだ目標：塩分控えめ',
    items: [{ text: 'しょうゆ → 減塩タイプのしょうゆ', note: '塩分が少ないタイプです。味を見ながら、少しずつ足してください。' }],
    none: false, withheld: '', caveat, hint: '',
  });
  const soyView = substituteView(pork, { ...sodium, allergens: ['soy'] });
  assert.deepEqual(soyView, { ...view, items: [], withheld: withheldText(1), caveat: '' });
  const avoid = deepFreeze({ ...emptyProfile(), goals: ['low_fat'], avoid: [{ name: '鶏肉', ingredientId: 'chicken' }] });
  const pastaView = substituteView(napolitan, avoid);
  assert.deepEqual(pastaView.items.map(({ text }) => text), ['油 → 油を少なめにする']);
  assert.equal(pastaView.withheld, withheldText(1));
  assert.equal(pastaView.caveat, caveat);
  assert.equal(substituteView(recipes.get('jp-tofu-miso-soup'), avoid).none, true);
  const mixed = { ...emptyProfile(), goals: ['low_fat', 'balanced', 'low_calorie', 'low_sodium'] };
  assert.equal(substituteView(pork, mixed).goals, '選んだ目標：塩分控えめ、低カロリー、脂質控えめ');
  assert.deepEqual(pork, RECIPES.find(({ id }) => id === pork.id));
  assert.deepEqual(avoid.avoid, [{ name: '鶏肉', ingredientId: 'chicken' }]);
});

test('substitutions preserve results across all recipe, allergen and goal combinations', () => {
  const rules = new Map(SUBSTITUTE_RULES.map((rule) => [rule.id, rule]));
  let cases = 0;
  for (const recipe of recipes.values()) {
    for (const allergen of Object.keys(ALLERGENS)) {
      for (const goal of TARGET_GOALS) {
        const profile = deepFreeze({ ...emptyProfile(), allergens: [allergen], goals: [goal] });
        const { suggestions, withheld } = suggestSubstitutes({ recipe, profile, goals: [goal] });
        const message = `${recipe.id} / ${allergen} / ${goal}`;
        const view = substituteView(recipe, profile);
        assert.equal(view.state, 'list', message);
        assert.deepEqual(view.items, suggestions.map(({ from, label, note, ruleId }) => {
          assert.ok(!rules.get(ruleId).allergens.includes(allergen), message);
          return { text: `${from.name} → ${label}`, note };
        }), message);
        assert.equal(view.withheld, withheld ? withheldText(withheld) : '', message);
        assert.equal(view.none, !suggestions.length && !withheld, message);
        assert.equal(view.caveat, suggestions.length ? caveat : '', message);
        cases += 1;
      }
    }
  }
  assert.equal(cases, recipes.size * Object.keys(ALLERGENS).length * TARGET_GOALS.length);
  assert.ok(cases >= 320);
});

test('passes only target goals to the substitute function and contains dependency failures', () => {
  const profile = deepFreeze({ ...emptyProfile(), goals: ['balanced', 'low_fat', 'unknown'] });
  let sent;
  const app = {
    ...require('../../profile/profile-core.js'),
    suggestSubstitutes(input) {
      sent = input;
      throw new Error('unavailable');
    },
  };
  const context = { RecipeApp: app };
  runInNewContext(read('detail/detail-health-core.js'), context);
  const core = context.DetailHealthCore;
  assert.deepEqual(structuredClone(core.substituteView(pork, profile)), hidden);
  assert.deepEqual(Array.from(sent.goals), ['low_fat']);
  assert.deepEqual(sent.profile, { ...profile, goals: ['balanced', 'low_fat'] });
  assert.deepEqual(structuredClone(core.nutritionView(pork)), noNutrition);
  app.estimateRecipe = () => { throw new Error('unavailable'); };
  assert.deepEqual(structuredClone(core.nutritionView(pork)), noNutrition);
  assert.deepEqual(profile.goals, ['balanced', 'low_fat', 'unknown']);
});

test('show rebuilds the details, including the caveat and freshly read conditions', () => {
  const createElement = (tag) => ({
    tag, dataset: {}, textContent: '', hidden: false, children: [],
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
  });
  const region = createElement('section');
  const document = { getElementById: (id) => id === 'detail-health' ? region : null, createElement };
  let profile = { ...emptyProfile(), goals: ['low_sodium'] };
  const window = { DetailHealthCore: { nutritionView, substituteView }, ProfileUI: { getProfile: () => profile } };
  runInNewContext(read('detail/detail-health.js'), { document, window });
  assert.deepEqual(Object.keys(window.DetailHealth), ['show']);
  const { show } = window.DetailHealth;
  const find = (id, node = region) => node.dataset.testid === id
    ? node : node.children.map((child) => find(id, child)).find(Boolean);

  show(pork);
  assert.equal(find('detail-substitute-caveat')?.textContent, caveat);
  assert.match(find('detail-substitute')?.textContent, /減塩タイプのしょうゆ/u);
  profile = { ...profile, allergens: ['soy'] };
  show(pork);
  assert.equal(find('detail-substitute'), undefined);
  assert.equal(find('detail-substitute-caveat'), undefined);
  assert.equal(find('detail-substitute-withheld')?.textContent, withheldText(1));
  assert.equal(region.children.length, 2);
  delete window.ProfileUI;
  show(recipes.get('jp-tofu-miso-soup'));
  assert.equal(find('detail-nutrient'), undefined);
  assert.equal(find('detail-nutrition-note'), undefined);
  assert.equal(find('detail-nutrition-none')?.textContent, '量が分かる材料がないため、栄養の目安は出せません。');
  assert.equal(find('detail-substitutes')?.hidden, true);
  for (const invalid of [null, [], { ingredients: [null] }]) {
    show(invalid);
    assert.equal(region.hidden, true);
    assert.deepEqual(region.children, []);
  }
});
