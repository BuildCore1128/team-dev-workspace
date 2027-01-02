(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(
      require('../nutrition/nutrition-core.js'),
      require('../substitute/substitute-core.js'),
      require('../profile/profile-core.js'),
    );
  } else {
    root.DetailHealthCore = factory(root.RecipeApp, root.RecipeApp, root.RecipeApp);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (nutrition, substitute, profileCore) {
  'use strict';

  const TARGET_GOALS = Object.freeze(['low_sodium', 'low_sugar', 'low_fat', 'low_calorie']);
  const HINT = '「条件」で、塩分控えめ・糖質控えめ・脂質控えめ・低カロリーのどれかを選ぶと、材料のくふうの案を出せます。';
  const CAVEAT = 'これは、決まった表から出した案です。商品の表示や、ご自身の条件をあらためて確認してください。';

  function nutritionView(recipe) {
    try {
      const estimate = nutrition.estimateRecipe(recipe, 1);
      if (estimate.total !== null) {
        const names = (status) => estimate.lines.filter((line) => line.status === status)
          .map(({ name }) => name).join('、');
        return {
          state: 'numbers',
          rows: nutrition.NUTRIENTS.map(({ id, label, unit }) => ({
            label, text: `${label}　${estimate.perServing[id]} ${unit}`,
          })),
          partial: estimate.complete ? '' :
            `計算に入れなかった材料（未確定）：${names('unknown')}。この数字は、入れた材料だけの合計です。`,
          piece: estimate.hasPieceEstimate ?
            `個数の材料（${names('piece')}）は、1 個の重さの目安（米国の標準の大きさ）で計算しています。` : '',
          foodNotes: estimate.lines.filter(({ status, note }) => (status === 'weight' || status === 'piece') && note)
            .map(({ name, note }) => `${name}：${note}`),
          note: nutrition.ESTIMATE_NOTE,
          sources: estimate.sources,
        };
      }
    } catch {
      // 推定結果を取得できない場合は、量が分からない場合と同じ表示にします。
    }
    return { state: 'none', rows: [], partial: '', piece: '', foodNotes: [], note: '', sources: [] };
  }

  function substituteView(recipe, rawProfile) {
    const hidden = { state: 'hidden', goals: '', items: [], none: false, withheld: '', caveat: '', hint: '' };
    if (rawProfile == null) return hidden;
    try {
      const profile = profileCore.sanitizeProfile(rawProfile);
      const goals = profileCore.GOAL_IDS.filter((id) => TARGET_GOALS.includes(id) && profile.goals.includes(id));
      if (!goals.length) return { ...hidden, state: 'hint', hint: HINT };

      const { suggestions, withheld } = substitute.suggestSubstitutes({ recipe, profile, goals });
      return {
        state: 'list',
        goals: `選んだ目標：${goals.map((id) => profileCore.PROFILE_GOALS[id]).join('、')}`,
        items: suggestions.map(({ from, label, note }) => ({ text: `${from.name} → ${label}`, note })),
        none: suggestions.length === 0 && withheld === 0,
        withheld: withheld > 0 ? `あなたの条件に合わない案 ${withheld} 件は、表示していません。` : '',
        caveat: suggestions.length > 0 ? CAVEAT : '',
        hint: '',
      };
    } catch {
      return hidden;
    }
  }

  return { TARGET_GOALS, nutritionView, substituteView };
}));
