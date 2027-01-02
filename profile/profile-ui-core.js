(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./profile-core.js'));
  } else {
    root.ProfileUICore = factory(root.ProfileCore || root.RecipeApp);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (core) {
  'use strict';

  const FILTER_NOTE = 'アレルギー・避けたい食材の条件で絞り込んでいます。加工品の原材料や、言い換えの名前までは確認できません。必ず、食品の原材料の表示を確認してください。';
  const FOOD_RESTRICTIONS = new Set(['pork', 'chicken', 'fish']);

  function summaryText({ allergens, avoid, goals, servings, maxMinutes }) {
    const parts = [];
    if (allergens.length) parts.push(`アレルギー・食べられない食材：${allergens.map((id) => core.ALLERGENS[id].label).join('、')}`);
    if (avoid.length) parts.push(`避けたい食材：${avoid.length} 品`);
    if (goals.length) parts.push(`目標：${goals.map((id) => core.PROFILE_GOALS[id]).join('、')}`);
    if (servings !== null) parts.push(`人数：${servings} 人`);
    if (maxMinutes !== null) parts.push(`時間：${maxMinutes} 分まで`);
    return `食事の条件：${parts.join('／') || '未設定'}`;
  }

  function reasonLabels(conflicts) {
    return [...new Set(conflicts.map(({ type, key, ingredient }) => {
      if (type !== 'allergen') return `${ingredient || key}（避けたい食材）`;
      const reason = FOOD_RESTRICTIONS.has(key) ? '食べられない食材' : 'アレルギー';
      return `${core.ALLERGENS[key].label}（${reason}）`;
    }))];
  }

  function screenRecipe(profile, recipe) {
    const { safe, conflicts } = core.checkRecipe(profile, recipe);
    return { blocked: !safe, reasons: reasonLabels(conflicts) };
  }

  function screenNames(profile, names) {
    const { safe, conflicts } = core.checkNames(profile, names);
    return { blocked: !safe, reasons: reasonLabels(conflicts) };
  }

  function safeShoppingPlan({ profile, have, items, recipes, createPlanner }) {
    const allowed = recipes.filter((recipe) => !screenRecipe(profile, recipe).blocked);
    if (!allowed.length) return null;

    const { add, unlocks } = createPlanner(items, allowed).plan({ have, budget: 3, only: 'any' });
    if (!unlocks.length) return null;
    for (const id of add) {
      const label = items.find((item) => item.id === id)?.label;
      if (!label || screenNames(profile, [label]).blocked) return null;
    }
    return { add, unlocks };
  }

  function exceedsTime({ maxMinutes }, minutes) {
    return maxMinutes !== null && typeof minutes === 'number' && minutes > maxMinutes;
  }

  function blockedNote(items) {
    if (!items.length) return '';
    const labels = items.slice(0, 5).map(({ name, reasons }) => `${name}（${reasons.join('・')}）`);
    if (items.length > 5) labels.push(`ほか ${items.length - 5} 品`);
    return `条件に合わないため表示しなかった料理：${labels.join('、')}`;
  }

  return { FILTER_NOTE, summaryText, reasonLabels, screenRecipe, screenNames, safeShoppingPlan, exceedsTime, blockedNote };
}));
