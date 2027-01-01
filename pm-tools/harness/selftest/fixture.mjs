// テスト用の「世界」: 一時ディレクトリに、小さなリポジトリ・ローカルの bare リポジトリ（origin の代わり）・状態ディレクトリ・偽エージェントを作る。
import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../lib/config.mjs';
import { Store } from '../lib/store.mjs';
import { readJsonl } from '../lib/util.mjs';

// ハーネスが起動する git でも、同じテスト用の識別子を使う。
Object.assign(process.env, {
  GIT_AUTHOR_NAME: 'Fixture',
  GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'Fixture',
  GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
});

const here = path.dirname(fileURLToPath(import.meta.url));
export const FAKE_AGENT = path.join(here, 'fake-agent.mjs');
export const FAKE_SK = ['sk-', 'abcdefghijklmnopqrstuvwxyz0123'].join('');
export const RUN_MJS = path.join(here, '..', 'run.mjs');

export function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} (${cwd}): ${r.stderr}`);
  return r.stdout;
}

export const GREET_V1 = "'use strict';\nfunction greet(name) {\n  return `Hello, ${name}`;\n}\nmodule.exports = { greet };\n";
export const GREET_POLITE = "'use strict';\nfunction greet(name, options) {\n  if (options && options.polite) return `Good day, ${name}`;\n  return `Hello, ${name}`;\n}\nmodule.exports = { greet };\n";
export const GREET_WRONG = "'use strict';\nfunction greet(name, options) {\n  if (options && options.polite) return `Good day ${name}`;\n  return `Hello, ${name}`;\n}\nmodule.exports = { greet };\n";
export const SHOUT_V1 = "'use strict';\nfunction shout(text) {\n  return `${text.toUpperCase()}!`;\n}\nmodule.exports = { shout };\n";
export const SHOUT_TRIM = "'use strict';\nfunction shout(text) {\n  return `${String(text).trim().toUpperCase()}!`;\n}\nmodule.exports = { shout };\n";

export const GREET_TEST = `'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { greet } = require('../../../src/greet.js');
test('polite greeting', () => {
  assert.equal(greet('A', { polite: true }), 'Good day, A');
  assert.equal(greet('A'), 'Hello, A');
});
`;
export const SHOUT_TEST = `'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { shout } = require('../../../src/shout.js');
test('shout trims', () => {
  assert.equal(shout('  hi '), 'HI!');
  assert.equal(shout('a'), 'A!');
});
`;

export function proposal(over = {}) {
  return {
    title: '丁寧なあいさつの切り替えを追加', slug: 'polite-greeting', kind: 'feature', size: 'S', priority: 60,
    persona: 'テスト利用者', userStory: '丁寧なあいさつを選べるようにしたい', problem: '常にくだけた言い方になる', valueHypothesis: '場面に合わせられる',
    whyNow: '小さく試せるので、まず着手します', touches: ['src/greet.js'], ui: false, risks: '特になし', titleKo: '정중한 인사 추가', whyKo: '상황에 맞는 인사를 위해', effectKo: '인사 방식을 고를 수 있습니다', ...over,
  };
}
export const P_GREET = () => proposal();
export const P_SHOUT = () => proposal({ title: '叫び声の前後の空白を削る', slug: 'shout-trim', priority: 50, touches: ['src/shout.js'], titleKo: '공백 제거 기능', whyKo: '입력을 정리하기 위해', effectKo: '공백이 무시됩니다' });

/** 標準のシナリオ: 2 つの企画。実装は 1 回目で正しい。 */
export function happyScenario(extra = {}) {
  return {
    plan: { proposals: [P_GREET(), P_SHOUT()] },
    spec: {
      'H-0001': [{ allowedFiles: ['src/greet.js'], testName: 'greet.test.js', testSource: GREET_TEST }],
      'H-0002': [{ allowedFiles: ['src/shout.js'], testName: 'shout.test.js', testSource: SHOUT_TEST }],
    },
    codex: { 'H-0001': [{ writes: { 'src/greet.js': GREET_POLITE } }], 'H-0002': [{ writes: { 'src/shout.js': SHOUT_TRIM } }] },
    review: { default: [{ verdict: 'APPROVED' }] },
    gh: { authed: true },
    ...extra,
  };
}

export function makeWorld({ scenario = happyScenario(), config = {}, noRemote = false, approvals } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hw-'));
  const origin = path.join(root, 'origin.git');
  const repo = path.join(root, 'repo');
  const stateDir = path.join(root, 'state');
  const worktreeRoot = path.join(root, 'wt');
  const scDir = path.join(root, 'scenario');
  fs.mkdirSync(repo, { recursive: true }); fs.mkdirSync(scDir, { recursive: true });
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(repo, 'init', '-q', '-b', 'main');
  const files = {
    'AGENTS.md': '# テスト用のルール\nPM 所有のファイルは編集しない。\n',
    'README.md': '# テスト用のプロダクト\n挨拶を返す小さなライブラリです。\n',
    'package.json': '{ "name": "fixture", "version": "0.0.0", "private": true, "scripts": { "test": "node --test" } }\n',
    '.gitignore': 'node_modules/\n.tmp/\n',
    'docs/SPEC.md': '# 仕様\n## 1. 挨拶\n`greet(name)` は `Hello, <name>` を返す。\n',
    'src/greet.js': GREET_V1,
    'src/shout.js': SHOUT_V1,
    'tests/base.test.js': "'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert/strict');\nconst { greet } = require('../src/greet.js');\nconst { shout } = require('../src/shout.js');\ntest('base', () => { assert.equal(greet('A'), 'Hello, A'); assert.equal(shout('a'), 'A!'); });\n",
  };
  for (const [rel, text] of Object.entries(files)) { const abs = path.join(repo, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, text); }
  git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'init');
  if (!noRemote) { git(repo, 'remote', 'add', 'origin', origin); git(repo, 'push', '-q', 'origin', 'main'); }

  const scFile = path.join(scDir, 'scenario.json');
  fs.writeFileSync(scFile, JSON.stringify(scenario));
  const fake = (tool) => ({ cmd: process.execPath, args: [FAKE_AGENT, tool] });
  const overrides = {
    repo, stateDir, worktreeRoot, baseBranch: 'main', remote: 'origin', prTarget: 'main', repoSlug: 'BuildCore1128/team-dev-workspace',
    allowedRepos: ['BuildCore1128/team-dev-workspace'],
    claudeCmd: fake('claude'), codexCmd: fake('codex'), ghCmd: fake('gh'),
    gates: { unit: ['--test'], e2e: null, e2eExtraGlob: 'tests/e2e/tasks/{{id}}.e2e.mjs' },
    retryDelayMs: 0, fetchEveryMin: 0,
    timeoutsMin: { plan: 2, spec: 2, implement: 2, review: 2, brief: 2, pr: 2, unitTests: 2, e2e: 2, stall: 2 },
    ...config,
  };
  const cfg = loadConfig(overrides);
  const store = new Store(cfg);
  if (approvals !== null) {
    const data = approvals ?? { version: 1, approvals: ['push', 'pr-create'].map((operation) => ({
      id: `fixture-${operation}`, operation, repo: 'BuildCore1128/team-dev-workspace', branch: 'harness/*',
      count: 1000, expiresAt: '2099-01-01T00:00:00Z',
    })) };
    fs.writeFileSync(path.join(cfg.stateDir, 'approvals.json'), JSON.stringify(data));
  }
  const env = { ...process.env, FAKE_SCENARIO: scFile, HARNESS_NO_ENV_FILE: '1' };
  const world = {
    root, repo, origin, stateDir, worktreeRoot, cfg, store, scFile, env, overrides,
    calls: () => readJsonl(path.join(scDir, 'calls.jsonl')),
    callsOf: (tool, stage) => readJsonl(path.join(scDir, 'calls.jsonl')).filter((c) => c.tool === tool && (!stage || c.stage === stage)),
    setScenario(next) { fs.writeFileSync(scFile, JSON.stringify(next)); },
    state: () => store.load(),
    originBranches: () => git(origin, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').filter(Boolean),
    writeConfigFile() { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(path.join(stateDir, 'config.json'), JSON.stringify(overrides)); },
    /** run.mjs を別プロセスで起動する（クラッシュ・重複起動のテスト用）。 */
    spawnRun(args = ['tick'], extraEnv = {}) {
      world.writeConfigFile();
      return spawn(process.execPath, [RUN_MJS, ...args], {
        env: { ...env, HARNESS_STATE_DIR: stateDir, ...extraEnv, HARNESS_NO_ENV_FILE: '1' },
        stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      });
    },
    cleanup() {
      try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 一時ディレクトリなので、残っても害は無い */ }
    },
  };
  // in-process で偽エージェントを起動する場合に、環境変数を渡すため
  process.env.FAKE_SCENARIO = scFile;
  process.env.FAKE_ORIGIN = origin;
  return world;
}

export const waitExit = (child, timeoutMs = 120000) => new Promise((resolve, reject) => {
  let out = ''; let err = '';
  child.stdout?.on('data', (d) => { out += d; }); child.stderr?.on('data', (d) => { err += d; });
  const t = setTimeout(() => { child.kill(); reject(new Error(`timeout waiting for child\nstdout: ${out.slice(-800)}\nstderr: ${err.slice(-800)}`)); }, timeoutMs);
  child.on('exit', (code, signal) => { clearTimeout(t); resolve({ code, signal, out, err }); });
});

export const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function waitFor(fn, { timeout = 20000, every = 100, what = 'condition' } = {}) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { const v = await fn(); if (v) return v; await sleep(every); }
  throw new Error(`timed out waiting for ${what}`);
}
