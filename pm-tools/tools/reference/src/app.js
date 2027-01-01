(function () {
  'use strict';

  var app = window.RecipeApp;
  var doc = document;
  var store = app.getLocalStorage(window);
  var settings = app.loadSettings(store);
  var openedRecipeId = null;
  var recipeNameById = {};

  function byTestId(id) { return doc.querySelector('[data-testid="' + id + '"]'); }

  var views = { setup: byTestId('setup-view'), search: byTestId('search-view'), detail: byTestId('recipe-detail') };
  var els = {
    setupHeading: doc.getElementById('setup-heading'),
    setupForm: doc.getElementById('setup-form'),
    genreList: doc.getElementById('genre-list'),
    seasoningList: doc.getElementById('seasoning-list'),
    cancel: byTestId('setup-cancel'),
    summary: byTestId('settings-summary'),
    openSettings: byTestId('open-settings'),
    searchForm: doc.getElementById('search-form'),
    input: byTestId('ingredient-input'),
    results: byTestId('results'),
    detailTitle: byTestId('detail-title'),
    detailMinutes: byTestId('detail-minutes'),
    detailIngredients: doc.getElementById('detail-ingredients'),
    detailSteps: doc.getElementById('detail-steps'),
    back: byTestId('detail-back')
  };

  var labelById = {};
  app.GENRES.forEach(function (g) { labelById[g.id] = g.label; });
  app.ITEMS.forEach(function (i) { labelById[i.id] = i.label; });
  var recipeById = {};
  app.RECIPES.forEach(function (r) { recipeById[r.id] = r; recipeNameById[r.id] = r.name; });

  function make(tag, className, text) {
    var node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function show(name) {
    Object.keys(views).forEach(function (key) { views[key].hidden = key !== name; });
  }

  function buildCheckbox(testid, value, label) {
    var wrap = make('label', 'check');
    var box = doc.createElement('input');
    box.type = 'checkbox';
    box.value = value;
    box.setAttribute('data-testid', testid);
    wrap.appendChild(box);
    wrap.appendChild(make('span', '', label));
    return wrap;
  }

  function buildForm() {
    app.GENRES.forEach(function (g) {
      els.genreList.appendChild(buildCheckbox('genre-checkbox', g.id, g.label));
    });
    app.ITEMS.filter(function (i) { return i.type === 'seasoning'; }).forEach(function (i) {
      els.seasoningList.appendChild(buildCheckbox('seasoning-checkbox', i.id, i.label));
    });
  }

  function applySettingsToForm() {
    Array.prototype.forEach.call(doc.querySelectorAll('[data-testid="genre-checkbox"]'), function (box) {
      box.checked = settings.genres.indexOf(box.value) >= 0;
    });
    Array.prototype.forEach.call(doc.querySelectorAll('[data-testid="seasoning-checkbox"]'), function (box) {
      box.checked = settings.seasonings.indexOf(box.value) >= 0;
    });
  }

  function checkedValues(testid) {
    return Array.prototype.filter.call(doc.querySelectorAll('[data-testid="' + testid + '"]'), function (b) { return b.checked; })
      .map(function (b) { return b.value; });
  }

  function renderSummary() {
    clear(els.summary);
    var genres = settings.genres.length ? settings.genres.map(function (id) { return labelById[id]; }).join('、') : '指定なし';
    var seasonings = settings.seasonings.length ? settings.seasonings.map(function (id) { return labelById[id]; }).join('、') : '未登録';
    els.summary.appendChild(make('span', 'summary-line', '好きなジャンル：' + genres));
    els.summary.appendChild(make('span', 'summary-line', '調味料：' + seasonings));
  }

  function showSetup(moveFocus) {
    applySettingsToForm();
    els.cancel.hidden = !settings.configured;
    show('setup');
    if (moveFocus) els.setupHeading.focus();
  }

  function showSearch() {
    renderSummary();
    show('search');
  }

  function renderNoMatch() {
    var box = make('div', 'message');
    box.setAttribute('data-testid', 'no-match');
    box.appendChild(make('p', '', '今ある材料では、作れる料理が見つかりませんでした。'));
    box.appendChild(make('p', '', '食材を足すか、家にある調味料の登録を見直してみてください。'));
    var button = make('button', 'secondary', '調味料の設定を見直す');
    button.type = 'button';
    button.addEventListener('click', function () { showSetup(true); });
    box.appendChild(button);
    return box;
  }

  function renderCard(recipe, isPreferred) {
    var item = make('li');
    var card = make('button', 'recipe-card');
    card.type = 'button';
    card.setAttribute('data-testid', 'recipe-card');
    card.setAttribute('data-recipe-id', recipe.id);
    card.appendChild(make('span', 'card-name', recipe.name));
    card.appendChild(make('span', 'card-meta', labelById[recipe.genre] + '・約' + recipe.minutes + '分'));
    if (isPreferred) {
      var badge = make('span', 'badge', '好みのジャンル');
      badge.setAttribute('data-testid', 'preferred-badge');
      card.appendChild(badge);
    }
    card.addEventListener('click', function () { openDetail(recipe.id); });
    item.appendChild(card);
    return item;
  }

  function renderAssist(result) {
    var have = result.recognized.concat(settings.seasonings.filter(function (id) { return result.recognized.indexOf(id) < 0; }));
    var misses = app.nearMisses({ have: have, genres: settings.genres, maxMissing: 2 }).slice(0, 5);
    if (misses.length) {
      var box = make('div', 'assist');
      box.setAttribute('data-testid', 'near-miss-list');
      box.appendChild(make('h3', '', 'あと少しで作れる料理'));
      var ul = make('ul', 'assist-list');
      misses.forEach(function (m) {
        var li = make('li', '', recipeById[m.recipeId].name + '：あと' + m.missing.map(function (id) { return labelById[id]; }).join('、'));
        li.setAttribute('data-testid', 'near-miss-item');
        li.setAttribute('data-recipe-id', m.recipeId);
        ul.appendChild(li);
      });
      box.appendChild(ul);
      els.results.appendChild(box);
    }
    var plan = app.plan({ have: have, budget: 3, only: 'any' });
    if (plan.gain > 0) {
      var p = make('p', 'assist', '買い足すなら：' + plan.add.map(function (id) { return labelById[id]; }).join('、')
        + '。作れるようになる料理：' + plan.unlocks.map(function (id) { return recipeNameById[id]; }).join('、'));
      p.setAttribute('data-testid', 'shopping-plan');
      els.results.appendChild(p);
    }
  }

  function renderResults(result) {
    clear(els.results);
    if (result.status === 'empty-input') {
      var empty = make('div', 'message');
      empty.setAttribute('data-testid', 'empty-input');
      empty.appendChild(make('p', '', '食材を入力してください。例：卵、ご飯、玉ねぎ'));
      els.results.appendChild(empty);
      return;
    }
    if (result.status === 'ok') {
      var count = make('p', 'result-count', '作れる料理：' + result.matches.length + '品');
      count.setAttribute('data-testid', 'result-count');
      els.results.appendChild(count);
    }
    if (result.unrecognized.length) {
      var notice = make('p', 'notice', '次の言葉は登録されていないため、使っていません：' + result.unrecognized.join('、'));
      notice.setAttribute('data-testid', 'unrecognized-notice');
      els.results.appendChild(notice);
    }
    if (result.status === 'no-match') {
      els.results.appendChild(renderNoMatch());
      renderAssist(result);
      return;
    }
    var list = make('ul', 'card-list');
    result.matches.forEach(function (id) {
      list.appendChild(renderCard(recipeById[id], result.preferred.indexOf(id) >= 0));
    });
    els.results.appendChild(list);
    renderAssist(result);
  }

  function ingredientLine(entry) {
    var label = entry.id ? labelById[entry.id] : entry.label;
    return label + '\u3000' + entry.amount + (entry.kind === 'optional' ? '（なくてもOK）' : '');
  }

  function openDetail(recipeId) {
    var recipe = recipeById[recipeId];
    openedRecipeId = recipeId;
    els.detailTitle.textContent = recipe.name;
    els.detailMinutes.textContent = '調理時間の目安：約' + recipe.minutes + '分';
    clear(els.detailIngredients);
    recipe.ingredients.forEach(function (entry) {
      var li = make('li', '', ingredientLine(entry));
      li.setAttribute('data-testid', 'detail-ingredient');
      els.detailIngredients.appendChild(li);
    });
    clear(els.detailSteps);
    recipe.steps.forEach(function (step) {
      var li = make('li', '', step);
      li.setAttribute('data-testid', 'detail-step');
      els.detailSteps.appendChild(li);
    });
    show('detail');
    els.detailTitle.focus();
  }

  function backToList() {
    show('search');
    var cards = els.results.querySelectorAll('[data-testid="recipe-card"]');
    for (var i = 0; i < cards.length; i += 1) {
      if (cards[i].getAttribute('data-recipe-id') === openedRecipeId) { cards[i].focus(); return; }
    }
    els.input.focus();
  }

  els.setupForm.addEventListener('submit', function (event) {
    event.preventDefault();
    settings = app.sanitizeSettings({
      version: app.SCHEMA_VERSION,
      configured: true,
      genres: checkedValues('genre-checkbox'),
      seasonings: checkedValues('seasoning-checkbox')
    });
    app.saveSettings(store, settings);
    showSearch();
    els.input.focus();
  });

  els.cancel.addEventListener('click', function () {
    showSearch();
    els.input.focus();
  });

  els.openSettings.addEventListener('click', function () { showSetup(true); });

  els.searchForm.addEventListener('submit', function (event) {
    event.preventDefault();
    renderResults(app.search({ input: els.input.value, seasonings: settings.seasonings, genres: settings.genres }));
    els.results.focus();
  });

  els.back.addEventListener('click', backToList);

  buildForm();
  if (settings.configured) showSearch();
  else showSetup(false);
}());
