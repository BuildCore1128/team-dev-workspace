import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateVisionResult } from '../../worker/src/vision/semantic.mjs';

const row = {
  id: 'provider-id', name: '卵 10個入', ingredientName: '卵',
  quantity: 10, unit: '個', confident: true, note: '',
};
const answer = (candidates = [row]) => ({ status: 'ok', candidates, ignored: 3 });
const validate = (...rows) => validateVisionResult(answer(rows));

test('V1 rejects invalid top-level and candidate shapes', () => {
  const { note, ...missingNote } = row;
  for (const raw of [
    null, [], { status: 'ok', ignored: 0 }, { ...answer(), price: 0 }, { ...answer(), status: 'unknown' },
    { ...answer(), ignored: -1 }, { ...answer(), ignored: 0.5 }, { ...answer(), ignored: '3' },
    { ...answer(), candidates: {} }, answer([null]), answer([missingNote]), answer([{ ...row, price: 0 }]),
    answer([{ ...row, id: 1 }]), answer([{ ...row, name: 2 }]), answer([{ ...row, ingredientName: false }]),
    answer([{ ...row, quantity: '10' }]), answer([{ ...row, unit: 2 }]), answer([{ ...row, confident: 'true' }]),
    answer([{ ...row, note: null }]),
  ]) assert.equal(validateVisionResult(raw), null);
});

test('V1 enforces text bounds and rejects controls', () => {
  assert.ok(validate({ ...row, name: '𠮷'.repeat(60), ingredientName: '豆'.repeat(40), note: '豆'.repeat(80) }));
  for (const fields of [
    { name: '' }, { ingredientName: '' }, { name: '𠮷'.repeat(61) }, { ingredientName: '豆'.repeat(41) },
    { note: '豆'.repeat(81) }, { note: '改\n行' }, { name: '鶏\0肉' },
  ]) assert.equal(validate({ ...row, ...fields }), null);
});

test('V2 downgrades invalid quantities, units and pairs without removing candidates', () => {
  const rows = [
    { quantity: 3, unit: null }, { quantity: null, unit: '個' }, { quantity: 3, unit: '皿' },
    { quantity: 0, unit: 'g' }, { quantity: -2, unit: 'g' }, { quantity: 1_000_001, unit: 'g' },
    { quantity: Infinity, unit: 'g' },
  ].map(fields => ({ ...row, ...fields }));
  const result = validate(...rows);
  assert.deepEqual(result.candidates, rows.map((candidate, i) => ({
    ...candidate, id: 'c' + (i + 1), quantity: null, unit: null, confident: false,
  })));
  assert.deepEqual(result.notices, []);
});

test('V2 accepts fractions, both null and the allowed units at the inclusive upper bound', () => {
  const rows = ['g', 'kg', 'ml', 'L', '個', '本', 'パック', '袋', '丁', '束'].map(unit => ({
    ...row, unit, quantity: 1_000_000,
  }));
  rows.push({ ...row, quantity: 0.25, unit: 'kg' }, { ...row, quantity: null, unit: null, confident: false });
  assert.deepEqual(validate(...rows).candidates, rows.map((candidate, i) => ({ ...candidate, id: 'c' + (i + 1) })));
});

test('V3 removes sensitive text in either name and clears it from notes after NFKC', () => {
  const examples = [
    '￥１２０', '¥120', '120円', '$5', '税込み卵', '税抜き', '小計', '合計', 'お釣り', 'お預かり',
    '０００－００００－００００', '00-00-000', '0'.repeat(13), '0000 0000 0000 0000',
    ['food', 'example.invalid'].join('＠'), 'ＨＴＴＰＳ：／／example.invalid',
    '〒', '000-0000', '氏名', '店舗名', '住所', '会員番号', '購入日',
  ];
  for (const text of examples) {
    for (const field of ['name', 'ingredientName']) {
      const checked = validate({ ...row, [field]: text });
      assert.deepEqual(checked.candidates, []);
      assert.deepEqual(checked.notices, ['candidates_removed']);
    }
    const checked = validate({ ...row, note: text });
    assert.deepEqual(checked.candidates, [{ ...row, id: 'c1' }]);
    assert.deepEqual(checked.notices, []);
  }
});

test('V3 preserves ordinary receipt and fridge names, including their original spelling', () => {
  const rows = [
    row,
    { ...row, name: '牛乳 1L', ingredientName: '牛乳', quantity: 1, unit: 'L' },
    { ...row, name: 'ﾄﾏﾄ', ingredientName: 'トマト', quantity: null, unit: null,
      confident: false, note: '量は読み取れません' },
    { ...row, name: '鶏もも肉 300g', ingredientName: '鶏もも肉', quantity: 300, unit: 'g' },
    { ...row, name: 'ねぎ', ingredientName: 'ねぎ', quantity: null, unit: null },
  ];
  const checked = validate(...rows);
  assert.deepEqual(checked.candidates, rows.map((candidate, i) => ({ ...candidate, id: 'c' + (i + 1) })));
  assert.deepEqual(checked.notices, []);
});

test('V4 excludes exact non-food names and increases ignored', () => {
  const rows = [
    'レジ袋', 'ビニール袋', '袋', 'ポイント', '割引', '値引', 'クーポン', '消費税', '税', '洗剤', 'シャンプー',
    'ティッシュ', '日用品', 'たばこ', 'タバコ', 'ビール', '酒', 'ワイン', '日本酒', '薬',
    'ＢＡＧ', 'ＴＡＸ', 'DISCOUNT', 'COUPON', 'BEER', 'ＷＩＮＥ', 'CIGARETTE',
  ].map(ingredientName => ({ ...row, name: ingredientName, ingredientName }));
  const food = { ...row, name: 'ビール酵母', ingredientName: 'ビール酵母' };
  assert.deepEqual(validate(...rows, food), {
    status: 'ok', candidates: [{ ...food, id: 'c1' }], ignored: 3 + rows.length, notices: ['candidates_removed'],
  });
});

test('V5 keeps duplicate ingredients in the original order and V6 reissues IDs', () => {
  const first = { ...row, name: 'ﾄﾏﾄ', ingredientName: 'ﾄﾏﾄ' };
  const second = { ...row, name: 'トマト 4個', ingredientName: 'トマト', quantity: 4 };
  const third = { ...row, name: 'ト マト', ingredientName: 'ト マト' };
  assert.deepEqual(validate(first, second, third).candidates, [
    { ...first, id: 'c1' }, { ...second, id: 'c2' }, { ...third, id: 'c3' },
  ]);
});

test('V6 keeps up to 40 valid candidates and announces truncation', () => {
  const rows = Array.from({ length: 41 }, (_, index) => ({ ...row, name: '卵 ' + (index + 1) }));
  const kept = rows.slice(0, 40).map((candidate, i) => ({ ...candidate, id: 'c' + (i + 1) }));
  assert.deepEqual(validate(...rows), {
    status: 'ok', candidates: kept, ignored: 3, notices: ['candidates_removed'],
  });
  assert.deepEqual(validate(...rows.slice(0, 40)).notices, []);
  assert.equal(validate(...rows.slice(0, 40), { ...row, quantity: [] }), null);
});

test('vision empties no_food with candidates and allows ok with none', () => {
  assert.deepEqual(validateVisionResult({ ...answer(), status: 'no_food' }), {
    status: 'no_food', candidates: [], ignored: 3, notices: ['candidates_removed'],
  });
  assert.deepEqual(validateVisionResult({ ...answer([]), status: 'no_food' }), {
    status: 'no_food', candidates: [], ignored: 3, notices: [],
  });
  assert.deepEqual(validate(), { ...answer([]), notices: [] });
});
