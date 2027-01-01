import { RECOMMEND_SCHEMA } from './schema.mjs';
import { selectedSeasonings } from './seasonings.mjs';
import { CONTROL_CHARS, fold, groundedNumber, hasQuote, norm } from './text.mjs';

const recipesSchema = RECOMMEND_SCHEMA.properties.recipes;
const unsafeMarkup = /https?:\/\/|www\.|[<>]|javascript:/u;
const cjkHealth = /癌|糖尿|高血圧|認知症|病気|疾患|生活習慣病|寿命|長生き|免疫|デトックス|治る|治す|治療|高血压|疾病|[長长]寿(?![面麺])|排毒|治疗/u;
const kanaCancer = /(?<!がん)がん(?!もどき|がん)(?=$|[^\p{Script=Hiragana}]|[をにのはがでともやへかだ]|など|なら|だけ|まで|より)|(?<![\p{Script=Katakana}ー])ガン(?![\p{Script=Katakana}ー])/u;
const hangulHealth = /당뇨|고혈압|질병|수명|면역|해독|치료|항암|(?<![가-힣])장수/u;
const koreanCancer = /(?<![가-힣])암(?=$|[^가-힣]|[을이은의에과도만]|으로|세포|환자)|(?:위|간|폐|대장|결장|직장|유방|췌장|전립선|자궁|갑상선|식도|방광|신장|피부)암/u;
const englishHealthTerms = /\b(?:cancer|diabetes|disease|hypertension|high blood pressure|cholesterol|lifespan|longevity|life expectancy|immune|immunity|detox)\b/u;
const calories = /\d(?:kcal|キロカロリー|カロリー|칼로리|大卡|千卡|calories?)/u;
const grams = /\d[ ・]*(?:m?g(?![a-z])|グラム|그램|克)/u;
const cjkNutrients = /たんぱく質|タンパク質|塩分|ナトリウム|糖質|糖分|脂質|단백질|나트륨|당류|당분|지방|蛋白质|钠|糖类|脂肪/u;
const latinNutrients = /\b(?:protein|sodium|sugar|fat)\b/u;
const sentenceEnd = /[!?。！？\n]|(?<!\d)\.|\.(?!\d)/u;

function matchesSchema(value, schema) {
  if (schema.type === 'string') return typeof value === 'string' && (!schema.enum || schema.enum.includes(value));
  if (schema.type === 'integer') return Number.isInteger(value);
  if (schema.type === 'array') return Array.isArray(value) && value.every(item => matchesSchema(item, schema.items));
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === schema.required.length
    && schema.required.every(key => Object.hasOwn(value, key) && matchesSchema(value[key], schema.properties[key]));
}

function textLength(text, min, max) {
  const length = [...text].length;
  return length >= min && length <= max;
}

function validEvidenceLength({ name, quote }) {
  // 空の quote は根拠がない項目として S2 で落とす。
  return textLength(name, 1, 60) && textLength(quote, 0, 60);
}

function validRecipeRange(recipe) {
  return textLength(recipe.name, 1, 60) && textLength(recipe.summary, 0, 200)
    && recipe.minutes >= 1 && recipe.minutes <= 240 && recipe.servings >= 1 && recipe.servings <= 10
    && recipe.ingredients.length >= 1 && recipe.ingredients.length <= 20
    && recipe.ingredients.every(({ name, amount }) => textLength(name, 1, 60) && textLength(amount, 0, 40))
    && recipe.steps.length >= 1 && recipe.steps.length <= 8 && recipe.steps.every(step => textLength(step, 1, 300))
    && recipe.healthNotes.length <= 3 && recipe.healthNotes.every(note => textLength(note, 1, 200));
}

function unsafeText(value) {
  if (typeof value === 'string') return CONTROL_CHARS.test(value) || unsafeMarkup.test(fold(value));
  return typeof value === 'object' && Object.values(value).some(unsafeText);
}

function avoidsMatch(recipe, { name, quote }) {
  const excluded = norm(name);
  const cited = norm(quote);
  const matches = candidate => candidate.includes(cited) || (excluded !== '' && candidate.includes(excluded));
  return matches(norm(recipe.name)) || recipe.ingredients.some(ingredient => {
    const candidate = norm(ingredient.name);
    return matches(candidate) || ([...candidate].length >= 2 && excluded.includes(candidate));
  });
}

function unsafeHealth(text, checkNutrients = false) {
  const compact = norm(text);
  // 韓国語と英語は語の境界を保つために空白を残す。
  const folded = fold(text);
  return cjkHealth.test(compact) || kanaCancer.test(compact)
    || hangulHealth.test(folded) || koreanCancer.test(folded) || englishHealthTerms.test(folded)
    || calories.test(compact) || (checkNutrients && text.normalize('NFKC').split(sentenceEnd).some(sentence => {
      const foldedSentence = fold(sentence);
      return grams.test(foldedSentence) && (cjkNutrients.test(norm(sentence)) || latinNutrients.test(foldedSentence));
    }));
}

function isOwned(name, ref, owned, seasonings) {
  const normalized = norm(name);
  if (!normalized) return false;
  if (ref.startsWith('u')) return owned.get(ref) === normalized;
  if (ref.startsWith('s') && seasonings.get(ref)?.has(normalized)) return true;
  return (ref === '' || ref.startsWith('s'))
    && [...seasonings.values()].some(aliases => aliases.has(normalized));
}

export function validateRecommendation(data, request, seasoningIds) {
  if (!data || !Array.isArray(data.recipes) || data.recipes.length > 3
    || !matchesSchema({ ...data, recipes: [] }, RECOMMEND_SCHEMA)) return null;

  const { status, language, understood, recipes } = data;
  if (understood.ingredients.length > 20 || !understood.ingredients.every(validEvidenceLength)
    || understood.avoid.length > 10 || !understood.avoid.every(validEvidenceLength)
    || understood.goals.length > 4 || understood.servings < 0 || understood.servings > 10
    || understood.maxMinutes < 0 || understood.maxMinutes > 240 || unsafeText(understood)) return null;

  if (status === 'off_topic') {
    return {
      status, language, understood: { ingredients: [], avoid: [], servings: 0, maxMinutes: 0, goals: [] },
      recipes: [], notices: [],
    };
  }
  if (!recipes.every(recipe => matchesSchema(recipe, recipesSchema.items) && validRecipeRange(recipe))) return null;

  const foldedRequest = fold(request);
  const ids = new Set();
  const evidence = understood.ingredients.filter(({ id, quote }) => {
    if (!/^u[1-9][0-9]?$/u.test(id) || ids.has(id)) return false;
    ids.add(id);
    return hasQuote(foldedRequest, quote);
  });
  const avoid = understood.avoid.filter(({ quote }) => hasQuote(foldedRequest, quote));
  const servings = groundedNumber(foldedRequest, understood.servings);
  const maxMinutes = groundedNumber(foldedRequest, understood.maxMinutes);
  const owned = new Map(evidence.map(({ id, name }) => [id, norm(name)]));
  const seasonings = new Map(selectedSeasonings(seasoningIds).map(({ names, aliases }, i) =>
    ['s' + (i + 1), new Set([...names, ...aliases].map(norm))]));

  const accepted = [];
  for (const recipe of recipes) {
    if (unsafeText(recipe)) continue;
    const { name, summary, minutes, difficulty, ingredients, steps, healthNotes } = recipe;
    const checked = ingredients.map(({ name, amount, kind, ref }) =>
      ({ name, amount, kind, have: isOwned(name, ref, owned, seasonings) }));
    if (avoid.some(item => avoidsMatch(recipe, item))) continue;
    if ((maxMinutes > 0 && minutes > maxMinutes) || (servings > 0 && recipe.servings !== servings)) continue;
    if (unsafeHealth(name) || unsafeHealth(summary, true) || steps.some(step => unsafeHealth(step))) continue;
    const notes = healthNotes.filter(note => !unsafeHealth(note, true));
    if (healthNotes.length - notes.length > 1) continue;
    accepted.push({
      name, summary, minutes, difficulty, servings: recipe.servings, ingredients: checked,
      missing: checked.filter(({ have, kind }) => !have && kind !== 'optional').map(({ name }) => name),
      steps, healthNotes: notes,
    });
  }
  if (!accepted.length) return null;
  return {
    status, language,
    understood: {
      ingredients: evidence.map(({ name }) => name), avoid: avoid.map(({ name }) => name),
      servings, maxMinutes, goals: understood.goals,
    },
    recipes: accepted, notices: accepted.length < recipes.length ? ['recipes_removed'] : [],
  };
}
