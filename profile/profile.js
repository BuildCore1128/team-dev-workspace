(function () {
  'use strict';

  const byId = (id) => document.getElementById(id);
  const view = byId('profile-view');
  const app = window.RecipeApp;
  const core = window.ProfileCore ?? app;
  if (!view || typeof app?.getLocalStorage !== 'function' || typeof core?.loadProfile !== 'function') return;

  const {
    ALLERGENS, PROFILE_GOALS, PROFILE_ERRORS, emptyProfile, sanitizeProfile,
    loadProfile, saveProfile, setAllergens, setGoals, setServings, setMaxMinutes, addAvoid, removeAvoid,
  } = core;
  const store = app.getLocalStorage(window);
  let profile = loadProfile(store);
  let draft = profile;

  const form = byId('profile-form');
  const avoidInput = byId('profile-avoid-input');
  const avoidError = byId('profile-avoid-error');
  const avoidList = byId('profile-avoid-list');
  const avoidCount = byId('profile-avoid-count');
  const goalChoices = byId('profile-goals');
  const goalError = byId('profile-goal-error');
  const servings = byId('profile-servings');
  const servingsError = byId('profile-servings-error');
  const minutes = byId('profile-minutes');
  const minutesError = byId('profile-minutes-error');
  const warning = byId('profile-storage-warning');

  function createChoices(container, testId, entries) {
    return entries.map(([id, label]) => {
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = id;
      input.dataset.testid = testId;
      const wrapper = document.createElement('label');
      wrapper.append(input, label);
      container.append(wrapper);
      return input;
    });
  }

  const allergens = createChoices(byId('profile-allergens'), 'profile-allergen',
    Object.entries(ALLERGENS).map(([id, { label }]) => [id, label]));
  const goals = createChoices(goalChoices, 'profile-goal', Object.entries(PROFILE_GOALS));

  function checkedValues(choices) {
    return choices.filter((input) => input.checked).map((input) => input.value);
  }

  function showMessage(notice, message) {
    notice.textContent = message;
    notice.hidden = !message;
  }

  function showError(input, notice, message = '') {
    input.setAttribute('aria-invalid', String(Boolean(message)));
    showMessage(notice, message);
  }

  function renderAvoids() {
    avoidList.replaceChildren(...draft.avoid.map(({ name }, index) => {
      const item = document.createElement('li');
      item.dataset.testid = 'profile-avoid-item';
      const label = document.createElement('span');
      label.textContent = name;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.dataset.testid = 'profile-avoid-remove';
      remove.textContent = '削除';
      remove.setAttribute('aria-label', `「${name}」を削除`);
      remove.addEventListener('click', () => {
        draft = removeAvoid(draft, index);
        renderAvoids();
        showError(avoidInput, avoidError);
        avoidInput.focus();
      });
      item.append(label, remove);
      return item;
    }));
    avoidCount.textContent = `${draft.avoid.length} / 30`;
  }

  function renderDraft(next) {
    draft = next;
    for (const input of allergens) input.checked = draft.allergens.includes(input.value);
    for (const input of goals) input.checked = draft.goals.includes(input.value);
    avoidInput.value = '';
    servings.value = draft.servings ?? '';
    minutes.value = draft.maxMinutes ?? '';
    showError(avoidInput, avoidError);
    showMessage(goalError, '');
    showError(servings, servingsError);
    showError(minutes, minutesError);
    renderAvoids();
  }

  function addAvoidName() {
    const result = addAvoid(draft, avoidInput.value);
    if (result.ok) {
      draft = result.profile;
      avoidInput.value = '';
      renderAvoids();
      showError(avoidInput, avoidError);
      avoidInput.focus();
    } else {
      const message = result.code === 'duplicate'
        ? PROFILE_ERRORS.duplicate(result.existingName)
        : PROFILE_ERRORS[result.code];
      showError(avoidInput, avoidError, message);
    }
  }

  function close() {
    renderDraft(profile);
    view.dispatchEvent(new Event('profile-close'));
  }

  byId('open-profile').addEventListener('click', () => {
    renderDraft(profile);
    view.dispatchEvent(new Event('profile-open'));
  });
  byId('profile-back').addEventListener('click', close);
  byId('profile-clear').addEventListener('click', () => renderDraft({ ...emptyProfile(), genres: profile.genres }));
  byId('profile-avoid-add').addEventListener('click', addAvoidName);
  avoidInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    addAvoidName();
  });

  goalChoices.addEventListener('change', (event) => {
    const result = setGoals(draft, checkedValues(goals));
    if (!result.ok) event.target.checked = false;
    showMessage(goalError, result.ok ? '' : PROFILE_ERRORS[result.code]);
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const checks = [
      [setAllergens, checkedValues(allergens), allergens[0]],
      [setGoals, checkedValues(goals), goals[0], goalError],
      [setServings, servings.value, servings, servingsError],
      [setMaxMinutes, minutes.value, minutes, minutesError],
    ];
    let next = draft;
    let firstInvalid;
    for (const [update, value, input, notice] of checks) {
      const result = update(next, value);
      if (result.ok) next = result.profile;
      else firstInvalid ??= input;
      if (notice) showError(input, notice, result.ok ? '' : PROFILE_ERRORS[result.code]);
    }
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    profile = next;
    const stored = saveProfile(store, profile);
    showMessage(warning, stored ? '' : 'この端末では保存できません。ページを閉じると消えます。');
    view.dispatchEvent(new Event('profile-change'));
    if (stored) close();
  });

  window.ProfileUI = { getProfile: () => sanitizeProfile(profile) };
}());
