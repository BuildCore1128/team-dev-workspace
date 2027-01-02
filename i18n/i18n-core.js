(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../src/catalog.js').ITEMS);
  else root.I18n = factory(root.RecipeApp?.ITEMS);
}(typeof globalThis !== 'undefined' ? globalThis : this, function (items) {
  'use strict';

  const LANGUAGES = Object.freeze([
    { code: 'ja', label: '日本語', htmlLang: 'ja' },
    { code: 'en', label: 'English', htmlLang: 'en' },
    { code: 'ko', label: '한국어', htmlLang: 'ko' },
    { code: 'zh', label: '中文', htmlLang: 'zh-Hans' },
  ].map(Object.freeze));
  const DEFAULT_LANG = 'ja';
  const STORAGE_KEY = 'recipe-app:lang:v1';
  const languages = new Map(LANGUAGES.map((entry) => [entry.code, entry]));
  const catalog = new Map(LANGUAGES.map(({ code }) => [code, new Map()]));
  const itemLabels = new Map((items ?? []).map(({ id, label }) => [id, label]));
  const collisions = new Set();
  const missingKeys = new Set();
  const staticFallbacks = new WeakMap();
  let currentLang = DEFAULT_LANG;

  function sanitizeLang(value) {
    return languages.has(value) ? value : DEFAULT_LANG;
  }

  function loadLang(storage) {
    try {
      const saved = JSON.parse(storage?.getItem(STORAGE_KEY));
      return saved?.version === 1 ? sanitizeLang(saved.lang) : DEFAULT_LANG;
    } catch {
      return DEFAULT_LANG;
    }
  }

  function saveLang(storage, lang) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, lang: sanitizeLang(lang) }));
      return true;
    } catch {
      return false;
    }
  }

  function register(messages) {
    for (const [lang, values] of catalog) {
      const entries = messages?.[lang];
      if (!entries || typeof entries !== 'object') continue;
      for (const [key, value] of Object.entries(entries)) {
        if (values.has(key)) collisions.add(`${lang}:${key}`);
        else values.set(key, typeof value === 'string' && value.trim() ? value : undefined);
      }
    }
  }

  function ownParam(params, name) {
    return params != null && Object.hasOwn(params, name) ? params[name] : undefined;
  }

  function translate(lang, key, params) {
    const code = sanitizeLang(lang);
    const messages = catalog.get(code);
    const count = ownParam(params, 'count');
    const singular = typeof key === 'string' ? messages.get(key + '.one') : undefined;
    const useSingular = code === 'en' && singular && Number.isInteger(count) &&
      new Intl.PluralRules(languages.get(code).htmlLang).select(count) === 'one';
    const template = (useSingular ? singular : messages.get(key)) ?? catalog.get(DEFAULT_LANG).get(key);
    if (template === undefined) {
      missingKeys.add(key);
      return '';
    }
    return template.replace(/\{(\w+)\}/g, (_, name) => {
      const value = ownParam(params, name);
      return typeof value === 'string' || Number.isFinite(value) ? value : '';
    });
  }

  function setLang(lang) {
    currentLang = sanitizeLang(lang);
  }

  function t(key, params) {
    return translate(currentLang, key, params);
  }

  function applyStatic(root) {
    const selector = '[data-i18n], [data-i18n-attr]';
    const nodes = [...root.querySelectorAll(selector)];
    if (root.matches?.(selector)) nodes.unshift(root);
    for (const node of nodes) {
      if (!staticFallbacks.has(node)) staticFallbacks.set(node, new Map());
      const fallback = staticFallbacks.get(node);
      const key = node.getAttribute('data-i18n');
      if (key) {
        if (!fallback.has('text')) fallback.set('text', node.textContent);
        const value = t(key) || fallback.get('text');
        if (value !== node.textContent) node.textContent = value;
      }
      const attrs = node.getAttribute('data-i18n-attr');
      if (!attrs) continue;
      for (const entry of attrs.split(';')) {
        const [attribute, message] = entry.split('=').map((part) => part.trim());
        if (!message || !/^(?:aria-[a-z-]+|data-[a-z-]+|placeholder|title|alt|content|value)$/.test(attribute)) continue;
        if (attribute === 'value' && node.localName !== 'option') continue;
        if (!fallback.has(attribute)) fallback.set(attribute, node.getAttribute(attribute));
        const value = t(message) || fallback.get(attribute);
        if (value !== null) node.setAttribute(attribute, value);
      }
    }
  }

  function label(kind, id, fallback) {
    const key = `data.${kind}.${id}`;
    // Catalog data can be optional. A supplied Japanese label is already a fallback.
    const message = catalog.get(currentLang).get(key) ?? catalog.get(DEFAULT_LANG).get(key);
    return message ? t(key) || fallback : fallback;
  }

  function recipe(source) {
    const id = source.id;
    return {
      name: label('recipe', `${id}.name`, source.name),
      ingredients: source.ingredients.map((ingredient, index) => ({
        label: ingredient.id
          ? label('item', ingredient.id, ingredient.label ?? itemLabels.get(ingredient.id) ?? '')
          : label('recipe', `${id}.ing.${index}.label`, ingredient.label),
        amount: label('recipe', `${id}.ing.${index}.amount`, ingredient.amount),
      })),
      steps: source.steps.map((step, index) => label('recipe', `${id}.step.${index}`, step)),
    };
  }

  return {
    LANGUAGES, DEFAULT_LANG, sanitizeLang, loadLang, saveLang, register, translate, t, setLang,
    applyStatic, label, recipe, conflicts: () => [...collisions], missing: () => [...missingKeys],
  };
}));
