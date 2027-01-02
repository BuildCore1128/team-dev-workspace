(function () {
  'use strict';

  const apiBase = window.RecommendConfig?.apiBase;
  if (!apiBase || !window.PhotoCore || !window.PantryUI) return;

  const {
    validateFile, validImageSignature, resizeDimensions, validBase64, validResponse,
    candidateToPantry, fallbackFor, NO_FOOD_MESSAGE,
  } = window.PhotoCore;
  const { ITEMS, addItem } = window.RecipeApp;
  const labels = new Map(ITEMS.map(({ id, label }) => [id, label]));
  const byId = (id) => document.getElementById(id);
  const view = byId('photo-view');
  const form = byId('photo-form');
  const kinds = byId('photo-kind');
  const file = byId('photo-file');
  const submit = byId('photo-submit');
  const loading = byId('photo-loading');
  const error = byId('photo-error');
  const review = byId('photo-review');
  const candidates = byId('photo-candidates');
  const register = byId('photo-register');
  const result = byId('photo-result');
  const search = byId('photo-to-search');
  const storageWarning = byId('photo-storage-warning');
  let entry, pantryAccess, preparing, image, reading;
  let rows = [];
  let registeredNames = [];
  let message = '';
  let blockedUntil = 0;
  let blockedMessage = '';

  const selectedKind = () => form.elements['photo-kind'].value;

  function showMessage(node, text) {
    node.hidden = !text;
    if (node.textContent !== text) node.textContent = text;
  }

  function updateForm() {
    const blocked = Date.now() < blockedUntil;
    const busy = Boolean(reading);
    file.disabled = kinds.disabled = busy;
    submit.disabled = busy || blocked || !image || !selectedKind();
    loading.textContent = busy ? '読み取っています…' : '';
    showMessage(error, message || (blocked ? blockedMessage : ''));
  }

  function updateReview() {
    review.hidden = rows.length === 0;
    register.disabled = !rows.some(({ include }) => include.checked);
    search.hidden = registeredNames.length === 0;
  }

  function clearReview() {
    rows = [];
    registeredNames = [];
    candidates.replaceChildren();
    result.textContent = '';
    showMessage(storageWarning, '');
    updateReview();
  }

  async function prepareImage(source) {
    const header = new Uint8Array(await source.slice(0, 12).arrayBuffer());
    if (!validImageSignature(source.type, header)) return null;

    const bitmap = await createImageBitmap(source);
    const canvas = document.createElement('canvas');
    try {
      const size = resizeDimensions(bitmap.width, bitmap.height);
      if (!size) return null;
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext('2d', { alpha: false });
      context.fillStyle = '#fff';
      context.fillRect(0, 0, size.width, size.height);
      context.drawImage(bitmap, 0, 0, size.width, size.height);
    } finally {
      bitmap.close();
    }

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    if (blob?.type !== 'image/jpeg') return null;
    const encoded = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    const data = encoded.slice(encoded.indexOf(',') + 1);
    return validBase64(data) ? { mimeType: blob.type, data } : null;
  }

  file.addEventListener('change', async () => {
    if (reading) return;
    preparing = image = null;
    clearReview();
    const source = file.files[0];
    const code = source && validateFile(source);
    message = code ? fallbackFor(code).message : '';
    updateForm();
    if (!source || code) return;

    const preparation = prepareImage(source);
    preparing = preparation;
    const prepared = await preparation.catch(() => null);
    if (preparing !== preparation) return;
    preparing = null;
    image = prepared;
    if (!image) message = fallbackFor('image_unreadable').message;
    updateForm();
  });

  kinds.addEventListener('change', updateForm);

  function element(tag, testId, text = '') {
    const node = document.createElement(tag);
    if (testId) node.dataset.testid = testId;
    node.textContent = text;
    return node;
  }

  function field(testId, caption, value, id) {
    const input = element('input', testId);
    input.type = 'text';
    input.id = `${testId}-${id}`;
    input.value = value ?? '';
    const label = element('label', null, caption);
    label.htmlFor = input.id;
    const group = element('div');
    group.className = 'photo-field';
    group.append(label, input);
    return { input, group };
  }

  function candidateRow(candidate) {
    const { id, confident } = candidate;
    const { name, quantity, unit } = candidateToPantry(candidate);
    const row = element('li', 'photo-candidate');
    row.append(element('p', 'photo-candidate-original', candidate.name));
    if (!confident) row.append(element('p', 'photo-candidate-uncertain', '確認が必要'));

    const nameField = field('photo-candidate-name', '食材の名前', name, id);
    const quantityField = field('photo-candidate-quantity', '量', quantity, id);
    quantityField.input.inputMode = 'decimal';
    const unitField = field('photo-candidate-unit', '単位', unit, id);
    const amount = element('div');
    amount.className = 'photo-amount';
    amount.append(quantityField.group, unitField.group);
    const unset = element('p', 'photo-candidate-unset', '量は未設定');
    unset.hidden = quantity !== null;
    quantityField.input.addEventListener('input', () => {
      unset.hidden = quantityField.input.value.trim() !== '';
    });
    row.append(nameField.group, amount, unset);

    const include = element('input', 'photo-candidate-include');
    include.type = 'checkbox';
    include.checked = confident;
    const label = element('label');
    label.className = 'photo-include';
    label.append(include, '登録する');
    const rowError = element('p', 'photo-candidate-error');
    rowError.className = 'notice';
    rowError.setAttribute('role', 'alert');
    rowError.hidden = true;
    row.append(label, rowError);
    return {
      row, include, error: rowError,
      name: nameField.input, quantity: quantityField.input, unit: unitField.input,
    };
  }

  function showCandidates(list) {
    rows = list.map(candidateRow);
    candidates.replaceChildren(...rows.map(({ row }) => row));
    updateReview();
    if (rows.length > 0) {
      byId('photo-review-title').focus();
    } else {
      result.textContent = NO_FOOD_MESSAGE;
      result.focus();
    }
  }

  function wakeAfterCooldown() {
    const remaining = blockedUntil - Date.now();
    if (remaining > 0) {
      window.setTimeout(wakeAfterCooldown, Math.min(remaining, 2_147_483_647));
    } else {
      if (message === blockedMessage) message = '';
      updateForm();
    }
  }

  function showReadError(data) {
    const details = data?.error;
    const knownShape = details && Object.keys(data).length === 1 &&
      typeof details.code === 'string' && typeof details.message === 'string' &&
      Object.keys(details).every((key) => ['code', 'message', 'retryAfterSeconds'].includes(key));
    const code = knownShape && !['file_type', 'file_size', 'image_unreadable'].includes(details.code) ? details.code : undefined;
    const fallback = fallbackFor(code, details?.retryAfterSeconds);
    message = fallback.message;
    if (fallback.blockMs) {
      blockedUntil = Date.now() + fallback.blockMs;
      blockedMessage = message;
      if (Number.isFinite(blockedUntil)) wakeAfterCooldown();
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const kind = selectedKind();
    if (event.submitter !== submit || view.hidden || reading || !kind || !image || Date.now() < blockedUntil) return;

    clearReview();
    message = '';
    const controller = new AbortController();
    reading = controller;
    const timer = window.setTimeout(() => controller.abort(), 30_000);
    updateForm();

    let response, data;
    try {
      response = await fetch(`${apiBase}/api/vision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        body: JSON.stringify({ kind, image }),
        signal: controller.signal,
      });
      data = await response.json();
    } catch {
      // 通信失敗と JSON の読み取り失敗には、同じ文言を表示する。
    } finally {
      window.clearTimeout(timer);
    }
    if (reading !== controller) return;
    reading = null;

    if (response?.status === 200 && validResponse(data, kind)) {
      image = null;
      file.value = '';
      updateForm();
      showCandidates(data.candidates);
    } else {
      showReadError(response?.ok === false ? data : null);
      updateForm();
      if (document.activeElement === document.body && !submit.disabled) submit.focus();
    }
  });

  candidates.addEventListener('change', updateReview);
  register.addEventListener('click', () => {
    let pantry = pantryAccess.getPantry();
    let added = 0;
    let failed = 0;
    rows = rows.filter(({ row, include, error: rowError, name, quantity, unit }) => {
      showMessage(rowError, '');
      if (!include.checked) return true;
      const outcome = addItem(pantry, { name: name.value, quantity: quantity.value, unit: unit.value });
      if (!outcome.ok) {
        let reason = pantryAccess.messages[outcome.code];
        if (outcome.code === 'duplicate') {
          const existing = pantry.items.find(({ id }) => id === outcome.existingId);
          reason = `「${existing.name}」はすでに登録されています。量を変えるときは、一覧の「編集」を使ってください。`;
        }
        showMessage(rowError, reason);
        failed += 1;
        return true;
      }
      pantry = outcome.pantry;
      registeredNames.push(labels.get(outcome.item.ingredientId) ?? outcome.item.name);
      added += 1;
      row.remove();
      return false;
    });
    if (added) showMessage(storageWarning, pantryAccess.savePantry(pantry));
    result.textContent = `${added} 品を登録しました（${failed} 品は登録できませんでした）`;
    updateReview();
    result.focus();
  });

  function leave(destination, focusTarget) {
    reading?.abort();
    reading = preparing = image = null;
    entry = pantryAccess = null;
    form.reset();
    message = '';
    clearReview();
    updateForm();
    view.hidden = true;
    destination.hidden = false;
    focusTarget.focus();
  }

  byId('photo-back').addEventListener('click', () => leave(entry.closest('section'), entry));
  search.addEventListener('click', () => {
    const input = byId('ingredient-input');
    input.value = registeredNames.join('、');
    leave(byId('search-view'), input);
  });

  window.PhotoUI = {
    open(button, access) {
      entry = button;
      pantryAccess = access;
      updateForm();
      view.dispatchEvent(new Event('photo-open'));
    },
  };
  byId('open-photo').hidden = byId('pantry-open-photo').hidden = false;
}());
