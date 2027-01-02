'use strict';

const assert = require('node:assert/strict');
const { readdirSync, readFileSync } = require('node:fs');
const { join, relative, resolve } = require('node:path');
const test = require('node:test');

const root = resolve(__dirname, '../..');
const directories = ['recommend', 'pantry', 'photo', 'profile', 'plan', 'shopping', 'detail', 'chat'];
const files = ['index.html', 'chat.html', 'src/app.js', 'worker/src/errors.mjs'];
for (const dir of directories) {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && /\.(?:html|css|m?js)$/u.test(entry.name)) {
      files.push(relative(root, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
    }
  }
}

const ja = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー]';
const rules = {
  R1: new RegExp(`${ja} +(?:[0-9０-９）}]|\\$\\{)|[0-9０-９}）] +${ja}`, 'u'),
  R2: new RegExp(`${ja} +[A-Za-z]|[A-Za-z] +${ja}`, 'u'),
  R4: new RegExp(`${ja} *:`, 'u'),
  R5: / ／|／ /u,
};
const units = /(?<![\w.])(?:[0-9]+(?:[.,][0-9]+)*|\.[0-9]+)([\p{Zs}\t]*)(?:kcal|kg|ml|MB|g|L)(?!\w)/gu;

function withoutComments(file, source) {
  const blank = (comment) => comment.replace(/[^\r\n]/gu, ' ');
  if (file.endsWith('.html')) return source.replace(/<!--[\s\S]*?-->/gu, blank);

  // 文字列中のURLやテンプレートを残し、コメントの改行は行番号のために残す。
  return source.replace(/'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`|\\.|(\/\/[^\r\n]*|\/\*[\s\S]*?\*\/)/gu,
    (token, comment) => comment ? blank(comment) : token);
}

const oldCopy = {
  W1: ['数えていない料理・材料があります。この数字は、数えられた分だけの合計です。'],
  W2: ['見つからない料理（数えていません）', 'ため、数えていません', '）は、数えていません'],
  W3: ['／登録がない', '件（数えていません）'],
  W4: ["'登録がありません'", '"登録がありません"', '　登録がありません'],
  W5: ['この数字は、入れた材料だけの合計です。'],
};

test('対象の画面文言とWorkerのエラーがR1〜R5とW1〜W5に従う', () => {
  const violations = [];
  for (const file of files.sort()) {
    const source = withoutComments(file, readFileSync(join(root, file), 'utf8'));
    for (const [index, line] of source.split(/\r?\n/u).entries()) {
      const location = `${file}:${index + 1}`;
      for (const [rule, pattern] of Object.entries(rules)) {
        const match = line.match(pattern);
        if (match) violations.push(`${location} ${rule} ${JSON.stringify(match[0])}`);
      }
      for (const [quantity, space] of line.matchAll(units)) {
        if (space !== ' ') violations.push(`${location} R3 ${JSON.stringify(quantity)}`);
      }
      for (const [rule, phrases] of Object.entries(oldCopy)) {
        for (const phrase of phrases) {
          if (line.includes(phrase)) violations.push(`${location} ${rule} ${JSON.stringify(phrase)}`);
        }
      }
    }
  }
  assert.equal(violations.length, 0, violations.join('\n'));
});

test('W6の出典は日本語の接頭辞と英語の原文を保つ', () => {
  const { SOURCES } = require('../../nutrition/nutrition-core.js');
  assert.equal(SOURCES.usda, '1個の重さの目安：U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, 2019. fdc.nal.usda.gov.');
});
