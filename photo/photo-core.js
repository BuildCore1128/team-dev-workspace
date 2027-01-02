(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PhotoCore = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  const MAX_FILE_BYTES = 10_000_000;
  const MAX_EDGE = 1280;
  const MAX_BASE64_LENGTH = 1_400_000;
  const KINDS = ['receipt', 'fridge'];
  const UNITS = ['g', 'kg', 'ml', 'L', '個', '本', 'パック', '袋', '丁', '束'];
  const CONTROL = /\p{Cc}/u;
  const RECEIPT_DETAILS = /[¥円@〒]|\$\d|税込|税抜|小計|合計|お釣|お預|\d{2,4}-\d{2,4}-\d{3,4}|\d{13,}|https?:\/\/|\d{3}-\d{4}/iu;
  const NON_FOOD = new Set([
    'レジ袋', 'ビニール袋', '袋', 'ポイント', '割引', '値引', 'クーポン', '消費税', '税', '洗剤', '日用品',
    'シャンプー', 'ティッシュ', 'たばこ', 'タバコ', 'ビール', '酒', 'ワイン', '日本酒', '薬',
    'bag', 'tax', 'discount', 'coupon', 'beer', 'wine', 'cigarette',
  ]);
  const NO_FOOD_MESSAGE = '食材が見つかりませんでした。別の写真でお試しください。';

  function validateFile(file) {
    if (!IMAGE_TYPES.includes(file?.type)) return 'file_type';
    const { size } = file;
    if (!Number.isSafeInteger(size) || size <= 0) return 'image_unreadable';
    return size > MAX_FILE_BYTES ? 'file_size' : null;
  }

  function matchesBytes(bytes, signature, offset = 0) {
    return signature.every((byte, index) => bytes[offset + index] === byte);
  }

  function validImageSignature(mimeType, bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 8) return false;
    switch (mimeType) {
      case 'image/jpeg': return matchesBytes(bytes, [0xff, 0xd8, 0xff]);
      case 'image/png': return matchesBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      case 'image/webp': return matchesBytes(bytes, [0x52, 0x49, 0x46, 0x46]) && matchesBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8);
      default: return false;
    }
  }

  function resizeDimensions(width, height) {
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return null;
    const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
  }

  function validBase64(data) {
    return typeof data === 'string' && data.length > 0 && data.length <= MAX_BASE64_LENGTH &&
      data.length % 4 === 0 && !/[^A-Za-z0-9+/=]|=[^=]|={3}/u.test(data);
  }

  function hasKeys(value, fields) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field));
  }

  function validText(value, min, max) {
    if (typeof value !== 'string' || CONTROL.test(value)) return false;
    const length = [...value].length;
    return length >= min && length <= max;
  }

  function validCandidate(value, index) {
    if (!hasKeys(value, ['id', 'name', 'ingredientName', 'quantity', 'unit', 'confident', 'note']) ||
        value.id !== `c${index + 1}`) return false;
    const { name, ingredientName, quantity, unit, confident, note } = value;
    if (!validText(name, 1, 60) || !validText(ingredientName, 1, 40) || !validText(note, 0, 80) ||
        typeof confident !== 'boolean' ||
        [name, ingredientName, note].some((text) => RECEIPT_DETAILS.test(text.normalize('NFKC'))) ||
        NON_FOOD.has(ingredientName.normalize('NFKC').toLowerCase())) return false;
    if (quantity === null) return unit === null;
    return Number.isFinite(quantity) && quantity > 0 && quantity <= 1_000_000 && UNITS.includes(unit);
  }

  function validResponse(value, expectedKind) {
    if (!hasKeys(value, ['status', 'kind', 'candidates', 'ignored', 'notices', 'usage', 'meta'])) return false;
    const { status, kind, candidates, ignored, notices, usage, meta } = value;
    return (status === 'ok' || status === 'no_food') && KINDS.includes(kind) &&
      (expectedKind === undefined || kind === expectedKind) &&
      Array.isArray(candidates) && candidates.length <= (status === 'no_food' ? 0 : 40) && [...candidates].every(validCandidate) &&
      Number.isInteger(ignored) && ignored >= 0 &&
      Array.isArray(notices) && [...notices].every((notice) => notice === 'candidates_removed') &&
      hasKeys(usage, ['dailyLimit', 'dailyRemaining']) && Number.isInteger(usage.dailyLimit) && usage.dailyLimit > 0 &&
      Number.isInteger(usage.dailyRemaining) && usage.dailyRemaining >= 0 && usage.dailyRemaining <= usage.dailyLimit &&
      hasKeys(meta, ['provider', 'model', 'inputTokens', 'outputTokens']) && meta.provider === 'gemini' &&
      typeof meta.model === 'string' && /^[a-z0-9.-]+$/u.test(meta.model) &&
      Number.isInteger(meta.inputTokens) && meta.inputTokens >= 0 && Number.isInteger(meta.outputTokens) && meta.outputTokens >= 0;
  }

  function candidateToPantry({ ingredientName, quantity, unit }) {
    return { name: ingredientName, quantity, unit };
  }

  function fallbackFor(code, retryAfterSeconds) {
    switch (code) {
      case 'file_type':
        return { message: '写真は JPEG・PNG・WebP のいずれかにしてください。', blockMs: 0 };
      case 'file_size':
        return { message: '写真が大きすぎます（10 MB まで）。', blockMs: 0 };
      case 'image_unreadable':
        return { message: 'この写真は読み取れませんでした。別の写真でお試しください。', blockMs: 0 };
      case 'region_not_supported':
      case 'ai_disabled':
      case 'ai_not_configured':
      case 'not_found':
        return { message: 'この環境では、写真の読み取りが使えません。食材は手で登録できます。', blockMs: Infinity };
      case 'daily_limit':
      case 'service_daily_limit':
        return { message: '今日の AI の回数の上限に達しました。食材は手で登録できます。', blockMs: Infinity };
      case 'rate_limited':
        return {
          message: '続けて送りすぎです。少し待ってから、もう一度お試しください。',
          blockMs: (Number.isSafeInteger(retryAfterSeconds) && retryAfterSeconds >= 0 ? retryAfterSeconds : 60) * 1000,
        };
      default:
        return { message: '読み取れませんでした。もう一度お試しください。食材は手で登録できます。', blockMs: 0 };
    }
  }

  return { validateFile, validImageSignature, resizeDimensions, validBase64, validResponse, candidateToPantry, fallbackFor, NO_FOOD_MESSAGE };
}));
