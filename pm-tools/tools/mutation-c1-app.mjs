// Usage: node mutation-c1-app.mjs <repoRoot> [--dry] [nameRegex]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Script } from 'node:vm';

const appFile = 'src/app.js';
const excluded = new Set(['.git', '.tmp', 'node_modules']);

// [name, find, replacement, optional reason for an equivalent mutation]
const mutants = [
  ['01 auto-refresh disabled', 'function scheduleSearchRefresh() {', 'function scheduleSearchRefresh() { return;'],
  ['02 debounce 300 -> 3000 ms', '}, 300);', '}, 3000);'],
  ['03 debounce 300 -> 0 ms', '}, 300);', '}, 0);'],
  ['04 IME compositionstart leaves timer running',
    "ingredientInput.addEventListener('compositionstart', () => window.clearTimeout(searchRefreshTimer));",
    "ingredientInput.addEventListener('compositionstart', () => {});"],
  ['05 IME composing input schedules refresh', 'if (!event.isComposing) scheduleSearchRefresh();', 'scheduleSearchRefresh();'],
  ['06 IME compositionend skips refresh',
    "ingredientInput.addEventListener('compositionend', scheduleSearchRefresh);",
    "ingredientInput.addEventListener('compositionend', () => {});"],
  ['07 settings save keeps lastSearchedInput', '      lastSearchedInput = undefined;\n', ''],
  ['08 auto-refresh skips focus restoration', 'active !== results && results.contains(active)', 'false'],
  ['09 auto-refresh restores focus to results only', '(card ?? results).focus();', 'results.focus();'],
  ['10 auto-refresh steals input focus',
    'renderResults(search({ input: lastSearchedInput, genres: settings.genres, seasonings: settings.seasonings }));',
    'renderResults(search({ input: lastSearchedInput, genres: settings.genres, seasonings: settings.seasonings })); results.focus();'],
  ['11 search submit skips results focus', '\n    results.focus();\n  });', '\n  });'],
  ['12 assist panels omitted', "    if (status === 'ok' || status === 'no-match') renderSuggestions(recognized);\n", ''],
  ['13 assist panels omitted on no-match', "if (status === 'ok' || status === 'no-match') renderSuggestions(recognized);",
    "if (status === 'ok') renderSuggestions(recognized);"],
  ['14 near-miss list cap 5 -> 4', '.slice(0, 5)', '.slice(0, 4)'],
  ['15 near-miss maxMissing 2 -> 1', 'maxMissing: 2', 'maxMissing: 1'],
  ['16 shopping budget 3 -> 2', "budget: 3, only: 'any'", "budget: 2, only: 'any'"],
  ['17 shopping plan shown at zero gain', 'if (gain > 0) {', 'if (gain >= 0) {'],
];

const stages = [
  ['unit', ['--test'], 60_000, /^\s*(?:not ok \d+ - |✖ )(?!failing tests\b)(.+)$/m],
  ['e2e', ['tests/e2e/ui.e2e.mjs'], 180_000, /^  FAIL (?:http-subpath|file) \/ (.+)$/m],
];

function mutate(source, [name, find, replacement]) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const parts = source.split(find.replaceAll('\n', eol));
  if (parts.length !== 2) throw new Error(`${name}: ${appFile} pattern occurs ${parts.length - 1}x (expected 1)`);
  return parts.join(replacement.replaceAll('\n', eol));
}

function run(args, cwd, timeout) {
  return spawnSync(process.execPath, args, { cwd, timeout, killSignal: 'SIGKILL', encoding: 'utf8', windowsHide: true });
}

function output(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim();
}

function runTests(cwd, baseline = false) {
  for (const [stage, args, timeout, failurePattern] of stages) {
    const result = run(args, cwd, timeout);
    const reason = result.error?.code === 'ETIMEDOUT' ? 'TIMEOUT'
      : result.error?.message ?? (result.signal ? `signal ${result.signal}` : `exit ${result.status}`);
    if (baseline) console.log(`baseline ${stage}: ${reason}`);
    if (result.status === 0 && !result.error) continue;

    const log = output(result);
    if (baseline && log) console.error(log.slice(-2000));
    if (!baseline && result.error && result.error.code !== 'ETIMEDOUT') {
      throw new Error(`${stage}: ${reason}`);
    }
    return { stage: `${stage} (${reason})`, test: log.match(failurePattern)?.[1].slice(0, 100) ?? '' };
  }
  return null;
}

function main([repoRoot, ...args]) {
  const dry = args[0] === '--dry';
  const [pattern, ...extra] = dry ? args.slice(1) : args;
  if (!repoRoot || extra.length) throw new Error('usage: node mutation-c1-app.mjs <repoRoot> [--dry] [nameRegex]');
  const only = new RegExp(pattern);
  const selected = mutants.filter(([name]) => only.test(name));
  if (!selected.length) throw new Error(`no mutant name matches ${only}`);
  const repo = fs.realpathSync.native(repoRoot);
  const rows = [];

  if (dry) {
    const source = fs.readFileSync(path.join(repo, appFile), 'utf8');
    for (const mutant of selected) {
      const [name, , , equiv] = mutant;
      const changed = mutate(source, mutant);
      try {
        new Script(changed);
      } catch (error) {
        throw new Error(`${name}: ${appFile} syntax check: ${error.message}`);
      }
      rows.push({ name: equiv ? `${name} [equiv: ${equiv}]` : name, matches: 1, syntax: 'OK' });
    }
    console.table(rows);
    console.log(`dry: ${rows.length}/${selected.length} mutants matched exactly once and passed syntax check`);
    return 0;
  }

  const temp = fs.realpathSync.native(os.tmpdir());
  const relative = path.relative(repo, temp);
  if (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..') {
    throw new Error('temporary directory must be outside the repository');
  }
  const work = fs.realpathSync.native(fs.mkdtempSync(path.join(temp, 'c1-mut-')));
  function copyTree(name) {
    const dest = path.join(work, name);
    fs.cpSync(repo, dest, {
      recursive: true,
      dereference: true,
      filter: (source) => source === repo || !excluded.has(path.basename(source).toLowerCase()),
    });
    return dest;
  }

  try {
    if (runTests(copyTree('baseline'), true)) return 2;

    for (const mutant of selected) {
      const [name, , , equiv] = mutant;
      const cwd = copyTree(`mutant-${rows.length + 1}`);
      const file = path.join(cwd, appFile);
      fs.writeFileSync(file, mutate(fs.readFileSync(file, 'utf8'), mutant));
      const check = run(['--check', appFile], cwd, 60_000);
      if (check.status !== 0 || check.error) {
        throw new Error(`${name}: ${appFile} syntax check failed\n${check.error?.message ?? output(check)}`);
      }

      const failure = runTests(cwd);
      const row = {
        name: equiv ? `${name} [equiv: ${equiv}]` : name,
        result: failure ? 'KILLED' : 'SURVIVED',
        stage: failure?.stage ?? '',
        test: failure?.test ?? '',
      };
      rows.push(row);
      console.log(`${row.result} ${row.name}${failure ? ` (${row.stage})` : ''}`);
      fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
    }

    console.table(rows);
    const survived = rows.filter(({ result }) => result === 'SURVIVED').length;
    console.log(`mutants: ${rows.length}, killed: ${rows.length - survived}, survived: ${survived}`);
    return survived ? 1 : 0;
  } finally {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 3 });
  }
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 3;
}
