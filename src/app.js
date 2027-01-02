(function () {
  'use strict';

  const tr = (key, params, fallback) => {
    try { const text = window.I18n?.t(key, params); if (text) return text; } catch { /* 日本語にもどる */ }
    return fallback.replace(/\{(\w+)\}/g, (_, name) => params?.[name] ?? '');
  };

  const {
    GENRES, ITEMS, RECIPES, getLocalStorage, loadSettings, saveSettings, search, nearMisses, plan, createPlanner,
  } = window.RecipeApp;
  const store = getLocalStorage(window);
  let settings = loadSettings(store);
  const seasonings = ITEMS.filter((item) => item.type === 'seasoning');
  const genreLabels = new Map(GENRES.map(({ id, label }) => [id, label]));
  const itemLabels = new Map(ITEMS.map(({ id, label }) => [id, label]));
  const recipesById = new Map(RECIPES.map((recipe) => [recipe.id, recipe]));

  const byId = (id) => document.getElementById(id);
  const setupView = byId('setup-view');
  const searchView = byId('search-view');
  const recipeDetail = byId('recipe-detail');
  const pantryView = byId('pantry-view');
  const photoView = byId('photo-view');
  const profileView = byId('profile-view');
  const planView = byId('plan-view');
  const shoppingView = byId('shopping-view');
  const detailPantryStatus = byId('detail-pantry-status');
  const setupCancel = byId('setup-cancel');
  const ingredientInput = byId('ingredient-input');
  const results = byId('results');
  const detailTitle = byId('detail-title');
  const recommendAI = window.RecommendAI;
  const profileCore = window.ProfileUICore;
  let openedCard;
  let openedRecipe;
  let lastSearchedInput;
  let searchRefreshTimer;
  let pendingSearch;

  function element(tag, testId, text = '') {
    const node = document.createElement(tag);
    if (testId) node.dataset.testid = testId;
    node.textContent = text;
    return node;
  }

  function createChoices(container, options, testId) {
    return options.map(({ id, label }) => {
      const input = element('input', testId);
      input.type = 'checkbox';
      input.value = id;
      const wrapper = document.createElement('label');
      wrapper.append(input, element('span', null, label));
      container.append(wrapper);
      return input;
    });
  }

  const genreChecks = createChoices(byId('genre-options'), GENRES, 'genre-checkbox');
  const seasoningChecks = createChoices(byId('seasoning-options'), seasonings, 'seasoning-checkbox');

  function showView(view, focusTarget) {
    for (const section of [setupView, searchView, recipeDetail, pantryView, photoView, profileView, planView, shoppingView]) {
      if (section) section.hidden = section !== view;
    }
    focusTarget?.focus();
    scheduleSearchRefresh();
  }

  pantryView?.addEventListener('pantry-open', () => showView(pantryView, byId('pantry-title')));
  photoView?.addEventListener('photo-open', () => showView(photoView, byId('photo-title')));
  profileView?.addEventListener('profile-open', () => showView(profileView, byId('profile-title')));
  profileView?.addEventListener('profile-close', () => showView(searchView, byId('open-profile')));
  planView?.addEventListener('plan-open', () => showView(planView, byId('plan-title')));
  planView?.addEventListener('plan-close', () => showView(searchView, byId('open-plan')));
  byId('open-shopping')?.addEventListener('click', () => window.ShoppingUI?.open('search'));
  shoppingView?.addEventListener('shopping-open', () => showView(shoppingView, byId('shopping-title')));
  shoppingView?.addEventListener('shopping-close', (event) => {
    if (event.detail.to === 'plan') window.PlanUI.open();
    else showView(searchView, byId('open-shopping'));
  });
  profileView?.addEventListener('profile-change', () => {
    updateSettingsSummary();
    if (lastSearchedInput !== undefined) runSearch();
    if (recommendAI?.isShowingAi()) recommendAI.clear();
  });

  function showSetup(focusTarget) {
    for (const input of genreChecks) input.checked = settings.genres.includes(input.value);
    for (const input of seasoningChecks) input.checked = settings.seasonings.includes(input.value);
    setupCancel.hidden = !settings.configured;
    showView(setupView, focusTarget);
  }

  function openSettings() {
    showSetup(byId('setup-title'));
  }

  function updateSettingsSummary() {
    const genres = settings.genres.map((id) => genreLabels.get(id)).join(listSeparator()) || tr('app.no-genres', null, '指定なし');
    const selectedSeasonings = settings.seasonings.map((id) => itemLabels.get(id)).join(listSeparator()) || tr('app.no-seasonings', null, '未登録');
    byId('genre-summary').textContent = tr('app.genre-summary', { genres }, '好きなジャンル：{genres}');
    byId('seasoning-summary').textContent = tr('app.seasoning-summary', { seasonings: selectedSeasonings }, '調味料：{seasonings}');
    const profile = window.ProfileUI?.getProfile();
    if (profile) byId('profile-summary').textContent = profileCore.summaryText(profile);
  }

  function checkedValues(inputs) {
    return inputs.filter((input) => input.checked).map((input) => input.value);
  }

  function listSeparator() {
    return tr('app.list-separator', null, '、');
  }

  function renderRecipe(recipe) {
    detailTitle.textContent = recipe.name;
    const minutes = recipe.minutes;
    byId('detail-minutes').textContent = tr('app.detail-minutes', { minutes, count: minutes }, '調理時間の目安：約{minutes}分');
    byId('detail-ingredients').replaceChildren(...recipe.ingredients.map(({ id, label, amount, kind }) => {
      const name = id ? itemLabels.get(id) : label;
      const optional = kind === 'optional' ? tr('app.detail-optional', null, '（なくてもOK）') : '';
      return element('li', 'detail-ingredient', tr('app.detail-ingredient', { name, amount, optional }, '{name}　{amount}{optional}'));
    }));
    byId('detail-steps').replaceChildren(...recipe.steps.map((step) => element('li', 'detail-step', step)));
    if (detailPantryStatus) {
      const items = window.PantryUI?.getItems() ?? [];
      detailPantryStatus.hidden = items.length === 0;
      if (items.length > 0) {
        const registered = new Set([...settings.seasonings, ...items.map(({ ingredientId }) => ingredientId)]);
        const missing = recipe.ingredients.filter(({ id, kind }) => id && kind !== 'optional' && !registered.has(id));
        const labels = missing.map(({ id }) => itemLabels.get(id)).join(listSeparator());
        detailPantryStatus.textContent = missing.length > 0
          ? tr('app.detail-pantry-missing', { items: labels }, '登録にない材料：{items}')
          : tr('app.detail-pantry-complete', null, '必要な材料は、すべて登録されています。');
      } else {
        detailPantryStatus.textContent = '';
      }
    }
  }

  function openRecipe(recipe, card) {
    openedRecipe = recipe;
    openedCard = card;
    renderRecipe(recipe);
    window.DetailHealth?.show(recipe);
    showView(recipeDetail, detailTitle);
  }

  function recipeCard(recipe, preferred, profile) {
    const card = element('button', 'recipe-card');
    card.type = 'button';
    card.className = 'recipe-card';
    card.dataset.recipeId = recipe.id;

    const name = element('span', null, recipe.name);
    name.className = 'recipe-name';
    const minutes = recipe.minutes;
    const meta = element('span', null, tr('app.card-meta',
      { genre: genreLabels.get(recipe.genre), minutes, count: minutes }, '{genre}　約{minutes}分'));
    meta.className = 'recipe-meta';
    if (preferred) {
      const badge = element('span', 'preferred-badge', tr('app.preferred', null, '好みのジャンル'));
      badge.className = 'badge';
      meta.append(' ', badge);
    }
    if (profile && profileCore.exceedsTime(profile, recipe.minutes)) {
      const badge = element('span', 'profile-time-badge',
        tr('app.profile-time', { minutes: profile.maxMinutes }, '時間の条件（{minutes}分）を超えます'));
      badge.className = 'badge';
      meta.append(' ', badge);
    }
    card.append(name, ' ', meta);
    card.addEventListener('click', () => openRecipe(recipe, card));
    return card;
  }

  function renderSuggestions(recognized, screen, filterProfile) {
    const have = [...new Set([...recognized, ...settings.seasonings])];
    const misses = nearMisses({ have, genres: settings.genres, maxMissing: 2 })
      .filter(({ recipeId }) => !screen(recipeId)?.blocked).slice(0, 5);
    if (misses.length > 0) {
      const panel = element('section', 'near-miss-list');
      panel.className = 'notice';
      const list = document.createElement('ul');
      for (const { recipeId, missing } of misses) {
        const items = missing.map((id) => itemLabels.get(id)).join(listSeparator());
        const item = element('li', 'near-miss-item',
          tr('app.near-miss-item', { recipe: recipesById.get(recipeId).name, items }, '{recipe}：あと{items}'));
        item.dataset.recipeId = recipeId;
        list.append(item);
      }
      panel.append(element('h3', null, tr('app.near-miss-title', null, 'あと少しで作れる料理')), list);
      results.append(panel);
    }

    const shopping = filterProfile
      ? profileCore.safeShoppingPlan({ profile: filterProfile, have, items: ITEMS, recipes: RECIPES, createPlanner })
      : plan({ have, budget: 3, only: 'any' });
    if (shopping?.unlocks.length) {
      const items = shopping.add.map((id) => itemLabels.get(id)).join(listSeparator());
      const recipes = shopping.unlocks.map((id) => recipesById.get(id).name).join(listSeparator());
      const summary = element('p', 'shopping-plan',
        tr('app.shopping-plan', { items, recipes }, '買い足すなら：{items}。作れるようになる料理：{recipes}'));
      summary.className = 'notice';
      results.append(summary);
    }
  }

  function renderResults({ status, matches, preferred, recognized, unrecognized }) {
    results.replaceChildren();
    const profile = window.ProfileUI?.getProfile();
    const filtering = profile && (profile.allergens.length || profile.avoid.length);
    const screen = (id) => filtering ? profileCore.screenRecipe(profile, recipesById.get(id)) : null;
    if (filtering && (status === 'ok' || status === 'no-match')) {
      const note = element('p', 'profile-filter-note', tr('app.profile-filter-note', null,
        'アレルギー・避けたい食材の条件で絞り込んでいます。加工品の原材料や、言い換えの名前までは確認できません。必ず、食品の原材料の表示を確認してください。'));
      note.className = 'notice';
      results.append(note);
    }
    if (status === 'ok') {
      const cards = [];
      const blocked = [];
      for (const id of matches) {
        const recipe = recipesById.get(id);
        const screened = screen(id);
        if (screened?.blocked) blocked.push({ name: recipe.name, reasons: screened.reasons });
        else cards.push(recipeCard(recipe, preferred.includes(id), profile));
      }
      if (blocked.length) {
        const note = element('p', 'profile-blocked-note', profileCore.blockedNote(blocked));
        note.className = 'notice';
        results.prepend(note);
      }
      if (cards.length) {
        const count = element('p', 'result-count', tr('app.result-count', { count: cards.length }, '作れる料理：{count}品'));
        count.className = 'result-count';
        const list = document.createElement('div');
        list.className = 'recipe-list';
        list.append(...cards);
        results.append(count, list);
      } else {
        const message = element('div', 'profile-no-match');
        message.className = 'notice';
        message.append(element('p', null, tr('app.profile-no-match', null, '条件に合う料理が見つかりませんでした。')));
        results.append(message);
      }
    } else if (status === 'no-match') {
      const message = element('div', 'no-match');
      message.className = 'notice';
      const button = element('button', null, tr('app.review-seasonings', null, '調味料の設定を見直す'));
      button.type = 'button';
      button.addEventListener('click', openSettings);
      message.append(
        element('p', null, tr('app.no-match', null, '今ある材料では、作れる料理が見つかりませんでした。')),
        element('p', null, tr('app.more-ingredients', null, 'ほかの食材や、家にある調味料を追加してみてください。')),
        button,
      );
      results.append(message);
    } else {
      const message = element('div', 'empty-input', tr('app.empty-input', null, '食材を入力してください。例：卵、ご飯、玉ねぎ'));
      message.className = 'notice';
      results.append(message);
    }

    if (unrecognized.length > 0) {
      const notice = element('p', 'unrecognized-notice', tr('app.unrecognized',
        { words: unrecognized.join(listSeparator()) }, '次の言葉は登録されていないため、使っていません：{words}'));
      notice.className = 'notice';
      results.append(notice);
    }
    if (status === 'ok' || status === 'no-match') renderSuggestions(recognized, screen, filtering ? profile : null);
  }

  function runSearch(input = ingredientInput.value) {
    lastSearchedInput = input;
    renderResults(search({ input: lastSearchedInput, genres: settings.genres, seasonings: settings.seasonings }));
  }

  window.addEventListener?.('i18n-change', () => {
    updateSettingsSummary();
    if (lastSearchedInput !== undefined) runSearch(lastSearchedInput);
    if (!recipeDetail.hidden && openedRecipe) {
      renderRecipe(openedRecipe);
      openedCard = Array.from(results.querySelectorAll('[data-testid="recipe-card"]'))
        .find((card) => card.dataset.recipeId === openedRecipe.id) ?? results;
    }
  });

  function scheduleSearchRefresh() {
    window.clearTimeout(searchRefreshTimer);
    if (pendingSearch || recommendAI?.isShowingAi()) return;
    if (searchView.hidden || lastSearchedInput === undefined || ingredientInput.value === lastSearchedInput) return;

    searchRefreshTimer = window.setTimeout(() => {
      const active = document.activeElement;
      const replaceFocusedResult = active !== results && results.contains(active);
      runSearch();
      if (replaceFocusedResult) {
        const card = Array.from(results.querySelectorAll('[data-testid="recipe-card"]'))
          .find((item) => item.dataset.recipeId === active.dataset.recipeId);
        (card ?? results).focus();
      }
    }, 300);
  }

  byId('setup-form').addEventListener('submit', (event) => {
    event.preventDefault();
    recommendAI?.clear();
    pendingSearch = undefined;
    const genres = checkedValues(genreChecks);
    const seasonings = checkedValues(seasoningChecks);
    if (genres.join(',') !== settings.genres.join(',') || seasonings.join(',') !== settings.seasonings.join(',')) {
      results.replaceChildren();
      lastSearchedInput = undefined;
    }
    settings = { ...settings, configured: true, genres, seasonings };
    saveSettings(store, settings);
    updateSettingsSummary();
    showView(searchView, ingredientInput);
  });

  setupCancel.addEventListener('click', () => showView(searchView, ingredientInput));
  byId('open-settings').addEventListener('click', openSettings);
  byId('detail-back').addEventListener('click', () => showView(searchView, openedCard));
  ingredientInput.addEventListener('compositionstart', () => window.clearTimeout(searchRefreshTimer));
  ingredientInput.addEventListener('compositionend', scheduleSearchRefresh);
  ingredientInput.addEventListener('input', (event) => {
    if (!event.isComposing) scheduleSearchRefresh();
  });
  byId('search-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    window.clearTimeout(searchRefreshTimer);
    if (pendingSearch) return;
    if (recommendAI && ingredientInput.value.trim()) {
      const submission = recommendAI.submit({ input: ingredientInput.value, seasonings: settings.seasonings, genres: settings.genres });
      pendingSearch = submission;
      const { handled } = await submission;
      if (pendingSearch !== submission) return;
      pendingSearch = undefined;
      if (handled) {
        results.replaceChildren();
        lastSearchedInput = undefined;
        byId('ai-region').focus();
        return;
      }
    } else {
      recommendAI?.clear();
    }
    runSearch();
    results.focus();
  });

  if (settings.configured) {
    updateSettingsSummary();
    showView(searchView);
  } else {
    showSetup();
  }
}());
