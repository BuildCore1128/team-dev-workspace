// PM tool: mutation check of the acceptance suite. Applies one deliberate bug at a time to the reference
// implementation (in a scratch copy) and records which layer (unit/static vs e2e) catches it.
// Usage: node mutation.mjs <scratchDir> [unit|all]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const scratch = process.argv[2];
const mode = process.argv[3] || 'all';
const only = process.argv[4] ? new RegExp(process.argv[4]) : null; // optional: run only mutants whose name matches
if (!scratch) throw new Error('usage: node mutation.mjs <scratchDir> [unit|all] [nameRegex]');

// [name, file, find, replace, kind]  kind: 'logic' (unit should kill) | 'ui' (e2e should kill if unit does not)
const M = [
  ['search: ignore minutes in sort', 'src/search.js', 'if (a.recipe.minutes !== b.recipe.minutes) return a.recipe.minutes - b.recipe.minutes;', '', 'logic'],
  ['search: id tiebreak reversed', 'src/search.js', 'if (a.recipe.id < b.recipe.id) return -1;', 'if (a.recipe.id < b.recipe.id) return 1;', 'logic'],
  ['search: genre filters instead of reorders', 'src/search.js', '.sort(compare);', '.filter(function (x) { return !genres.length || x.preferred; }).sort(compare);', 'logic'],
  ['search: prefix (fuzzy) matching', 'src/search.js', 'return aliasIndex.has(key) ? aliasIndex.get(key) : null;', 'if (aliasIndex.has(key)) return aliasIndex.get(key); var hit = null; aliasIndex.forEach(function (v, k) { if (!hit && k.indexOf(key) === 0) hit = v; }); return hit;', 'logic'],
  ['search: ingredient ids accepted as seasonings', 'src/search.js', 'if (SEASONING_IDS.indexOf(id) >= 0) have.add(id);', 'have.add(id);', 'logic'],
  ['search: unrecognized not de-duplicated', 'src/search.js', 'if (!seen.has(key)) {', 'if (true) {', 'logic'],
  ['search: NFKC dropped', 'src/search.js', "text.normalize('NFKC').toLowerCase().trim()", 'text.toLowerCase().trim()', 'logic'],
  ['search: katakana folding dropped', 'src/search.js', "return toHiragana(text.normalize('NFKC').toLowerCase().trim());", "return text.normalize('NFKC').toLowerCase().trim();", 'logic'],
  ['search: 「・」 not a separator', 'src/search.js', 'var SEPARATORS = /[、,;\\/・。\\s]+/;', 'var SEPARATORS = /[、,;\\/。\\s]+/;', 'logic'],
  ['search: no-match reported as ok', 'src/search.js', "status: found.length ? 'ok' : 'no-match',", "status: 'ok',", 'logic'],
  ['search: mutates its argument', 'src/search.js', 'var genres = Array.isArray(a.genres) ? a.genres : [];', 'var genres = Array.isArray(a.genres) ? a.genres : []; genres.sort();', 'logic'],
  ['search: some() instead of every()', 'src/search.js', 'r.required.every(', 'r.required.some(', 'logic'],
  ['search: unrecognized shows normalized key', 'src/search.js', 'unrecognized.push(token);', 'unrecognized.push(key);', 'logic'],
  ['search: empty input treated as no-match', 'src/search.js', "return { status: 'empty-input', matches", "return { status: 'no-match', matches", 'logic'],
  ['storage: configured truthy', 'src/storage.js', 'configured: raw.configured === true,', 'configured: !!raw.configured,', 'logic'],
  ['storage: loses catalog order + duplicates', 'src/storage.js', 'return order.filter(function (id) { return list.indexOf(id) >= 0; });', 'return list.filter(function (id) { return order.indexOf(id) >= 0; });', 'logic'],
  ['storage: save throws on failure', 'src/storage.js', 'return true;\n    } catch (e) {\n      return false;', 'return true;\n    } catch (e) {\n      throw e;', 'logic'],
  ['storage: version not checked', 'src/storage.js', ' || raw.version !== SCHEMA_VERSION', '', 'logic'],
  ['storage: wrong key', 'src/storage.js', "var STORAGE_KEY = 'recipe-app:v1';", "var STORAGE_KEY = 'recipe-app';", 'logic'],
  ['storage: getLocalStorage lets SecurityError escape', 'src/storage.js', 'try {\n      return scope && scope.localStorage ? scope.localStorage : null;\n    } catch (e) {\n      return null;\n    }', 'return scope && scope.localStorage ? scope.localStorage : null;', 'logic'],
  ['catalog: oyakodon minutes changed', 'src/catalog.js', '"minutes": 25', '"minutes": 20', 'logic'],
  ['catalog: step mentions an item not in the recipe', 'src/catalog.js', 'しょうゆを鍋肌から回し入れ、全体を混ぜます。', '塩を鍋肌から回し入れ、全体を混ぜます。', 'logic'],
  ['catalog: meat recipe lacks 火が通る', 'src/catalog.js', '鶏肉に火が通ったのを確かめ、', '鶏肉を確かめ、', 'logic'],
  ['catalog: alias collision (ねぎ on onion)', 'src/catalog.js', '"オニオン"', '"オニオン", "ねぎ"', 'logic'],
  ['catalog: required item dropped from a recipe', 'src/catalog.js', '"required": [\n      "kimchi",\n      "oil",\n      "pork",', '"required": [\n      "oil",\n      "pork",', 'logic'],
  ['app: innerHTML for the notice', 'src/app.js', "var notice = make('p', 'notice', '次の言葉は登録されていないため、使っていません：' + result.unrecognized.join('、'));", "var notice = make('p', 'notice'); notice.innerHTML = '次の言葉は登録されていないため、使っていません：' + result.unrecognized.join('、');", 'ui'],
  ['app: focus not moved to results', 'src/app.js', '    els.results.focus();\n', '', 'ui'],
  ['app: back does not focus the card', 'src/app.js', '{ cards[i].focus(); return; }', '{ return; }', 'ui'],
  ['app: no preferred badge', 'src/app.js', 'if (isPreferred) {', 'if (false) {', 'ui'],
  ['app: stored settings ignored at startup', 'src/app.js', 'if (settings.configured) showSearch();', 'if (false) showSearch();', 'ui'],
  ['app: settings not reflected when reopened', 'src/app.js', '    applySettingsToForm();\n    els.cancel.hidden', '    els.cancel.hidden', 'ui'],
  ['app: search view stays visible under detail', 'src/app.js', 'Object.keys(views).forEach(function (key) { views[key].hidden = key !== name; });', "Object.keys(views).forEach(function (key) { if (key === 'search' && name === 'detail') return; views[key].hidden = key !== name; });", 'ui'],
  ['app: settings never saved', 'src/app.js', '    app.saveSettings(store, settings);\n', '', 'ui'],
  ['app: optional marker missing', 'src/app.js', "(entry.kind === 'optional' ? '（なくてもOK）' : '')", "''", 'ui'],
  ['app: cancel button shown on first launch', 'src/app.js', 'els.cancel.hidden = !settings.configured;', 'els.cancel.hidden = false;', 'ui'],
  ['app: detail focus not moved', 'src/app.js', '    els.detailTitle.focus();\n', '', 'ui'],
  ['app: search runs on every keystroke is not requested; Enter ignored (button type=button)', 'index.html', '<button type="submit" class="primary" data-testid="search-button">', '<button type="button" class="primary" data-testid="search-button">', 'ui'],
  ['css: [hidden] rule removed', 'styles.css', '[hidden] { display: none !important; }', '', 'ui'],
  ['css: focus outline removed', 'styles.css', ':focus-visible,\n[tabindex="-1"]:focus {\n  outline: 3px solid var(--focus);\n  outline-offset: 2px;\n}', 'button:focus { outline: none; }', 'ui'],
  ['css: buttons shorter than 44px', 'styles.css', 'min-height: 48px;\n  padding: 8px 20px;', 'min-height: 0;\n  padding: 0 20px;\n  line-height: 1.2;', 'ui'],
  ['css: low-contrast muted text', 'styles.css', '--muted: #5c4d3f;', '--muted: #b0a090;', 'ui'],
  ['css: forces horizontal scroll on mobile', 'styles.css', 'max-width: 720px;\n  margin: 0 auto;', 'min-width: 500px;\n  max-width: 720px;\n  margin: 0 auto;', 'ui'],
  ['css: body line-height 1.2', 'styles.css', 'line-height: 1.7;', 'line-height: 1.2;', 'ui'],
  ['css: body font 14px', 'styles.css', 'font-size: 18px;', 'font-size: 14px;', 'ui'],
  ['css: wide desktop content (no max-width)', 'styles.css', 'max-width: 720px;', 'max-width: 100%;', 'ui'],
  ['html: CSP loosened', 'index.html', "script-src 'self'", "script-src 'self' 'unsafe-inline'", 'ui'],
  ['html: absolute script path', 'index.html', '<script src="./src/app.js" defer>', '<script src="/src/app.js" defer>', 'ui'],
  ['html: scripts loaded in wrong order', 'index.html', '  <script src="./src/catalog.js" defer></script>\n  <script src="./src/search.js" defer></script>', '  <script src="./src/search.js" defer></script>\n  <script src="./src/catalog.js" defer></script>', 'ui'],
];

function copyScratch(dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(scratch, dest, { recursive: true, filter: (s) => !s.includes(`${path.sep}.tmp`) });
}
function run(cmd, args, cwd, timeout) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout, windowsHide: true });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, timedOut: r.error?.code === 'ETIMEDOUT' };
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-mut-'));
const dir = path.join(work, 'm');
const rows = [];
const t0 = Date.now();

// baseline
copyScratch(dir);
const base = run(process.execPath, ['--test'], dir, 120000);
console.log(`baseline unit: exit ${base.code}`);
if (base.code !== 0) { console.log(base.out.slice(-2000)); process.exit(2); }

for (const [name, file, find, repl, kind] of M) {
  if (only && !only.test(name)) continue;
  copyScratch(dir);
  const p = path.join(dir, file);
  const src = fs.readFileSync(p, 'utf8');
  const n = src.split(find).length - 1;
  if (n !== 1) { rows.push({ name, result: `BAD-MUTANT (pattern occurs ${n}x)` }); console.log(`?? ${name}: pattern occurs ${n}x`); continue; }
  fs.writeFileSync(p, src.replace(find, () => repl));
  const unit = run(process.execPath, ['--test'], dir, 120000);
  let result;
  if (unit.code !== 0) {
    const failing = [...unit.out.matchAll(/^\s*✖ (.+?) \(/gm)].map((m) => m[1]).slice(0, 2);
    result = `KILLED by unit/static  [${failing.join(' | ')}]`;
  } else if (mode === 'unit') {
    result = 'SURVIVED unit (e2e not run)';
  } else {
    const t1 = Date.now();
    const e2e = run(process.execPath, ['tests/e2e/ui.e2e.mjs'], dir, 240000);
    const failed = [...e2e.out.matchAll(/^\s+FAIL (.+)$/gm)].map((m) => m[1]);
    if (e2e.timedOut) result = 'e2e TIMEOUT';
    else if (e2e.code !== 0) result = `KILLED by e2e (${failed.length} scenario(s) failed, ${Math.round((Date.now() - t1) / 1000)}s)  [${[...new Set(failed.map((f) => f.replace(/^(http-subpath|file) \/ /, '')))].slice(0, 2).join(' | ')}]`;
    else result = `*** SURVIVED unit + e2e *** (${Math.round((Date.now() - t1) / 1000)}s)`;
  }
  rows.push({ name, kind, result });
  console.log(`${result.startsWith('***') || result.startsWith('SURV') || result.startsWith('e2e T') ? '!!' : 'ok'} [${kind}] ${name}\n     -> ${result}`);
}

const survived = rows.filter((r) => /SURVIVED|BAD-MUTANT|TIMEOUT/.test(r.result));
console.log(`\nmutants: ${rows.length}, killed: ${rows.length - survived.length}, survived/bad: ${survived.length}  (${Math.round((Date.now() - t0) / 1000)}s)`);
for (const s of survived) console.log(` - ${s.name}: ${s.result}`);
fs.rmSync(work, { recursive: true, force: true });
process.exit(survived.length ? 1 : 0);
