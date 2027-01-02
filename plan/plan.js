(function () {
  'use strict';

  const byId = (id) => document.getElementById(id);
  const view = byId('plan-view');
  const app = window.RecipeApp;
  const ui = window.PlanUICore;
  const required = ['getLocalStorage', 'loadPlan', 'savePlan', 'setSlot', 'clearSlot',
    'emptyPlan', 'evaluatePlan', 'shoppingList', 'suggestPlan', 'formatQuantity'];
  if (!view || !ui || !Array.isArray(app?.RECIPES) || required.some((name) => typeof app[name] !== 'function')) return;

  const { RECIPES, getLocalStorage, loadPlan, savePlan, setSlot, clearSlot, emptyPlan,
    evaluatePlan, shoppingList, suggestPlan, formatQuantity } = app;
  const { mealLabel, statusLabel, usesText, summaryText, shoppingLine, shoppingText,
    visibleSlots, hiddenSlotCount, pantryFromItems, nutritionDayViews } = ui;
  const store = getLocalStorage(window);
  const recipes = new Map(RECIPES.map((recipe) => [recipe.id, recipe]));
  const dayList = byId('plan-days');
  const servings = byId('plan-servings');
  const servingsError = byId('plan-servings-error');
  const evaluation = byId('plan-evaluation');
  const shopping = byId('plan-shopping-list');
  const copyButton = byId('plan-shopping-copy');
  const copyStatus = byId('plan-copy-status');
  const copyField = byId('plan-shopping-text');
  const saveButton = byId('plan-shopping-save');
  const saveStatus = byId('plan-shopping-save-status');
  const suggestButton = byId('plan-suggest');
  const confirmation = byId('plan-suggest-confirm');
  const suggestCancel = byId('plan-suggest-cancel');
  const invalidServings = '人数は 1〜10 の整数で入力してください。';
  const storageWarning = 'この端末では保存できません。ページを閉じると消えます。';
  let plan = loadPlan(store);
  let days = 1;
  let picker;
  let memo = '';
  let shoppingRows = [];
  let copyRequest = 0;

  function element(tag, testId, text = '') {
    const node = document.createElement(tag);
    if (testId) node.dataset.testid = testId;
    node.textContent = text;
    return node;
  }

  function button(testId, label, action) {
    const node = element('button', testId, label);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function showMessage(node, message = '') {
    node.textContent = message;
    node.hidden = !message;
  }

  function showError(input, message = '', invalid = Boolean(message)) {
    input.setAttribute('aria-invalid', String(invalid));
    showMessage(servingsError, message);
    if (message) input.focus();
  }

  function getProfile() {
    try {
      return window.ProfileUI?.getProfile() ?? null;
    } catch {
      return null;
    }
  }

  function screenRecipe(profile, recipe) {
    return profile && window.ProfileUICore?.screenRecipe?.(profile, recipe);
  }

  function getPantry() {
    return pantryFromItems(window.PantryUI?.getItems());
  }

  function parseServings(input) {
    const value = input.value.normalize('NFKC').trim();
    return /^[0-9]+$/.test(value) ? Number(value) : NaN;
  }

  function closePicker(restoreFocus = false) {
    if (!picker) return;
    const { node, trigger } = picker;
    picker = undefined;
    servings.after(servingsError);
    showError(servings);
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('aria-controls');
    node.remove();
    if (restoreFocus) trigger.focus();
  }

  function focusPick(day, meal) {
    dayList.querySelector(`[data-day="${day}"][data-meal="${meal}"] [data-testid="plan-pick"]`)?.focus();
  }

  function save(next) {
    plan = next;
    showMessage(byId('plan-storage-warning'), savePlan(store, plan) ? '' : storageWarning);
    render();
  }

  function openPicker(day, meal, trigger) {
    if (picker?.trigger === trigger) {
      closePicker(true);
      return;
    }
    closePicker();
    confirmation.hidden = true;
    const node = element('div', 'plan-picker');
    node.id = 'plan-picker';
    const input = element('input', 'plan-pick-servings');
    input.type = 'text';
    input.inputMode = 'numeric';
    input.id = 'plan-pick-servings';
    input.value = servings.value;
    input.setAttribute('aria-describedby', servingsError.id);
    const label = element('label', null, '人数（1〜10）');
    label.htmlFor = input.id;
    const list = element('ul');
    const profile = getProfile();
    for (const recipe of RECIPES) {
      const row = element('li');
      const result = screenRecipe(profile, recipe);
      if (result?.blocked) {
        row.dataset.testid = 'plan-pick-blocked';
        row.textContent = `${recipe.name}：条件に合いません（${result.reasons.join('・')}）`;
      } else {
        const choose = button('plan-pick-recipe', `${recipe.name}　約${recipe.minutes}分`, () => {
          if (screenRecipe(getProfile(), recipe)?.blocked) {
            showError(input, 'この枠には入れられません。', false);
            return;
          }
          const next = setSlot(plan, day, meal, { recipeId: recipe.id, servings: parseServings(input) });
          if (!next.ok) {
            const badServings = next.code === 'invalid_servings';
            showError(input, badServings ? invalidServings : 'この枠には入れられません。', badServings);
            return;
          }
          save(next.plan);
          focusPick(day, meal);
        });
        row.append(choose);
        if (profile?.maxMinutes != null && recipe.minutes > profile.maxMinutes) {
          const badge = element('span', 'plan-pick-time-badge', `時間の条件（${profile.maxMinutes} 分）を超えます`);
          badge.className = 'badge';
          badge.id = `plan-pick-time-${recipe.id}`;
          choose.setAttribute('aria-describedby', badge.id);
          row.append(badge);
        }
      }
      list.append(row);
    }
    showError(servings);
    input.addEventListener('input', () => showError(input));
    node.append(label, input, servingsError, list, button('plan-pick-close', 'とじる', () => closePicker(true)));
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-controls', node.id);
    trigger.parentElement.after(node);
    picker = { node, trigger };
    input.focus();
  }

  function renderNutritionDay({ day, state, rows, partial, uncounted, piece }) {
    const region = element('div', 'plan-nutrition-day');
    region.dataset.day = day;
    if (state === 'numbers') {
      const list = element('ul');
      list.append(...rows.map(({ text }) => element('li', 'plan-nutrient', text)));
      region.append(element('h4', null, '栄養の目安（この日の計画の人数ぶんの合計）'), list);
    } else {
      region.append(element('p', 'plan-nutrition-none', 'この日は、量が分かる材料がないため、栄養の目安は出せません。'));
    }
    if (partial) region.append(element('p', 'plan-nutrition-partial', partial));
    if (uncounted.length) {
      const list = element('ul', 'plan-nutrition-uncounted');
      list.append(...uncounted.map((text) => element('li', null, text)));
      region.append(list);
    }
    if (piece) region.append(element('p', 'plan-nutrition-piece', piece));
    return region;
  }

  function renderNutritionFooter({ note, sources }) {
    const footer = element('div', 'plan-nutrition-footer');
    footer.append(element('p', 'plan-nutrition-note', note),
      ...sources.map((text) => element('p', 'plan-nutrition-source', text)));
    evaluation.append(footer);
  }

  function renderDays(profile, nutritionDays) {
    const entries = [];
    for (const { day, meal, slot } of visibleSlots(plan, days)) {
      if (meal === 'breakfast') {
        const entry = element('li', 'plan-day');
        entry.className = 'plan-day';
        entry.append(element('h3', null, `${day} 日目`));
        entries.push(entry);
      }
      const label = mealLabel(meal);
      const cell = element('div', 'plan-slot');
      cell.dataset.day = day;
      cell.dataset.meal = meal;
      const recipe = recipes.get(slot?.recipeId);
      const name = slot ? `${recipe?.name ?? slot.recipeId}（${slot.servings} 人）` : '未設定';
      cell.append(element('h4', null, label), element('p', null, name));
      if (slot && !recipe) {
        cell.append(element('p', 'plan-unknown-recipe', 'この料理は、今は見つかりません'));
      } else if (recipe) {
        const result = screenRecipe(profile, recipe);
        if (result?.blocked) {
          cell.append(element('p', 'plan-slot-conflict', `この料理は、今の条件に合いません（${result.reasons.join('・')}）`));
        }
      }
      const actions = element('div');
      actions.className = 'actions';
      const pick = button('plan-pick', '料理を選ぶ', () => openPicker(day, meal, pick));
      pick.setAttribute('aria-expanded', 'false');
      actions.append(pick);
      if (slot) {
        const clear = button('plan-clear', 'はずす', () => {
          save(clearSlot(plan, day, meal));
          focusPick(day, meal);
        });
        clear.setAttribute('aria-label', `${day} 日目の${label}の料理をはずす`);
        actions.append(clear);
      }
      cell.append(actions);
      entries.at(-1).append(cell);
    }
    for (const dayView of nutritionDays) entries[dayView.day - 1].append(renderNutritionDay(dayView));
    dayList.replaceChildren(...entries);
    byId('plan-hidden-note').hidden = hiddenSlotCount(plan, days) === 0;
  }

  function renderEvaluation(result) {
    if (!result.slots.length) {
      evaluation.replaceChildren(element('p', 'plan-empty', '料理を選ぶか、「自動で提案する」を押してください。'));
      return;
    }
    const list = element('ul', 'plan-ingredients');
    for (const row of result.ingredients) {
      const item = element('li', 'plan-ingredient');
      item.dataset.status = row.status;
      const needed = formatQuantity({ quantity: row.need, unit: row.unit });
      const have = row.have == null ? '在庫の量は未設定' : `在庫 ${formatQuantity({ quantity: row.have, unit: row.unit })}`;
      item.append(element('strong', null, row.name), element('p', null, `必要 ${needed}／${have}`),
        element('p', null, statusLabel(row)));
      const uses = usesText(row.uses);
      if (uses) item.append(element('p', 'plan-uses', uses));
      list.append(item);
    }
    evaluation.replaceChildren(element('p', 'plan-summary', summaryText(result.summary)), list);
  }

  function renderShopping(result) {
    const list = shoppingList(result);
    shoppingRows = list;
    saveButton.hidden = !list.some(({ reason }) => reason === 'missing' || reason === 'short');
    saveStatus.textContent = '';
    shopping.replaceChildren(...list.map((item) => {
      const row = element('li', 'plan-shopping-item', shoppingLine(item));
      row.dataset.reason = item.reason;
      return row;
    }));
    shopping.hidden = !list.length;
    showMessage(byId('plan-shopping-empty'), list.length ? '' : (result.summary.unknown
      ? '確認が必要な材料があります。' : '買い足すものはありません。'));
    memo = shoppingText(list);
    copyButton.hidden = !memo;
    copyRequest += 1;
    copyField.hidden = true;
    copyField.value = '';
    copyStatus.textContent = '';
  }

  function render() {
    closePicker();
    showError(servings);
    confirmation.hidden = true;
    byId('plan-suggest-note').hidden = true;
    byId('plan-suggest-none').hidden = true;
    const nutrition = nutritionDayViews(plan, RECIPES, days, window.RecipeApp);
    renderDays(getProfile(), nutrition.days);
    const result = evaluatePlan(plan, getPantry(), RECIPES);
    renderEvaluation(result);
    if (nutrition.footer) renderNutritionFooter(nutrition.footer);
    renderShopping(result);
  }

  function suggestionServings() {
    const count = parseServings(servings);
    if (count >= 1 && count <= 10) return count;
    confirmation.hidden = true;
    showError(servings, invalidServings);
    return null;
  }

  function applySuggestion() {
    confirmation.hidden = true;
    const count = suggestionServings();
    if (count === null) return;
    const profile = getProfile();
    const { plan: proposal } = suggestPlan({
      pantry: getPantry(), recipes: RECIPES, days, servings: count, genres: [],
      allowed: (recipe) => !screenRecipe(profile, recipe)?.blocked,
      maxMinutes: profile?.maxMinutes ?? null,
    });
    if (Object.keys(proposal.slots).length) {
      const slots = { ...plan.slots };
      for (const { day, meal } of visibleSlots(plan, days)) delete slots[`${day}:${meal}`];
      save({ ...plan, slots: { ...slots, ...proposal.slots } });
      byId('plan-suggest-note').hidden = false;
    } else {
      byId('plan-suggest-note').hidden = true;
      byId('plan-suggest-none').hidden = false;
    }
    suggestButton.focus();
  }

  async function copyShopping() {
    const request = ++copyRequest;
    const text = memo;
    try {
      await navigator.clipboard.writeText(text);
      if (request !== copyRequest || view.hidden) return;
      copyField.hidden = true;
      copyStatus.textContent = 'コピーしました。';
    } catch {
      if (request !== copyRequest || view.hidden) return;
      copyStatus.textContent = '';
      copyField.value = text;
      copyField.hidden = false;
      copyField.focus();
      copyField.select();
    }
  }

  function open() {
    byId(`plan-days-${days}`).checked = true;
    servings.value = String(getProfile()?.servings ?? 2);
    render();
    view.dispatchEvent(new Event('plan-open'));
  }

  byId('open-plan').addEventListener('click', open);
  byId('plan-back').addEventListener('click', () => view.dispatchEvent(new Event('plan-close')));
  byId('plan-to-pantry').addEventListener('click', () => window.PantryUI?.open());
  for (const count of [1, 7]) {
    byId(`plan-days-${count}`).addEventListener('change', () => {
      days = count;
      render();
    });
  }
  servings.addEventListener('input', () => {
    if (!picker) showError(servings);
  });
  view.addEventListener('keydown', (event) => {
    if (!picker || event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    closePicker(true);
  });
  suggestButton.addEventListener('click', () => {
    closePicker();
    if (suggestionServings() === null) return;
    if (visibleSlots(plan, days).some(({ slot }) => slot)) {
      confirmation.hidden = false;
      suggestCancel.focus();
    } else {
      applySuggestion();
    }
  });
  suggestCancel.addEventListener('click', () => {
    confirmation.hidden = true;
    suggestButton.focus();
  });
  byId('plan-suggest-apply').addEventListener('click', applySuggestion);
  byId('plan-clear-all').addEventListener('click', () => save(emptyPlan()));
  copyButton.addEventListener('click', copyShopping);
  saveButton.addEventListener('click', () => {
    try {
      const { message } = window.ShoppingUI.addFromPlan(shoppingRows);
      saveStatus.replaceChildren(...message.map((line) => element('p', null, line)));
    } catch {
      saveStatus.replaceChildren(element('p', null, saveStatus.dataset.failureMessage));
    }
  });
  byId('plan-shopping-open').addEventListener('click', () => window.ShoppingUI?.open('plan'));
  window.PlanUI = { open };
}());
