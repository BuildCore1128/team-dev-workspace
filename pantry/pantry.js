(function () {
  'use strict';

  const { ITEMS, getLocalStorage, loadPantry, savePantry, addItem, updateItem, removeItem, formatQuantity } = window.RecipeApp;
  const store = getLocalStorage(window);
  let pantry = loadPantry(store);
  let editingId = null;

  const byId = (id) => document.getElementById(id);
  const view = byId('pantry-view');
  const searchView = byId('search-view');
  const openButton = byId('open-pantry');
  const ingredientInput = byId('ingredient-input');
  const form = byId('pantry-form');
  const name = byId('pantry-name');
  const quantity = byId('pantry-quantity');
  const unit = byId('pantry-unit');
  const submit = byId('pantry-submit');
  const cancel = byId('pantry-cancel-edit');
  const error = byId('pantry-error');
  const warning = byId('pantry-storage-warning');
  const count = byId('pantry-count');
  const empty = byId('pantry-empty');
  const list = byId('pantry-list');
  const search = byId('pantry-search');
  const labels = new Map(ITEMS.map(({ id, label }) => [id, label]));

  const messages = {
    empty_name: '食材の名前を入力してください。',
    name_too_long: '名前は 40 文字までです。',
    invalid_name: 'この名前は使えません。',
    invalid_quantity: '量は 0 より大きい数で入力してください（1,000,000 まで）。',
    unit_required: '量を入れるときは、単位（g・ml・個など）も入力してください。',
    quantity_required: '単位を入れるときは、量も入力してください。',
    invalid_unit: '単位は 8 文字までです。',
    seasoning: '調味料は「設定」で管理します。',
    limit: '登録できるのは 100 品までです。',
  };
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

  function setError(message) {
    error.hidden = !message;
    error.textContent = message;
  }

  function editButton(id) {
    return list.querySelector(`[data-item-id="${id}"] [data-testid="pantry-edit"]`);
  }

  function setEditing(item) {
    editingId = item?.id ?? null;
    name.value = item?.name ?? '';
    quantity.value = item?.quantity ?? '';
    unit.value = item?.unit === 'piece' ? '個' : (item?.unit ?? '');
    submit.textContent = item ? '保存する' : '追加する';
    cancel.hidden = !item;
    setError('');
  }

  function cancelEdit() {
    const edit = editButton(editingId);
    setEditing(null);
    (edit ?? name).focus();
  }

  function itemRow(item, index) {
    const row = element('li', 'pantry-item');
    row.dataset.itemId = item.id;

    const actions = element('div');
    actions.className = 'actions';
    const edit = button('pantry-edit', '編集', () => {
      setEditing(item);
      name.focus();
    });
    const remove = button('pantry-delete', '削除', () => setConfirming(true));
    const confirm = button('pantry-delete-confirm', '削除する', () => {
      if (editingId === item.id) setEditing(null);
      save(removeItem(pantry, item.id));
      const next = pantry.items[index];
      (next ? editButton(next.id) : name).focus();
    });
    const abort = button('pantry-delete-cancel', 'やめる', () => setConfirming(false));

    function setConfirming(confirming) {
      remove.hidden = confirming;
      confirm.hidden = abort.hidden = !confirming;
      (confirming ? confirm : remove).focus();
    }

    confirm.hidden = abort.hidden = true;
    actions.append(edit, remove, confirm, abort);
    row.append(
      element('strong', 'pantry-item-name', item.name),
      element('p', 'pantry-item-qty', formatQuantity(item)),
      actions,
    );
    return row;
  }

  function render() {
    const length = pantry.items.length;
    count.textContent = `${length} 品`;
    empty.hidden = length > 0;
    search.hidden = length === 0;
    list.replaceChildren(...pantry.items.map(itemRow));
  }

  function save(next) {
    pantry = next;
    warning.hidden = savePantry(store, pantry);
    warning.textContent = warning.hidden ? '' : 'この端末では保存できません。ページを閉じると消えます。';
    render();
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const fields = { name: name.value, quantity: quantity.value, unit: unit.value };
    const result = editingId ? updateItem(pantry, editingId, fields) : addItem(pantry, fields);
    if (!result.ok) {
      if (result.code === 'duplicate') {
        const existing = pantry.items.find(({ id }) => id === result.existingId);
        setError(`「${existing.name}」はすでに登録されています。量を変えるときは、一覧の「編集」を使ってください。`);
        editButton(existing.id).focus();
      } else {
        setError(messages[result.code]);
        (errorFields[result.code] ?? name).focus();
      }
      return;
    }
    save(result.pantry);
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

  function open() {
    view.dispatchEvent(new Event('pantry-open'));
  }

  function showSearch(focusTarget) {
    // 検索画面に戻るだけでは自動更新を予約しない。
    view.hidden = true;
    searchView.hidden = false;
    focusTarget.focus();
  }

  openButton.addEventListener('click', open);
  for (const id of ['open-photo', 'pantry-open-photo']) {
    byId(id)?.addEventListener('click', (event) => {
      window.PhotoUI?.open(event.currentTarget, {
        getPantry: () => pantry,
        savePantry(next) {
          save(next);
          return warning.textContent;
        },
        messages,
      });
    });
  }
  byId('pantry-back').addEventListener('click', () => showSearch(openButton));
  search.addEventListener('click', () => {
    ingredientInput.value = pantry.items.map((item) => labels.get(item.ingredientId) ?? item.name).join('、');
    showSearch(ingredientInput);
  });

  render();
  window.PantryUI = {
    open,
    isOpen: () => !view.hidden,
    getItems: () => pantry.items.map((item) => ({ ...item })),
  };
}());
