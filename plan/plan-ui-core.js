(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./plan-core.js'), require('../pantry/pantry-core.js'));
  } else {
    root.PlanUICore = factory(root.RecipeApp, root.RecipeApp);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (planCore, pantryCore) {
  'use strict';

  const { MEALS, sanitizePlan } = planCore;
  const { formatQuantity } = pantryCore;

  function mealLabel(meal) {
    return ['朝', '昼', '夜'][MEALS.indexOf(meal)] ?? '';
  }

  function statusLabel(row) {
    switch (row?.status) {
      case 'ok': return '足ります';
      case 'short': return `${formatQuantity({ quantity: row.shortBy, unit: row.unit })}足りません`;
      case 'missing': return '在庫に登録がありません';
      case 'unknown': return '在庫の量を確認してください';
      default: return '';
    }
  }

  function usesText(uses) {
    if (!Array.isArray(uses) || uses.length < 2) return '';
    return uses.map(({ day, meal }) => `${day}日目${mealLabel(meal)}`).join('・') + 'で使います';
  }

  function summaryText(summary) {
    const { ok = 0, short = 0, missing = 0, unknown = 0, unknownRecipes = 0 } = summary ?? {};
    const counts = `足りる${ok}品／足りない${short}品／在庫に登録がない${missing}品／確認が必要${unknown}品`;
    return unknownRecipes > 0 ? `${counts}／見つからない料理${unknownRecipes}件（集計に入れていません）` : counts;
  }

  function shoppingLine(item) {
    switch (item?.reason) {
      case 'missing':
        return item.quantity == null
          ? `${item.name}　量は、レシピで確認してください　在庫に登録がありません`
          : `${item.name}　${formatQuantity(item)}　在庫に登録がありません`;
      case 'short': return `${item.name}　${formatQuantity(item)}　足りない分です`;
      case 'check': return `${item.name}　在庫の量を確認してください（買う量ではありません）`;
      default: return '';
    }
  }

  function shoppingText(list) {
    if (!Array.isArray(list)) return '';
    return list.map((item) => {
      if (item?.reason === 'check') return `確認：${item.name}`;
      if (item?.reason !== 'missing' && item?.reason !== 'short') return '';
      return item.quantity == null ? item.name : `${item.name}　${formatQuantity(item)}`;
    }).filter(Boolean).join('\n');
  }

  function visibleSlots(plan, days) {
    const { slots } = sanitizePlan(plan);
    return Array.from({ length: days === 7 ? 7 : 1 }, (_, index) => index + 1).flatMap((day) =>
      MEALS.map((meal) => ({ day, meal, slot: slots[`${day}:${meal}`] ?? null })));
  }

  function hiddenSlotCount(plan, days) {
    return days === 7 ? 0 : visibleSlots(plan, 7).filter(({ day, slot }) => day > 1 && slot).length;
  }

  function pantryFromItems(items) {
    return { version: 1, items: Array.isArray(items) ? items : [] };
  }

  function nutritionDayViews(plan, recipes, days, nutrition) {
    const empty = { days: [], footer: null };
    try {
      if (typeof nutrition?.estimatePlan !== 'function') return empty;
      const sanitized = sanitizePlan(plan);
      const slots = Object.fromEntries(Object.entries(sanitized.slots)
        .filter(([key]) => days === 7 || key.startsWith('1:')));
      const result = nutrition.estimatePlan({ ...sanitized, slots }, recipes);
      const dayViews = result.days.map(({ day, total, complete, slots, hasPieceEstimate }) => {
        const uncounted = complete ? [] : slots.flatMap(({ meal, recipeId, status, estimate }) => {
          const label = mealLabel(meal);
          if (status === 'unknown_recipe') return [`${label}：見つからない料理（計算に入れていません）`];
          if (estimate.complete) return [];
          const name = recipes.find((recipe) => recipe?.id === recipeId).name;
          if (estimate.total === null) return [`${label}の${name}：量が分かる材料がないため、計算に入れていません`];
          const names = estimate.lines.filter((line) => line.status === 'unknown').map((line) => line.name);
          return [`${label}の${name}：一部の材料（${names.join('、')}）は、計算に入れていません`];
        });
        const hasTotal = total !== null;
        return {
          day,
          state: hasTotal ? 'numbers' : 'none',
          rows: hasTotal ? nutrition.NUTRIENTS.map(({ id, label, unit }) => ({
            label, text: `${label}　${total[id]} ${unit}`,
          })) : [],
          partial: hasTotal && !complete ? '計算に入れていない料理・材料があります。この数字は、計算に入れた分だけの合計です。' : '',
          uncounted,
          piece: hasPieceEstimate ? '個数の材料は、1個の重さの目安（米国の標準の大きさ）で計算しています。' : '',
        };
      });
      return {
        days: dayViews,
        footer: dayViews.length ? { note: nutrition.ESTIMATE_NOTE, sources: result.sources } : null,
      };
    } catch {
      return empty;
    }
  }

  return { mealLabel, statusLabel, usesText, summaryText, shoppingLine, shoppingText,
    visibleSlots, hiddenSlotCount, pantryFromItems, nutritionDayViews };
}));
