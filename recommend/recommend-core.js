(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.RecommendCore = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/u;
  const SEASONINGS = ['salt', 'oil', 'soy-sauce', 'miso', 'ketchup', 'sugar', 'pepper', 'mirin', 'sesame-oil', 'chicken-stock', 'dashi'];
  const GENRES = ['korean', 'chinese', 'japanese', 'western'];
  const DIFFICULTIES = Object.freeze({ easy: 'かんたん', normal: 'ふつう', hard: 'むずかしい' });
  const GOALS = Object.freeze({
    balanced: 'バランス',
    low_sodium: '塩分控えめ',
    high_protein: '高たんぱく',
    more_vegetables: '野菜多め',
    low_calorie: '低カロリー',
    low_sugar: '糖質控えめ',
    low_fat: '脂質控えめ',
  });

  function fallbackFor(code, retryAfterSeconds) {
    switch (code) {
      case 'region_not_supported':
      case 'ai_disabled':
      case 'ai_not_configured':
      case 'not_found':
        return { message: 'この環境では AI 検索が使えないため、いつもの検索結果を表示しています。', blockMs: Infinity };
      case 'daily_limit':
      case 'service_daily_limit':
        return { message: '今日の AI 検索の回数の上限に達したため、いつもの検索結果を表示しています。', blockMs: Infinity };
      case 'rate_limited':
        return {
          message: '続けて送りすぎです。少し待つと AI 検索が使えます。いつもの検索結果を表示しています。',
          blockMs: (Number.isSafeInteger(retryAfterSeconds) && retryAfterSeconds >= 0 ? retryAfterSeconds : 60) * 1000,
        };
      case 'origin_not_allowed':
      case 'invalid_request':
      case 'payload_too_large':
      case 'unsupported_media_type':
      case 'method_not_allowed':
        return { message: 'AI 検索を使えませんでした。いつもの検索結果を表示しています。', blockMs: 0 };
      default:
        return { message: 'AI がうまく答えられなかったため、いつもの検索結果を表示しています。もう一度押すと、AI で探し直します。', blockMs: 0 };
    }
  }

  function validateRequest(input) {
    const request = typeof input === 'string' ? input.trim() : '';
    if (!request) return { error: '食材を入力してください' };
    if ([...request].length > 200) return { error: 'AI で探せるのは 200 文字までです' };
    if (CONTROL.test(request)) return { error: fallbackFor('invalid_request').message };
    return { request };
  }

  function buildRequest(request, seasonings, genres) {
    return {
      request,
      seasonings: [...new Set(seasonings.filter((id) => SEASONINGS.includes(id)))],
      genres: [...new Set(genres.filter((id) => GENRES.includes(id)))],
    };
  }

  function cacheKey({ request, seasonings, genres }) {
    const normalized = request.normalize('NFKC').toLowerCase().replace(/[\s・]+/gu, '');
    return JSON.stringify([normalized, [...seasonings].sort(), [...genres].sort()]);
  }

  function createCache() {
    const entries = new Map();
    return {
      get(key, now) {
        const entry = entries.get(key);
        if (entry && now < entry.expires) return entry.value;
        entries.delete(key);
      },
      set(key, value, now) {
        entries.delete(key);
        entries.set(key, { value, expires: now + 10 * 60 * 1000 });
        if (entries.size > 20) entries.delete(entries.keys().next().value);
      },
    };
  }

  function hasKeys(value, fields) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field));
  }

  function integer(value, min, max) {
    return Number.isInteger(value) && value >= min && value <= max;
  }

  function string(value, min, max) {
    if (typeof value !== 'string' || CONTROL.test(value)) return false;
    const length = [...value].length;
    return length >= min && length <= max;
  }

  function list(value, min, max, validItem) {
    return Array.isArray(value) && value.length >= min && value.length <= max && value.every(validItem);
  }

  const validName = (name) => string(name, 1, 60);

  function validUnderstood(value, offTopic) {
    return hasKeys(value, ['ingredients', 'avoid', 'servings', 'maxMinutes', 'goals']) &&
      list(value.ingredients, 0, offTopic ? 0 : 20, validName) &&
      list(value.avoid, 0, offTopic ? 0 : 10, validName) &&
      integer(value.servings, 0, offTopic ? 0 : 10) && integer(value.maxMinutes, 0, offTopic ? 0 : 240) &&
      list(value.goals, 0, offTopic ? 0 : 4, (goal) => typeof goal === 'string' && Object.hasOwn(GOALS, goal));
  }

  function validIngredient(value) {
    return hasKeys(value, ['name', 'amount', 'kind', 'have']) && validName(value.name) &&
      string(value.amount, 0, 40) && ['main', 'seasoning', 'optional'].includes(value.kind) && typeof value.have === 'boolean';
  }

  function missingIngredients(ingredients) {
    return ingredients.filter(({ have, kind }) => !have && kind !== 'optional').map(({ name }) => name);
  }

  function validRecipe(value) {
    if (!hasKeys(value, ['name', 'summary', 'minutes', 'difficulty', 'servings', 'ingredients', 'missing', 'steps', 'healthNotes']) ||
        !validName(value.name) || !string(value.summary, 0, 200) || !integer(value.minutes, 1, 240) ||
        typeof value.difficulty !== 'string' || !Object.hasOwn(DIFFICULTIES, value.difficulty) ||
        !integer(value.servings, 1, 10) || !list(value.ingredients, 1, 20, validIngredient) ||
        !list(value.steps, 1, 8, (step) => string(step, 1, 300)) ||
        !list(value.healthNotes, 0, 3, (note) => string(note, 1, 200))) return false;
    const missing = missingIngredients(value.ingredients);
    return Array.isArray(value.missing) && value.missing.length === missing.length &&
      missing.every((name, i) => name === value.missing[i]);
  }

  function validResponse(value) {
    if (!hasKeys(value, ['status', 'language', 'understood', 'recipes', 'notices', 'usage', 'meta']) ||
        !['ok', 'off_topic'].includes(value.status) || !['ja', 'ko', 'en', 'zh', 'other'].includes(value.language)) return false;
    const { status, understood, recipes, notices, usage, meta } = value;
    const offTopic = status === 'off_topic';
    return validUnderstood(understood, offTopic) && list(recipes, offTopic ? 0 : 1, offTopic ? 0 : 3, validRecipe) &&
      list(notices, 0, 1, (notice) => notice === 'recipes_removed') &&
      hasKeys(usage, ['dailyLimit', 'dailyRemaining']) && Number.isInteger(usage.dailyLimit) && usage.dailyLimit > 0 &&
      integer(usage.dailyRemaining, 0, usage.dailyLimit) &&
      hasKeys(meta, ['provider', 'model', 'inputTokens', 'outputTokens']) && meta.provider === 'gemini' &&
      typeof meta.model === 'string' && meta.model.length > 0 && !CONTROL.test(meta.model) &&
      Number.isInteger(meta.inputTokens) && meta.inputTokens >= 0 && Number.isInteger(meta.outputTokens) && meta.outputTokens >= 0;
  }

  return { DIFFICULTIES, GOALS, fallbackFor, validateRequest, buildRequest, cacheKey, createCache, validResponse, missingIngredients };
}));
