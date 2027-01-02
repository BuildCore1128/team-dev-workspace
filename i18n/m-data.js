(function (root, factory) {
  'use strict';
  const messages = factory();
  if (typeof module === 'object' && module.exports) module.exports = messages;
  else root.I18n?.register(messages);
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  return { ja: {} };
}));
