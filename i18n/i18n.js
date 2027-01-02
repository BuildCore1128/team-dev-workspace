(function () {
  'use strict';

  const i18n = window.I18n;
  const select = document.getElementById('ui-lang');
  if (!i18n || !select) return;

  let storage;
  try { storage = window.localStorage; } catch { /* 保存を使わずに切り替える */ }

  function apply(lang) {
    i18n.setLang(lang);
    select.value = lang;
    document.documentElement.lang = i18n.LANGUAGES.find(({ code }) => code === lang).htmlLang;
    i18n.applyStatic(document);
    window.dispatchEvent(new CustomEvent('i18n-change', { detail: { lang } }));
  }

  select.addEventListener('change', () => {
    const lang = i18n.sanitizeLang(select.value);
    i18n.saveLang(storage, lang);
    apply(lang);
  });
  apply(i18n.loadLang(storage));
}());
