export const CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/u;
const singleCjk = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]$/u;
const asciiAlnum = /[a-z0-9]/;

export function fold(text) {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

export function norm(text) {
  return fold(text).replace(/[ ・]/gu, '');
}

export function hasQuote(foldedRequest, quote) {
  const compact = norm(quote);
  if ([...compact].length < 2 && !singleCjk.test(compact)) return false;

  const phrase = fold(quote);
  const startsWithWord = asciiAlnum.test(phrase[0]);
  const endsWithWord = asciiAlnum.test(phrase.at(-1));
  for (let at = foldedRequest.indexOf(phrase); at !== -1; at = foldedRequest.indexOf(phrase, at + 1)) {
    const before = foldedRequest[at - 1] ?? '';
    const after = foldedRequest[at + phrase.length] ?? '';
    if ((!startsWithWord || !asciiAlnum.test(before)) && (!endsWithWord || !asciiAlnum.test(after))) return true;
  }
  return false;
}

export function groundedNumber(foldedRequest, number) {
  return foldedRequest.match(/[0-9]+/g)?.includes(String(number)) ? number : 0;
}
