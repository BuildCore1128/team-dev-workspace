import { SEASONINGS } from './seasonings.mjs';
import { CONTROL_CHARS } from './text.mjs';

const invalid = { ok: false };
const keys = new Set(['request', 'seasonings', 'genres']);
const seasoningIds = new Set(SEASONINGS.map(({ id }) => id));
const genreIds = new Set(['korean', 'chinese', 'japanese', 'western']);

function validIds(ids, allowed) {
  return Array.isArray(ids) && ids.length <= allowed.size
    && ids.every(id => allowed.has(id)) && new Set(ids).size === ids.length;
}

export function validateRecommendBody(body, maxMessageChars = 200) {
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return invalid;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
    || Object.keys(parsed).some(key => !keys.has(key))) return invalid;

  const { request, seasonings = [], genres = [] } = parsed;
  if (typeof request !== 'string' || CONTROL_CHARS.test(request)) return invalid;
  const trimmed = request.trim();
  if (!trimmed || [...trimmed].length > maxMessageChars
    || !validIds(seasonings, seasoningIds) || !validIds(genres, genreIds)) return invalid;

  return { ok: true, request: trimmed, seasonings, genres };
}
