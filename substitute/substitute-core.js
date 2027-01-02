(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../src/catalog.js'), require('../pantry/pantry-core.js'), require('../profile/profile-core.js'));
  } else {
    const app = root.RecipeApp || (root.RecipeApp = {});
    for (const [key, value] of Object.entries(factory(app, app, app))) {
      if (!Object.hasOwn(app, key)) app[key] = value;
    }
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (catalog, pantry, profileCore) {
  'use strict';

  const MAX_SUGGESTIONS = 6;
  const SUBSTITUTE_RULES = Object.freeze([
    {
      id: 'sub-soy-sauce-low-sodium', from: 'soy-sauce', goals: ['low_sodium'],
      label: '減塩タイプのしょうゆ', itemId: null, allergens: ['soy', 'wheat'],
      note: '塩分が少ないタイプです。味を見ながら、少しずつ足してください。',
    },
    {
      id: 'sub-miso-low-sodium', from: 'miso', goals: ['low_sodium'],
      label: '減塩タイプのみそ', itemId: null, allergens: ['soy'],
      note: '塩分が少ないタイプです。味を見ながら、少しずつ溶いてください。',
    },
    {
      id: 'sub-salt-less', from: 'salt', goals: ['low_sodium'],
      label: '塩を少なめにして、こしょうで香りを足す', itemId: 'pepper', allergens: [],
      note: '塩の量を、レシピより少なめにします。こしょうの香りで、物足りなさをおぎないます。',
    },
    {
      id: 'sub-chicken-stock-dashi', from: 'chicken-stock', goals: ['low_sodium'],
      label: 'だし', itemId: 'dashi', allergens: ['fish'],
      note: 'スープの素をだしにすると、塩分を足さずに、うまみを出せます。だしの表示で、塩分を確認してください。',
    },
    {
      id: 'sub-ketchup-tomato', from: 'ketchup', goals: ['low_sodium', 'low_sugar'],
      label: '刻んだトマトを煮詰めたもの', itemId: 'tomato', allergens: [],
      note: 'ケチャップの代わりに、トマトを煮詰めて使うと、塩分や砂糖を足さずにすみます。',
    },
    {
      id: 'sub-sugar-less', from: 'sugar', goals: ['low_sugar', 'low_calorie'],
      label: '砂糖を少なめにする', itemId: null, allergens: [],
      note: '砂糖の量を、レシピより少なめにします。煮物や炒め物は、少なくても味がまとまります。',
    },
    {
      id: 'sub-rice-less', from: 'rice', goals: ['low_sugar', 'low_calorie'],
      label: 'ご飯を少なめにして、野菜のおかずを足す', itemId: null, allergens: [],
      note: 'ご飯の量を少し減らし、野菜のおかずを添えると、満足感を保てます。',
    },
    {
      id: 'sub-spaghetti-less', from: 'spaghetti', goals: ['low_sugar', 'low_calorie'],
      label: 'めんを少なめにして、野菜を多めにする', itemId: null, allergens: ['wheat'],
      note: 'めんの量を少し減らし、野菜を多めに足します。',
    },
    {
      id: 'sub-oil-less', from: 'oil', goals: ['low_fat', 'low_calorie'],
      label: '油を少なめにする', itemId: null, allergens: [],
      note: '焦げつきにくい加工の調理器具なら、油を減らしても、炒めやすくなります。',
    },
    {
      id: 'sub-pork-chicken', from: 'pork', goals: ['low_fat', 'low_calorie'],
      label: '鶏肉（皮をとったもの）', itemId: 'chicken', allergens: ['chicken'],
      note: '皮をとった鶏肉にすると、脂質が少なくなります。',
    },
    {
      id: 'sub-sausage-chicken', from: 'sausage', goals: ['low_sodium', 'low_fat'],
      label: '鶏肉（皮をとったもの）', itemId: 'chicken', allergens: ['chicken'],
      note: '加工品のソーセージの代わりに、鶏肉を使うと、塩分や脂質をおさえやすくなります。',
    },
    {
      id: 'sub-cheese-less', from: 'cheese', goals: ['low_fat', 'low_calorie'],
      label: 'チーズを少なめにする', itemId: null, allergens: ['milk'],
      note: 'チーズの量を、レシピより少なめにします。',
    },
  ]);
  for (const rule of SUBSTITUTE_RULES) {
    Object.freeze(rule.goals);
    Object.freeze(rule.allergens);
    Object.freeze(rule);
  }

  const labelsById = new Map(catalog.ITEMS.map(({ id, label }) => [id, label]));

  function suggestSubstitutes(input) {
    try {
      const { recipe, profile, goals } = input ?? {};
      const conditions = profileCore.sanitizeProfile(profile);
      let selectedGoals = Array.isArray(goals) ? goals.filter((id) => profileCore.GOAL_IDS.includes(id)) : [];
      if (!selectedGoals.length) selectedGoals = conditions.goals.length ? conditions.goals : profileCore.GOAL_IDS;

      const ingredientIds = new Set();
      const ingredients = recipe?.ingredients;
      if (Array.isArray(ingredients)) {
        for (const ingredient of ingredients) {
          if (ingredient?.kind === 'optional') continue;
          const id = ingredient?.id ?? pantry.resolveName(ingredient?.label ?? ingredient?.name).ingredientId;
          if (id) ingredientIds.add(id);
        }
      }

      const suggestions = [];
      let withheld = 0;
      for (const { id, from, goals: ruleGoals, label, itemId, allergens, note } of SUBSTITUTE_RULES) {
        if (!ingredientIds.has(from)) continue;
        const matchingGoals = ruleGoals.filter((goal) => selectedGoals.includes(goal));
        if (!matchingGoals.length) continue;
        if (ingredientIds.has(itemId)) continue;
        if (allergens.some((allergen) => conditions.allergens.includes(allergen))) {
          withheld++;
          continue;
        }
        const { conflicts } = profileCore.checkNames(conditions, [label, labelsById.get(itemId)]);
        if (conflicts.some(({ type }) => type === 'avoid' || type === 'allergen') ||
            (itemId !== null && conditions.avoid.some((entry) => entry.ingredientId === itemId))) {
          withheld++;
          continue;
        }
        if (suggestions.length === MAX_SUGGESTIONS) continue;
        suggestions.push({
          ruleId: id, from: { ingredientId: from, name: labelsById.get(from) },
          label, note, goals: matchingGoals, itemId, allergens: [...allergens],
        });
      }
      return { suggestions, withheld };
    } catch {
      // 入力を読み取れず条件を確認できないときは、提案を出さない。
      return { suggestions: [], withheld: 0 };
    }
  }

  return { SUBSTITUTE_RULES, MAX_SUGGESTIONS, suggestSubstitutes };
}));
