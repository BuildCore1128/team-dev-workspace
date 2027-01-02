import { VISION_SCHEMA } from './schema.mjs';

const MAX_CANDIDATES = 40;
const units = new Set(['g', 'kg', 'ml', 'L', '個', '本', 'パック', '袋', '丁', '束']);
const nonFood = new Set([
  'レジ袋', 'ビニール袋', '袋', 'ポイント', '割引', '値引', 'クーポン', '消費税', '税',
  '洗剤', 'シャンプー', 'ティッシュ', '日用品', 'たばこ', 'タバコ', 'ビール', '酒', 'ワイン', '日本酒', '薬',
  'bag', 'tax', 'discount', 'coupon', 'beer', 'wine', 'cigarette',
]);
const sensitive = /[¥円@〒]|\$\s*\d|税込|税抜|小計|合計|お釣|お預|\d{2,4}-\d{2,4}-\d{3,4}|\d(?:[ -]?\d){12}|https?:\/\/|\d{3}-\d{4}/iu;
const receiptLabels = /氏名|店舗名|店名|住所|電話番号|カード番号|会員番号|購入日/u;

function hasExactKeys(value, { required }) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === required.length && required.every(key => Object.hasOwn(value, key));
}

function validText(value, min, max) {
  if (typeof value !== 'string' || /\p{Cc}/u.test(value)) return false;
  const length = [...value].length;
  return length >= min && length <= max && (min === 0 || value.trim() !== '');
}

function validCandidate(candidate) {
  return hasExactKeys(candidate, VISION_SCHEMA.properties.candidates.items)
    && typeof candidate.id === 'string'
    && validText(candidate.name, 1, 60) && validText(candidate.ingredientName, 1, 40)
    && (candidate.quantity === null || typeof candidate.quantity === 'number')
    && (candidate.unit === null || typeof candidate.unit === 'string')
    && typeof candidate.confident === 'boolean' && validText(candidate.note, 0, 80);
}

function isSensitive(value) {
  const normalized = value.normalize('NFKC');
  return sensitive.test(normalized) || receiptLabels.test(normalized);
}

export function validateVisionResult(raw) {
  if (!hasExactKeys(raw, VISION_SCHEMA) || !VISION_SCHEMA.properties.status.enum.includes(raw.status)
    || !Array.isArray(raw.candidates) || !raw.candidates.every(validCandidate)
    || !Number.isSafeInteger(raw.ignored) || raw.ignored < 0) return null;

  const { status } = raw;
  let ignored = raw.ignored;
  const candidates = [];
  for (const candidate of raw.candidates) {
    if (status === 'no_food') break;
    const { name, ingredientName } = candidate;
    if (isSensitive(name) || isSensitive(ingredientName)) continue;
    if (nonFood.has(ingredientName.normalize('NFKC').toLowerCase().trim())) {
      ignored = Math.min(ignored + 1, Number.MAX_SAFE_INTEGER);
      continue;
    }
    if (candidates.length === MAX_CANDIDATES) continue;

    let { quantity, unit, confident, note } = candidate;
    if (!(quantity === null && unit === null) && !(quantity > 0 && quantity <= 1_000_000 && units.has(unit))) {
      quantity = unit = null;
      confident = false;
    }
    if (isSensitive(note)) note = '';
    candidates.push({ id: 'c' + (candidates.length + 1), name, ingredientName, quantity, unit, confident, note });
  }
  const notices = candidates.length < raw.candidates.length ? ['candidates_removed'] : [];
  return { status, candidates, ignored, notices };
}
