(function () {
  'use strict';

  const { apiBase, timeoutMs, enabled } = window.RecommendConfig;
  if (!enabled) return;

  const {
    DIFFICULTIES, GOALS, fallbackFor, validateRequest, buildRequest, cacheKey, createCache, validResponse, missingIngredients,
  } = window.RecommendCore;
  const region = document.getElementById('ai-region');
  const send = document.querySelector('[data-testid="search-button"]');
  const cache = createCache();
  let activeRequest;
  let blockedUntil = 0;
  let blockedMessage;
  let showingAi = false;

  function element(tag, testId, text = '') {
    const node = document.createElement(tag);
    if (testId) node.dataset.testid = testId;
    node.textContent = text;
    return node;
  }

  function notice(testId, text) {
    const node = element('p', testId, text);
    node.className = 'notice';
    return node;
  }

  function understoodConditions({ ingredients, avoid, servings, maxMinutes, goals }) {
    const section = element('section', 'ai-understood');
    section.className = 'ai-card';
    section.append(element('h3', null, 'AI が読み取った条件'));
    if (ingredients.length) section.append(element('p', null, `食材：${ingredients.join('、')}`));
    if (avoid.length) section.append(element('p', null, `除く食材：${avoid.join('、')}`));
    if (servings) section.append(element('p', null, `人数：${servings} 人分`));
    if (maxMinutes) section.append(element('p', null, `時間：${maxMinutes} 分まで`));
    if (goals.length) section.append(element('p', null, `目標（AI の解釈）：${goals.map((goal) => GOALS[goal]).join('、')}`));
    return section;
  }

  function recipeCard(recipe, language) {
    const card = element('article', 'ai-recipe-card');
    card.className = 'ai-card';
    const localized = (tag, id, text) => {
      const node = element(tag, id, text);
      if (language !== 'other') node.lang = language;
      return node;
    };
    card.append(localized('h3', 'ai-recipe-name', recipe.name),
      element('p', 'ai-recipe-meta', `約${recipe.minutes}分 ／ ${DIFFICULTIES[recipe.difficulty]} ／ ${recipe.servings} 人分`));
    if (recipe.summary) card.append(localized('p', null, recipe.summary));

    const ingredients = element('ul');
    for (const { name, amount, kind, have } of recipe.ingredients) {
      const item = element('li', 'ai-ingredient');
      item.dataset.have = String(have);
      const badge = element('span', null, have ? 'ある' : '足りない');
      badge.className = 'ai-have';
      item.append(localized('span', null, amount ? `${name}　${amount}` : name), ' ', badge);
      if (kind === 'optional') item.append(element('span', null, '（なくてもOK）'));
      ingredients.append(item);
    }
    const missing = missingIngredients(recipe.ingredients);
    const steps = element('ol');
    steps.append(...recipe.steps.map((step) => localized('li', 'ai-step', step)));
    card.append(notice('ai-missing', missing.length ? `足りない材料：${missing.join('、')}` : '足りない材料はありません'),
      element('h4', null, '材料'), ingredients, element('h4', null, '作り方'), steps);
    if (recipe.healthNotes.length) {
      card.append(element('h4', null, '健康のひとこと'),
        ...recipe.healthNotes.map((note) => localized('p', 'ai-health-note', note)));
    }
    return card;
  }

  function showResponse(data, cached = false) {
    showingAi = true;
    region.replaceChildren();
    if (cached) region.append(notice('ai-cache-note', '同じ条件の結果です（AI には送っていません）'));
    if (data.status === 'off_topic') {
      region.append(notice('ai-off-topic', '料理や食材について入力してください。'));
    } else {
      const profile = window.ProfileUI?.getProfile();
      const profileCore = window.ProfileUICore;
      const filtering = profile && (profile.allergens.length || profile.avoid.length);
      if (filtering) region.prepend(notice('profile-filter-note', profileCore.FILTER_NOTE));
      region.append(understoodConditions(data.understood));
      let shown = 0;
      for (const recipe of data.recipes) {
        if (filtering) {
          const { blocked, reasons } = profileCore.screenNames(profile, recipe.ingredients.map(({ name }) => name));
          if (blocked) {
            region.append(notice('profile-blocked-ai', `「${recipe.name}」は、あなたの条件（${reasons.join('・')}）に合わない材料を使うため、表示しませんでした。`));
            continue;
          }
        }
        const card = recipeCard(recipe, data.language);
        if (profile && profileCore.exceedsTime(profile, recipe.minutes)) {
          const badge = element('span', 'profile-time-badge', `時間の条件（${profile.maxMinutes} 分）を超えます`);
          badge.className = 'badge';
          card.querySelector('[data-testid="ai-recipe-meta"]').append(' ', badge);
        }
        region.append(card);
        shown += 1;
      }
      if (shown === 0) {
        region.append(notice('profile-no-ai', '条件に合うおすすめがありませんでした。別の言い方でお試しください。'));
      }
      region.append(
        notice('ai-safety-note', 'AI の提案です。栄養や分量は目安で、医療上の助言ではありません。アレルギーや食事制限のある方は、必ず食材の表示を確認してください。'),
        element('p', 'ai-remaining', `今日あと ${data.usage.dailyRemaining} 回（AI 検索とチャットの合計）`));
    }
    return { handled: true };
  }

  function showFallback(message) {
    region.replaceChildren(notice('ai-fallback-notice', message));
    return { handled: false };
  }

  function clear() {
    activeRequest?.abort();
    activeRequest = undefined;
    send.disabled = false;
    showingAi = false;
    region.replaceChildren();
  }

  async function submit({ input, seasonings, genres }) {
    if (activeRequest) return { handled: true };
    clear();
    const { request, error } = validateRequest(input);
    if (error) return showFallback(error);
    if (Date.now() < blockedUntil) return showFallback(blockedMessage);

    const body = buildRequest(request, seasonings, genres);
    const key = cacheKey(body);
    const cached = cache.get(key, Date.now());
    if (cached) return showResponse(cached, true);

    const controller = new AbortController();
    activeRequest = controller;
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    send.disabled = true;
    const status = notice('ai-status', 'AI がおすすめを考えています…');
    status.setAttribute('role', 'status');
    region.append(status);

    let response, data;
    try {
      response = await fetch(`${apiBase}/api/recommend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit',
        redirect: 'error',
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      data = await response.json();
    } catch {
      // 通信失敗と JSON の読み取り失敗は同じ案内を出します。
    } finally {
      window.clearTimeout(timer);
    }
    if (activeRequest !== controller) return { handled: true };
    activeRequest = undefined;
    send.disabled = false;

    if (response?.ok && validResponse(data)) {
      cache.set(key, data, Date.now());
      return showResponse(data);
    }
    const workerError = response?.ok ? null : data?.error;
    const { message, blockMs } = fallbackFor(workerError?.code, workerError?.retryAfterSeconds);
    if (blockMs) {
      blockedUntil = Date.now() + blockMs;
      blockedMessage = message;
    }
    return showFallback(message);
  }

  window.RecommendAI = { submit, isShowingAi: () => showingAi, clear };
  document.getElementById('ai-notice').hidden = false;
  region.hidden = false;
}());
