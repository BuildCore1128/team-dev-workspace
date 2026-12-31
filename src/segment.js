(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.RecipeApp = Object.assign(root.RecipeApp || {}, factory());
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_KEY_LENGTH = 100;
  const CONNECTIVES = Object.freeze(['と', 'や']);

  function normalizeKey(text) {
    if (typeof text !== 'string') return '';
    return text.normalize('NFKC').toLowerCase().trim()
      .replace(/[\u30A1-\u30F6]/g, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60));
  }

  function buildLexicon(items) {
    const lexicon = new Map();
    for (const { id, aliases } of items) {
      for (const alias of aliases) {
        const key = normalizeKey(alias);
        if (lexicon.has(key) && lexicon.get(key) !== id) {
          throw new Error(`Alias collision for "${key}": ${lexicon.get(key)} and ${id}`);
        }
        lexicon.set(key, id);
      }
    }
    return lexicon;
  }

  // Each item adds its ID to the union and intersection of shortest suffix item sets.
  // Tied alternatives merge by union of possible IDs and intersection of required IDs.
  // All shortest paths have the same item set exactly when those two sets are equal.
  function shortest(left, right) {
    if (!left || (right && right.count < left.count)) return right;
    if (!right || left.count < right.count) return left;
    return {
      count: left.count,
      possible: new Set([...left.possible, ...right.possible]),
      required: new Set([...left.required].filter((id) => right.required.has(id))),
    };
  }

  function analyzeWord(word, lexicon, items) {
    if (typeof word !== 'string') return { kind: 'unresolved', items: [] };
    const key = normalizeKey(word);
    if (lexicon.has(key)) return { kind: 'exact', items: [lexicon.get(key)] };
    if (key.length === 0 || key.length > MAX_KEY_LENGTH) return { kind: 'unresolved', items: [] };

    const afterItem = new Array(key.length + 1);
    afterItem[key.length] = { count: 0, possible: new Set(), required: new Set() };
    let needsItem;
    for (let start = key.length - 1; start >= 0; start -= 1) {
      let itemFirst;
      for (let end = start + 1; end <= key.length; end += 1) {
        const suffix = afterItem[end];
        if (!suffix || (itemFirst && suffix.count + 1 > itemFirst.count)) continue;
        const token = key.slice(start, end);
        if (!lexicon.has(token)) continue;
        const id = lexicon.get(token);
        itemFirst = shortest(itemFirst, {
          count: suffix.count + 1,
          possible: new Set(suffix.possible).add(id),
          required: new Set(suffix.required).add(id),
        });
      }
      const connectiveFirst = CONNECTIVES.includes(key[start]) ? needsItem : undefined;
      afterItem[start] = shortest(itemFirst, connectiveFirst);
      needsItem = itemFirst;
    }

    if (!needsItem) return { kind: 'unresolved', items: [] };
    if (needsItem.possible.size !== needsItem.required.size) return { kind: 'ambiguous', items: [] };
    const order = new Map(items.map(({ id }, index) => [id, index]));
    const ordered = [...needsItem.required].sort((a, b) =>
      (order.get(a) ?? items.length) - (order.get(b) ?? items.length)
      || (a < b ? -1 : a > b ? 1 : 0)
    );
    return { kind: 'tiled', items: ordered };
  }

  return { MAX_KEY_LENGTH, CONNECTIVES, normalizeKey, buildLexicon, analyzeWord };
}));
