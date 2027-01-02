(function () {
  'use strict';

  const TEXT = Object.freeze({
    add: '追加する',
    save: '保存する',
    bought: '買った',
    boughtLabel: (name) => `${name}を買った`,
    edit: '編集',
    remove: '削除',
    removeConfirm: '削除する',
    cancel: 'やめる',
    count: (total, bought) => bought ? `${total}品（うち買った${bought}品）` : `${total}品`,
    clearConfirm: (n) => `買った印のある${n}品を、リストから消します。`,
    copied: 'コピーしました。',
    storageWarning: 'この端末では保存できません。ページを閉じると消えます。',
    empty_name: '買うものの名前を入力してください。',
    invalid_name: 'この名前は使えません。',
    name_too_long: '名前は40文字までです。',
    invalid_quantity: '量は0より大きい数で入力してください（1,000,000まで）。',
    unit_required: '量を入れるときは、単位（g・ml・個など）も入力してください。',
    quantity_required: '単位を入れるときは、量も入力してください。',
    invalid_unit: '単位は8文字までです。',
    limit: '入れられるのは100品までです。',
    not_found: 'その項目は見つかりませんでした。',
    duplicate: (name) => `「${name}」はすでに入っています。量を変えるときは、一覧の「編集」を使ってください。`,
    planAdded: (n) => n ? `${n}品を買い物リストに入れました。` : '入れたものはありません。',
    planSkipped: Object.freeze({
      already: (name) => `「${name}」は、すでに入っています。`,
      already_bought: (name) => `「${name}」は、すでに入っています（買った印がついています）。`,
      check: (name) => `「${name}」は、在庫の量を確認する材料なので、入れていません（買う量が分からないため）。`,
      invalid: (name) => `「${name}」は、入れられませんでした（名前や量が使えない形です）。`,
      limit: (name) => `「${name}」は、入れられませんでした（リストがいっぱいです。100品まで）。`,
    }),
  });

  const { getLocalStorage, formatQuantity } = window.RecipeApp;
  const {
    loadShoppingList, saveShoppingList, addShoppingItem, updateShoppingItem, toggleShoppingItem,
    removeShoppingItem, clearBoughtItems, mergePlanRows, memoText, counts,
  } = window.ShoppingCore;
  const store = getLocalStorage(window);
  let list = loadShoppingList(store);
  let editingId = null;
  let from = 'search';
  let copyRequest = 0;

  const byId = (id) => document.getElementById(id);
  const view = byId('shopping-view');
  const form = byId('shopping-form');
  const name = byId('shopping-name');
  const quantity = byId('shopping-quantity');
  const unit = byId('shopping-unit');
  const submit = byId('shopping-submit');
  const cancel = byId('shopping-cancel-edit');
  const error = byId('shopping-error');
  const warning = byId('shopping-storage-warning');
  const count = byId('shopping-count');
  const empty = byId('shopping-empty');
  const rows = byId('shopping-list');
  const copy = byId('shopping-copy');
  const copyStatus = byId('shopping-copy-status');
  const copyField = byId('shopping-text');
  const clear = byId('shopping-clear-bought');
  const clearPrompt = byId('shopping-clear-prompt');
  const clearMessage = byId('shopping-clear-message');
  const clearConfirm = byId('shopping-clear-bought-confirm');
  const errorFields = {
    invalid_quantity: quantity,
    quantity_required: quantity,
    unit_required: unit,
    invalid_unit: unit,
  };

  function element(tag, testId, text = '') {
    const node = document.createElement(tag);
    if (testId) node.dataset.testid = testId;
    node.textContent = text;
    return node;
  }

  function button(testId, text, onClick) {
    const node = element('button', testId, text);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  }

  function rowControl(id, control) {
    return rows.querySelector(`[data-item-id="${id}"] [data-testid="shopping-${control}"]`);
  }

  function setError(message) {
    error.hidden = !message;
    error.textContent = message;
  }

  function setEditing(item) {
    editingId = item?.id ?? null;
    name.value = item?.name ?? '';
    quantity.value = item?.quantity?.toLocaleString('en-US', {
      useGrouping: false, maximumSignificantDigits: 17,
    }) ?? '';
    unit.value = item?.unit === 'piece' ? '個' : (item?.unit ?? '');
    submit.textContent = item ? TEXT.save : TEXT.add;
    cancel.hidden = !item;
    setError('');
  }

  function cancelEdit() {
    const edit = rowControl(editingId, 'edit');
    setEditing(null);
    (edit ?? name).focus();
  }

  function focusNext(index) {
    const next = list.items[index];
    (next ? rowControl(next.id, 'edit') : name).focus();
  }

  function itemRow(item, index) {
    const row = element('li', 'shopping-item');
    row.dataset.itemId = item.id;
    if (item.checked) row.dataset.checked = 'true';

    const label = element('label', null, TEXT.bought);
    label.className = 'shopping-bought-label';
    const checkbox = element('input', 'shopping-bought');
    checkbox.type = 'checkbox';
    checkbox.checked = item.checked;
    checkbox.setAttribute('aria-label', TEXT.boughtLabel(item.name));
    checkbox.addEventListener('change', () => {
      save(toggleShoppingItem(list, item.id));
      rowControl(item.id, 'bought').focus();
    });
    label.prepend(checkbox);

    const actions = element('div');
    actions.className = 'actions';
    const edit = button('shopping-edit', TEXT.edit, () => {
      setEditing(item);
      name.focus();
    });
    const remove = button('shopping-delete', TEXT.remove, () => setConfirming(true));
    const confirm = button('shopping-delete-confirm', TEXT.removeConfirm, () => {
      if (editingId === item.id) setEditing(null);
      save(removeShoppingItem(list, item.id));
      focusNext(index);
    });
    const abort = button('shopping-delete-cancel', TEXT.cancel, () => setConfirming(false));

    function setConfirming(confirming) {
      remove.hidden = confirming;
      confirm.hidden = abort.hidden = !confirming;
      (confirming ? confirm : remove).focus();
    }

    confirm.hidden = abort.hidden = true;
    actions.append(edit, remove, confirm, abort);
    row.append(label, element('strong', 'shopping-item-name', item.name),
      element('p', 'shopping-item-qty', formatQuantity(item)), actions);
    return row;
  }

  function render() {
    const { total, bought } = counts(list);
    count.textContent = TEXT.count(total, bought);
    empty.hidden = total > 0;
    rows.replaceChildren(...list.items.map(itemRow));
    copy.hidden = total === bought;
    clear.hidden = bought === 0;
    clearPrompt.hidden = true;
    clearMessage.textContent = '';
    copyRequest += 1;
    copyStatus.textContent = '';
    copyField.hidden = true;
    copyField.value = '';
  }

  function save(next) {
    list = next;
    const saved = saveShoppingList(store, list);
    warning.hidden = saved;
    warning.textContent = saved ? '' : TEXT.storageWarning;
    render();
    return saved;
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const fields = { name: name.value, quantity: quantity.value, unit: unit.value };
    const result = editingId ? updateShoppingItem(list, editingId, fields) : addShoppingItem(list, fields);
    if (!result.ok) {
      if (result.code === 'duplicate') {
        const existing = list.items.find(({ id }) => id === result.existingId);
        setError(TEXT.duplicate(existing.name));
        rowControl(existing.id, 'edit').focus();
      } else {
        setError(TEXT[result.code]);
        (errorFields[result.code] ?? name).focus();
      }
      return;
    }
    save(result.list);
    setEditing(null);
    name.focus();
  });

  cancel.addEventListener('click', cancelEdit);
  view.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.isComposing && editingId) {
      event.preventDefault();
      cancelEdit();
    }
  });

  clear.addEventListener('click', () => {
    clearMessage.textContent = TEXT.clearConfirm(counts(list).bought);
    clearPrompt.hidden = false;
    clear.hidden = true;
    clearConfirm.focus();
  });
  byId('shopping-clear-bought-cancel').addEventListener('click', () => {
    clearPrompt.hidden = true;
    clearMessage.textContent = '';
    clear.hidden = false;
    clear.focus();
  });
  clearConfirm.addEventListener('click', () => {
    const index = list.items.findIndex((item) => item.checked);
    if (list.items.some((item) => item.id === editingId && item.checked)) setEditing(null);
    save(clearBoughtItems(list));
    focusNext(index);
  });

  copy.addEventListener('click', async () => {
    const request = ++copyRequest;
    const text = memoText(list);
    try {
      await navigator.clipboard.writeText(text);
      if (request !== copyRequest || view.hidden) return;
      copyField.hidden = true;
      copyStatus.textContent = TEXT.copied;
    } catch {
      if (request !== copyRequest || view.hidden) return;
      copyStatus.textContent = '';
      copyField.value = text;
      copyField.hidden = false;
      copyField.focus();
      copyField.select();
    }
  });

  function open(source) {
    from = source === 'plan' ? 'plan' : 'search';
    render();
    view.dispatchEvent(new CustomEvent('shopping-open'));
  }

  function addFromPlan(rows) {
    const result = mergePlanRows(list, rows);
    const saved = save(result.list);
    const message = [TEXT.planAdded(result.added.length)];
    for (const { name, reason } of result.skipped) message.push(TEXT.planSkipped[reason](name));
    if (!saved) message.push(TEXT.storageWarning);
    return { message, saved };
  }

  byId('shopping-back').addEventListener('click', () => {
    view.dispatchEvent(new CustomEvent('shopping-close', { detail: { to: from } }));
  });
  byId('shopping-to-pantry').addEventListener('click', () => window.PantryUI?.open());

  render();
  window.ShoppingUI = { open, addFromPlan };
}());
