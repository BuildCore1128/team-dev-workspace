// ハーネスの部品の単体テスト。AI は呼ばない。実際のファイル・プロセス・git を使う。
//   node pm-tools/harness/selftest/unit.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess, { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { acquireLock, holderAlive } from '../lib/lock.mjs';
import { TRANSITIONS, RECOVERY, abandon, block, newTask, recover, transition, unblock } from '../lib/machine.mjs';
import { assertSafePush, classifyPushError, repoSlugFromUrl, safeSlug, commitAll, git, headTreeSha, pushBranch, remoteBranchSha, workTreeSha } from '../lib/git.mjs';
import { agentEnv, classifyClaudeError, effectiveTokens, resolveCodex, selectClaude, selectCodex } from '../lib/agents.mjs';
import { cleanEnv, proposalScopeProblems, isUiChange, parseE2e, runE2e } from '../lib/gates.mjs';
import { HARNESS_DIR, defaultConfig, loadConfig as readConfig, loadEnvFiles } from '../lib/config.mjs';
import { doctor } from '../lib/doctor.mjs';
import { killTree, runChild, isPidAlive, spawnOptions } from '../lib/proc.mjs';
import { Store } from '../lib/store.mjs';
import { composePrBody } from '../lib/pr.mjs';
import { enforceVerdict, validateProposal } from '../lib/stages.mjs';
import { HarnessError, atomicWriteFile, atomicWriteJson, fillTemplate, findLeaks, globToRegExp, isInside, longPath, matchesAny, overlapsGlob, readJson, redact } from '../lib/util.mjs';
import { FAKE_SK, sleep, waitFor, isAlive, makeWorld } from './fixture.mjs';
import { makeCtx, recoverCrashed } from '../lib/tick.mjs';
import * as approvals from '../lib/approvals.mjs';

process.env.HARNESS_NO_ENV_FILE = '1';

const loadConfig = (overrides, env = {}) => readConfig(overrides, env);
const tmp = (p = 'hu-') => fs.mkdtempSync(path.join(os.tmpdir(), p));
const rmrf = (d) => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* 一時ディレクトリ */ } };

test('fixture: Git の作者が未設定でも commitAll でコミットできる', () => {
  const d = tmp();
  try {
    const repo = path.join(d, 'repo');
    fs.mkdirSync(repo);
    const config = path.join(d, 'no-identity.gitconfig');
    fs.writeFileSync(config, '[user]\n\tuseConfigOnly = true\n');
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(GIT_|EMAIL$)/i.test(name)));
    env.GIT_CONFIG_GLOBAL = config;
    env.GIT_CONFIG_NOSYSTEM = '1';
    const script = `
      import ${JSON.stringify(new URL('./fixture.mjs', import.meta.url).href)};
      import { commitAll, git } from ${JSON.stringify(new URL('../lib/git.mjs', import.meta.url).href)};
      import assert from 'node:assert/strict';
      import fs from 'node:fs';

      const repo = process.cwd();
      git(repo, ['init', '-q']);
      fs.writeFileSync('recipe.txt', 'fixture');
      assert.equal(commitAll(repo, 'fixture commit').committed, true);
      assert.equal(git(repo, ['rev-list', '--count', 'HEAD']).out.trim(), '1');
    `;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: repo, env, encoding: 'utf8', windowsHide: true,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
  } finally { rmrf(d); }
});

// ------------------------------------------------------------------ util

test('atomicWriteJson: .bak を残し、tmp が残らず、本体が壊れていれば .bak から読める', () => {
  const d = tmp();
  try {
    const f = path.join(d, 's.json');
    atomicWriteJson(f, { v: 1 });
    atomicWriteJson(f, { v: 2 });
    assert.deepEqual(readJson(f), { v: 2 });
    assert.deepEqual(JSON.parse(fs.readFileSync(`${f}.bak`, 'utf8')), { v: 1 });
    assert.deepEqual(fs.readdirSync(d).filter((n) => n.includes('.tmp-')), []);
    fs.writeFileSync(f, '{ broken');
    assert.deepEqual(readJson(f), { v: 1 }, '本体が壊れていれば .bak を使う');
    fs.writeFileSync(`${f}.bak`, '{ broken too');
    assert.throws(() => readJson(f), (e) => e instanceof HarnessError && e.kind === 'state-corrupt');
    assert.deepEqual(readJson(path.join(d, 'none.json'), { fallback: true }), { fallback: true });
  } finally { rmrf(d); }
});

test('atomicWriteFile: 書き込み中の途中経過を読み手に見せない（tmp に書いてから rename）', () => {
  const d = tmp();
  try {
    const f = path.join(d, 'a.txt');
    atomicWriteFile(f, 'x'.repeat(100000));
    atomicWriteFile(f, 'short');
    assert.equal(fs.readFileSync(f, 'utf8'), 'short');
  } finally { rmrf(d); }
});

test('glob: ** と * と ? の扱い、パス区切りの正規化', () => {
  assert.ok(matchesAny('src/a/b.js', ['src/**']));
  assert.ok(matchesAny('src\\a\\b.js', ['src/**']), 'Windows の区切りも同じに扱う');
  assert.ok(!matchesAny('srcx/a.js', ['src/**']));
  assert.ok(matchesAny('index.html', ['index.html']));
  assert.ok(!matchesAny('x/index.html', ['index.html']));
  assert.ok(matchesAny('tests/unit/a.test.js', ['tests/unit/**']));
  assert.ok(!matchesAny('tests/units/a.js', ['tests/unit/**']));
  assert.ok(matchesAny('.github/workflows/ci.yml', ['.github/workflows/*.yml']));
  assert.ok(!matchesAny('.github/workflows/sub/ci.yml', ['.github/workflows/*.yml']));
  assert.ok(globToRegExp('a/**/b.js').test('a/b.js') && globToRegExp('a/**/b.js').test('a/x/y/b.js'));
  assert.ok(overlapsGlob('src/**', 'src/a.js') && overlapsGlob('src/a.js', 'src/**') && !overlapsGlob('styles.css', 'src/**'));
});

/** cmd の %~s で、実在するディレクトリの 8.3 短縮名を作る（Windows 以外・短縮名が無効な環境では null）。 */
function shortNameOf(dir) {
  if (process.platform !== 'win32') return null;
  const r = spawnSync('cmd.exe', ['/d', '/s', '/c', `"for %I in ("${dir}") do @echo %~sI"`], { encoding: 'utf8', windowsVerbatimArguments: true });
  const out = (r.stdout || '').trim();
  return r.status === 0 && out && out.toLowerCase() !== dir.toLowerCase() ? out : null;
}

test('longPath / isInside: 8.3 短縮名を正規の長いパスにする（claude の Read/Write が短縮名を拒否するため）。存在しないパスも、親を正規化して扱う', () => {
  const base = tmp('hu-longpath-');
  try {
    const dir = path.join(base, 'a-fairly-long-directory-name');
    fs.mkdirSync(dir);
    const real = fs.realpathSync.native(dir);
    assert.equal(longPath(dir), real, '長い名前のパスは、実体のパスと同じになる');
    const short = shortNameOf(dir);
    if (short) {
      assert.match(short, /~\d/, '前提: 短縮名が実際に作れている');
      assert.equal(longPath(short), real, '短縮名は、長い名前に直る');
      assert.ok(!/~\d/.test(longPath(path.join(short, 'sub', 'new.txt'))), 'まだ無いファイルでも、親の短縮名は直る');
      assert.equal(longPath(path.join(short, 'sub', 'new.txt')), path.join(real, 'sub', 'new.txt'));
      assert.ok(isInside(dir, path.join(short, 'src', 'a.js')), '短縮名で書かれたファイルも、長い名前のディレクトリの「中」と判定する');
      assert.ok(isInside(short, path.join(dir, 'src', 'a.js')));
    }
    assert.ok(isInside(dir, dir), '同じ場所は「中」');
    assert.ok(isInside(dir, path.join(dir, 'x', 'y.txt')));
    assert.ok(!isInside(dir, path.join(base, 'other', 'y.txt')), '兄弟のディレクトリは外');
    assert.ok(!isInside(dir, path.join(dir, '..', 'escape.txt')), '.. で抜けた先は外');
    assert.ok(!isInside(dir, `${dir}-sibling`), '名前が前方一致するだけの別ディレクトリは外');
  } finally { rmrf(base); }
});

test('findLeaks / redact: 鍵・トークン・ユーザーパス・メールを検出し、環境変数の値を伏せる', () => {
  const cases = [
    [FAKE_SK, 'anthropic/openai'], [['ghp_', 'abcdefghijklmnopqrstuvwxyz0123456789'].join(''), 'GitHub'],
    [['AKIA', 'ABCDEFGHIJKLMNOP'].join(''), 'AWS'], [['-----BEGIN RSA ', 'PRIVATE KEY-----'].join(''), '秘密鍵'],
    ['C:\\Users\\alice\\Desktop\\x', 'ユーザーパス'], ['c:/users/bob/x', 'ユーザーパス'],
    ['連絡先 someone@corp-example.jp まで', 'メール'], [['API_KEY = "', 'abcdEFGH1234567890zz', '"'].join(''), 'キー代入'],
  ];
  for (const [text, label] of cases) assert.ok(findLeaks(text).length > 0, `${label}: ${text}`);
  for (const ok of ['Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>', 'a@example.com', 'https://claude.com/claude-code', '玉ねぎと卵のチャーハン', '12345+user@users.noreply.github.com']) {
    assert.deepEqual(findLeaks(ok), [], ok);
  }
  const env = { MY_SECRET_TOKEN: 'supersecretvalue-123', PATH: 'x' };
  assert.equal(redact('auth=supersecretvalue-123 end', env), 'auth=[REDACTED] end');
  assert.equal(redact(FAKE_SK, env), '[REDACTED]');
});

test('findLeaks / redact: Google の鍵と OAuth トークンを伏せ、短い文字列は通す', () => {
  const shapes = [
    [['AI', 'za'].join(''), 35, 'Google API キー'],
    [['AQ', '.'].join(''), 30, 'Google API キー（新形式）'],
    [['ya29', '.'].join(''), 20, 'Google OAuth アクセストークン'],
    [['GOC', 'SPX-'].join(''), 20, 'Google OAuth クライアントシークレット'],
  ];
  for (const [prefix, length, label] of shapes) {
    const body = 'A0_-'.repeat(10);
    const secret = [prefix, body.slice(0, length)].join('');
    const short = ['料理メモ ', prefix, body.slice(0, length - 1)].join('');
    assert.deepEqual(findLeaks(secret).map((hit) => hit.name), [label]);
    assert.equal(redact(`foo ${secret} bar`, {}), 'foo [REDACTED] bar');
    assert.deepEqual(findLeaks(short), []);
    assert.equal(redact(short, {}), short);
  }
  assert.deepEqual(findLeaks(['fooAQ', '.', 'a'.repeat(35)].join('')), []);
  const oauth = ['ya29', '.', 'c.', 'b'.repeat(25)].join('');
  assert.equal(redact(oauth, {}), '[REDACTED]');
});

test('fillTemplate: 足りないキーは例外（指示書の誤りを早く見つける）', () => {
  assert.equal(fillTemplate('a {{x}} b {{y}}', { x: 1, y: 'z' }), 'a 1 b z');
  assert.throws(() => fillTemplate('{{x}}', {}), HarnessError);
});

// ------------------------------------------------------------------ 状態機械

test('machine: 表にない遷移は例外、終了状態からは出られない', () => {
  const t = newTask({ id: 'H-1', title: 't', slug: 's' });
  assert.throws(() => transition(t, 'APPROVED'), (e) => e.kind === 'bad-transition');
  assert.throws(() => transition(t, 'MERGED'), HarnessError);
  transition(t, 'SPECCING'); transition(t, 'SPEC_READY'); transition(t, 'IMPLEMENTING'); transition(t, 'IMPLEMENTED');
  assert.throws(() => transition(t, 'REVIEWING'), HarnessError, 'IMPLEMENTED から直接 REVIEWING にはできない（ゲートを必ず通る）');
  for (const term of ['MERGED', 'CLOSED']) assert.deepEqual(TRANSITIONS[term], []);
  for (const [stage, to] of Object.entries(RECOVERY)) assert.ok(TRANSITIONS[stage].includes(to), `${stage} → ${to}（復旧先）が遷移表にある`);
  // どの段階からも、APPROVED へ行くには REVIEWING を経由する
  const reach = (from, goal, seen = new Set()) => { if (from === goal) return true; if (seen.has(from)) return false; seen.add(from); return TRANSITIONS[from].some((n) => n !== 'BLOCKED' && reach(n, goal, seen)); };
  assert.ok(reach('BACKLOG', 'PR_OPEN'));
  const withoutReview = (from, seen = new Set()) => { if (from === 'APPROVED') return true; if (seen.has(from) || from === 'REVIEWING') return false; seen.add(from); return TRANSITIONS[from].some((n) => withoutReview(n, seen)); };
  assert.ok(!withoutReview('BACKLOG'), 'REVIEWING を経由せずに APPROVED へ行く道が無い');
});

test('machine: block / unblock / recover / abandon', () => {
  const t = newTask({ id: 'H-1', title: 't', slug: 's' });
  transition(t, 'SPECCING');
  block(t, 'access', '権限なし', 'BACKLOG');
  assert.equal(t.stage, 'BLOCKED'); assert.equal(t.blocked.kind, 'access');
  assert.throws(() => block(t, 'nonsense', 'x'), HarnessError);
  unblock(t, undefined, 'ok');
  assert.equal(t.stage, 'BACKLOG'); assert.equal(t.blocked, null);
  transition(t, 'SPECCING');
  assert.equal(recover(t, 'crash'), 'BACKLOG');
  assert.equal(recover(t, 'again'), null, '実行中でない段階は何もしない');
  abandon(t, '不要');
  assert.equal(t.stage, 'CLOSED');
  assert.throws(() => block(t, 'unknown', 'x'), HarnessError, '終了したタスクは BLOCKED にできない');
});

// ------------------------------------------------------------------ ロック

test('lock: 生きている持ち主なら取れない／死んでいれば取れる／PID が再利用されていれば取れる／判定不能は安全側（取れない）', () => {
  const d = tmp();
  try {
    const f = path.join(d, 'tick.lock');
    const first = acquireLock(f, { tickId: 'A', startTime: () => '2026-12-31T00:00:00.000Z' });
    assert.ok(fs.existsSync(f));
    // 1) 持ち主（自分）が生きていて、作成時刻も一致 → 取れない
    assert.throws(() => acquireLock(f, { tickId: 'B', startTime: () => '2026-12-31T00:00:00.500Z' }), (e) => e.kind === 'locked');
    // 4) 作成時刻が取得できない → 生きているとみなす
    assert.throws(() => acquireLock(f, { tickId: 'B', startTime: () => null }), (e) => e.kind === 'locked');
    // 3) PID は生きているが、OS の作成時刻が違う（PID の再利用）→ 古いロック
    const second = acquireLock(f, { tickId: 'C', startTime: () => '2026-12-31T05:00:00.000Z' });
    assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).tickId, 'C');
    first.release(); // A は C のロックを消してはいけない
    assert.ok(fs.existsSync(f), '他人のロックは解放しない');
    // 2) 持ち主が死んでいる
    const dead = acquireLock(f, { tickId: 'D', alive: () => false });
    assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).tickId, 'D');
    second.release(); dead.release();
    assert.ok(!fs.existsSync(f));
    // 壊れた（空の）ロック: できたばかりなら競合とみなし、古ければ捨てる
    fs.writeFileSync(f, '');
    assert.throws(() => acquireLock(f, { tickId: 'E' }), (e) => e.kind === 'locked');
    const old = new Date(Date.now() - 60000); fs.utimesSync(f, old, old);
    acquireLock(f, { tickId: 'F' }).release();
    assert.ok(holderAlive({ pid: process.pid, startedAt: null }, { startTime: () => null }), '作成時刻が不明でも PID が生きていれば生存');
    assert.ok(!holderAlive(null));
  } finally { rmrf(d); }
});

test('lock: 同時に 12 個が取り合っても、勝つのは 1 つだけ', async () => {
  const d = tmp();
  try {
    const f = path.join(d, 'tick.lock');
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => new Promise((resolve) => setImmediate(() => {
      try { resolve({ ok: true, lock: acquireLock(f, { tickId: `T${i}`, startTime: () => 'same' }) }); } catch (e) { resolve({ ok: false, kind: e.kind }); }
    }))));
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.ok(results.filter((r) => !r.ok).every((r) => r.kind === 'locked'));
  } finally { rmrf(d); }
});

// ------------------------------------------------------------------ git の安全

test('assertSafePush: harness/* を同名で送る 1 通りだけ許す', () => {
  const cfg = defaultConfig();
  const ok = assertSafePush(cfg, ['origin', 'harness/H-1-x:refs/heads/harness/H-1-x']);
  assert.deepEqual(ok, { remote: 'origin', src: 'harness/H-1-x', dst: 'harness/H-1-x' });
  const ng = [
    [['origin', 'main'], '保護ブランチ'], [['origin', 'HEAD:refs/heads/main'], 'HEAD から main'], [['origin', 'harness/H-1-x:main'], '別名で main へ'],
    [['origin', 'harness/H-1-x:develop'], 'develop'], [['origin', 'release/1.0'], 'release/*'], [['origin', 'master'], 'master'], [['origin', 'gh-pages'], 'gh-pages'],
    [['origin', '+harness/H-1-x'], '+強制'], [['origin', '--force', 'harness/H-1-x'], '--force'], [['origin', '-f', 'harness/H-1-x'], '-f'],
    [['origin', '--force-with-lease', 'harness/H-1-x'], 'force-with-lease'], [['origin', '--delete', 'harness/H-1-x'], '--delete'], [['origin', '--mirror'], '--mirror'],
    [['origin', '--all'], '--all'], [['origin', '--tags'], '--tags'], [['origin', ':harness/H-1-x'], '空の送り元（削除）'], [['origin', 'feature/x'], '接頭辞が違う'],
    [['origin', 'harness/a', 'harness/b'], '複数'], [['upstream', 'harness/H-1-x'], '別の remote'], [['origin'], 'ブランチ指定なし'], [[], '引数なし'],
    [['origin', 'harness/../main'], '..'], [['origin', 'harness/x y'], '空白'], [['origin', 'harness/a:b:c'], 'refspec が 3 つ'], [['origin', 'HEAD:refs/heads/harness/x', '--no-verify'], '--no-verify'],
    [['origin', 'harness/x.lock'], '.lock'], [['origin', '--receive-pack=evil', 'harness/x'], 'receive-pack'],
  ];
  for (const [argv, label] of ng) assert.throws(() => assertSafePush(cfg, argv), HarnessError, `${label}: ${argv.join(' ')}`);
  assert.throws(() => loadConfig({ branchPrefix: 'main/' }), HarnessError, 'branchPrefix に保護ブランチ名は使えない');
  assert.throws(() => loadConfig({ branchPrefix: 'harness' }), HarnessError);
});

test('classifyPushError / repoSlugFromUrl / safeSlug', () => {
  assert.equal(classifyPushError('remote: Permission to BuildCore1128/team-dev-workspace.git denied to fixture-user.\nfatal: unable to access ...: The requested URL returned error: 403'), 'access');
  assert.equal(classifyPushError("fatal: could not read Username for 'https://github.com': terminal prompts disabled"), 'access');
  assert.equal(classifyPushError('! [remote rejected] x -> x (protected branch hook declined) GH006'), 'access');
  assert.equal(classifyPushError('fatal: unable to connect'), 'git');
  assert.equal(repoSlugFromUrl('https://github.com/BuildCore1128/team-dev-workspace.git'), 'BuildCore1128/team-dev-workspace');
  assert.equal(repoSlugFromUrl('git@github.com:BuildCore1128/team-dev-workspace.git'), 'BuildCore1128/team-dev-workspace');
  assert.equal(repoSlugFromUrl('https://github.com/BuildCore1128/team-dev-workspace/'), 'BuildCore1128/team-dev-workspace');
  assert.equal(repoSlugFromUrl('/some/local/path.git'), null);
  assert.equal(safeSlug('  Hello World!! 日本語 '), 'hello-world');
  assert.equal(safeSlug('日本語'), 'task');
  assert.ok(safeSlug('a'.repeat(80)).length <= 32);
});

// ------------------------------------------------------------------ 環境・分類

test('agentEnv / cleanEnv: 相手に不要な鍵と、呼び出し元セッションの状態を渡さない', () => {
  const base = { ANTHROPIC_API_KEY: 'a', ANTHROPIC_BASE_URL: 'u', OPENAI_API_KEY: 'o', OPENAI_BASE_URL: 'o2', GITHUB_TOKEN: 'g', GH_TOKEN: 'g2', HARNESS_GITHUB_TOKEN: 'h',
    CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's', CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1', CLAUDE_EFFORT: 'max', AWS_SECRET_ACCESS_KEY: 'x', PATH: 'p', FAKE_SCENARIO: 'f' };
  const c = agentEnv('claude', base);
  assert.deepEqual(Object.keys(c).sort(), ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS', 'FAKE_SCENARIO', 'PATH']);
  const x = agentEnv('codex', base);
  assert.deepEqual(Object.keys(x).sort(), ['FAKE_SCENARIO', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'PATH'].sort());
  const gate = cleanEnv({ ...base, NODE_TEST_CONTEXT: 'child-v8' });
  assert.ok(!('NODE_TEST_CONTEXT' in gate), '入れ子の node --test が 0 件で成功してしまうのを防ぐ');
  assert.ok(!('ANTHROPIC_API_KEY' in gate) && !('OPENAI_API_KEY' in gate) && !('GITHUB_TOKEN' in gate) && gate.PATH === 'p' && gate.CI === '1', 'ゲートで実行するコードに鍵を見せない');
});

test('agentEnv: 許可された鍵だけを渡し、Google 系の設定も除く', () => {
  const claude = { ANTHROPIC_API_KEY: 'key', ANTHROPIC_AUTH_TOKEN: 'auth', CLAUDE_CODE_OAUTH_TOKEN: 'oauth' };
  const codex = { OPENAI_API_KEY: 'key', CODEX_API_KEY: 'codex' };
  const base = {
    ...claude, ...codex, PATH: 'fixture',
    ANTHROPIC_OTHER_TOKEN: 'x', OPENAI_OTHER_SECRET: 'x', CLAUDE_CODE_SESSION_ID: 'x',
    GEMINI_API_KEY: 'x', GOOGLE_API_KEY: 'x', gemini_project: 'x', GOOGLE_CLOUD_PROJECT: 'x', VERTEX_LOCATION: 'x',
    NPM_TOKEN: 'x', HF_TOKEN: 'x', MY_SECRET: 'x', my_password: 'x', MY_CREDENTIALS: 'x',
    AWS_REGION: 'x', AZURE_REGION: 'x', GIT_ASKPASS: 'x', SSH_AUTH_SOCK: 'x',
  };
  assert.deepEqual(agentEnv('claude', base), { ...claude, PATH: base.PATH });
  assert.deepEqual(agentEnv('codex', base), { ...codex, PATH: base.PATH });
});

test('Claude の検出: Windows の exe を優先し、npm 配下と POSIX に対応する', () => {
  const shim = 'C:\\tools\\claude';
  const cmd = 'C:\\tools\\claude.cmd';
  const exe = 'C:\\bin\\Claude.EXE';
  const npmExe = 'C:\\tools\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe';
  const candidates = [shim, cmd, exe];
  const files = new Set([...candidates, npmExe]);
  const exists = (file) => files.has(file);
  assert.equal(selectClaude(candidates, exists, 'win32'), exe);
  files.delete(exe);
  assert.equal(selectClaude(candidates, exists, 'win32'), npmExe);
  files.delete(npmExe);
  assert.equal(selectClaude(candidates, exists, 'win32'), null);
  assert.equal(selectClaude(['/usr/local/bin/claude'], () => true, 'linux'), '/usr/local/bin/claude');
});

test('Codex の検出: Windows の npm と exe、POSIX のシムに対応する', () => {
  const shim = 'C:\\tools\\codex.cmd';
  const exe = 'C:\\bin\\codex.exe';
  const js = 'C:\\tools\\node_modules\\@openai\\codex\\bin\\codex.js';
  const posixShim = '/usr/local/bin/codex';
  const files = new Set([shim, exe, js, posixShim]);
  const exists = (file) => files.has(file);
  const candidates = [shim, exe];
  assert.deepEqual(selectCodex(candidates, exists, 'win32'), { cmd: process.execPath, args: [js] });
  files.delete(js);
  assert.deepEqual(selectCodex(candidates, exists, 'win32'), { cmd: exe, args: [] });
  assert.deepEqual(selectCodex([posixShim], exists, 'darwin'), { cmd: posixShim, args: [] });
  assert.equal(selectCodex([shim], exists, 'win32'), null);
});

test('resolveCodex: CODEX_JS で指定されたスクリプトを優先する', () => {
  const d = tmp();
  const previous = process.env.CODEX_JS;
  try {
    const script = path.join(d, 'codex.js');
    fs.writeFileSync(script, '');
    process.env.CODEX_JS = script;
    assert.deepEqual(resolveCodex({}), { cmd: process.execPath, args: [script] });
  } finally {
    if (previous === undefined) delete process.env.CODEX_JS; else process.env.CODEX_JS = previous;
    rmrf(d);
  }
});

test('classifyClaudeError と Codex のトークン計算', () => {
  assert.equal(classifyClaudeError("API Error: 403 The requested model 'claude-opus-5-6' is not available for this API key, or the model name is invalid."), 'model-unavailable');
  assert.equal(classifyClaudeError('API Error: 529 overloaded'), 'timeout');
  assert.equal(classifyClaudeError('API Error: 401 invalid api key'), 'access');
  assert.equal(classifyClaudeError('something odd'), 'agent-output');
  assert.equal(effectiveTokens({ input_tokens: 1797415, cached_input_tokens: 1713778, output_tokens: 16473 }), 100110);
  assert.equal(effectiveTokens(null), 0);
});

// ------------------------------------------------------------------ 範囲

test('proposalScopeProblems: tests/・docs/・パス脱出・絶対パスは AI の範囲外', () => {
  const cfg = defaultConfig();
  assert.deepEqual(proposalScopeProblems(cfg, ['src/search.js', 'index.html', 'styles.css', 'tests/unit/a.test.js', '.github/workflows/ci.yml']), []);
  for (const bad of ['tests/foo.test.js', 'docs/SPEC.md', 'AGENTS.md', 'package.json', '../x', 'C:\\x\\y', '/etc/passwd', 'src/../tests/a.js', 'README.md']) {
    assert.ok(proposalScopeProblems(cfg, [bad]).length > 0, bad);
  }
});

test('validateProposal: 範囲外・新規 src・重複・予約済みファイル・L サイズを機械的に却下する', () => {
  const cfg = loadConfig({ reservedGlobs: ['src/reserved.js'] });
  const baseFiles = new Set(['src/a.js', 'src/reserved.js', 'index.html']);
  const good = { title: '良い企画です', slug: 'good-one', kind: 'feature', size: 'S', priority: 50, persona: 'ペルソナです', userStory: 'ストーリーです', problem: '課題です', valueHypothesis: '価値です', whyNow: '今すぐ着手できます', touches: ['src/a.js'], ui: false, risks: '', titleKo: '좋은 기획입니다', whyKo: '이유입니다', effectKo: '효과입니다' };
  const run = (p, extra = {}) => validateProposal(cfg, { ...good, ...p }, { baseFiles, tasks: [], occupied: [], ...extra });
  assert.deepEqual(run({}), []);
  assert.ok(run({ size: 'L' }).join().includes('size'));
  assert.ok(run({ touches: ['src/new.js'] }).join().includes('新しい src'));
  assert.ok(run({ touches: ['tests/x.test.js'] }).join().includes('範囲の外'));
  assert.ok(run({ touches: ['src/reserved.js'] }).join().includes('別の担当'));
  assert.ok(run({ slug: 'Bad Slug' }).join().includes('slug'));
  assert.ok(run({ priority: 0 }).join().includes('priority'));
  assert.ok(run({ kind: 'weird' }).join().includes('kind'));
  assert.ok(run({}, { tasks: [{ id: 'H-1', title: ' 良い 企画です ', slug: 'other' }] }).join().includes('重複'));
  assert.ok(run({}, { occupied: ['src/**'] }).join().includes('同じファイル'));
  assert.ok(run({ touches: [] }).join().includes('touches'));
  // 実機で見つかった無駄: 「テストだけを足す」企画は、指示書の段階で必ず却下される（実装前に失敗するテストが書けない）。企画の段階で止める
  assert.ok(run({ touches: ['tests/unit/x.test.js'] }).join().includes('実装ファイル'), 'tests/unit だけを触る企画は却下');
  assert.deepEqual(run({ touches: ['src/a.js', 'tests/unit/x.test.js'] }), [], '実装ファイルと一緒なら、テストを触ってよい');
  assert.deepEqual(run({ touches: ['index.html'] }), [], 'index.html は実装ファイル');
});

// ------------------------------------------------------------------ 検収の強制

test('enforceVerdict: ゲート未合格の APPROVED／未達の観点がある APPROVED は差し戻しに直す', () => {
  const checklist = (failKeys = []) => Object.fromEntries(['requirements', 'intent', 'usability', 'regression', 'readability', 'complexity', 'errorHandling', 'tests', 'browser', 'security', 'scope'].map((k) => [k, { ok: !failKeys.includes(k), note: '' }]));
  const approved = (over = {}) => ({ verdict: 'APPROVED', fault: 'none', summary: 's', checklist: checklist(), findings: [], ...over });
  assert.equal(enforceVerdict({ gate: { passed: true } }, approved()).verdict, 'APPROVED');
  assert.equal(enforceVerdict({ gate: { passed: false } }, approved()).verdict, 'REVISION_REQUIRED', 'ゲート不合格なら APPROVED にならない');
  assert.equal(enforceVerdict({ gate: null }, approved()).verdict, 'REVISION_REQUIRED');
  assert.equal(enforceVerdict({ gate: { passed: true } }, approved({ checklist: checklist(['usability']) })).verdict, 'REVISION_REQUIRED');
  assert.equal(enforceVerdict({ gate: { passed: true } }, approved({ findings: [{ severity: 'major', file: 'a', issue: 'i', fix: 'f' }] })).verdict, 'REVISION_REQUIRED');
  assert.equal(enforceVerdict({ gate: { passed: true } }, approved({ findings: [{ severity: 'nit', file: 'a', issue: 'i', fix: 'f' }] })).verdict, 'APPROVED', 'nit だけでは差し戻さない');
  assert.equal(enforceVerdict({ gate: { passed: false } }, { ...approved(), verdict: 'BLOCKED', fault: 'implementation' }).verdict, 'BLOCKED', 'BLOCKED は APPROVED に変わらない');
});

test('composePrBody: 10 の見出しがそろい、テスト結果は AI の文ではなくゲートの実測値になる。承認を装わない', () => {
  const task = {
    id: 'H-0001', branch: 'harness/H-0001-x', revisions: [{ n: 1, source: 'gate', failure: 'unit 失敗', rootCause: '丸め違い' }],
    gate: { passed: true, checks: [{ name: 'scope', ok: true }, { name: 'content', ok: true }, { name: 'git-state', ok: true }, { name: 'size', ok: true }], changed: ['src/a.js'], unit: { pass: 140, total: 140 }, e2e: { ok: true, scenarios: 44 } },
    review: { final: { verdict: 'APPROVED', summary: '問題なし', findings: [{ severity: 'minor', file: 'src/a.js', issue: '名前が長い' }], prNotes: '' } },
    spec: { decisions: [{ problem: 'p', options: ['a', 'b'], chosen: 'a', why: 'w', rejected: 'b は遅い', downsides: 'd', verification: 'v' }] },
  };
  const ai = { overview: 'O', background: 'B', userValue: 'U', implementation: '- I', decisions: 'D', before: 'BF', after: 'AF', risks: 'R', ceoQuestions: 'Q' };
  const body = composePrBody(task, ai);
  for (const h of ['概要', '背景・課題', 'ユーザーへの価値', '実装内容', '技術的な意思決定', 'Before / After', 'テスト結果', 'PMレビュー結果', 'リスク・影響範囲', 'CEOへの確認事項']) assert.ok(body.includes(`## ${h}`), h);
  assert.ok(body.includes('140/140 件成功') && body.includes('44 シナリオ成功'));
  assert.ok(body.includes('正式な承認ではありません'));
  assert.ok(body.includes('採用しなかった方式と理由') && body.includes('b は遅い'));
  assert.ok(body.includes('差し戻し: 1 回') && body.includes('丸め違い'));
  assert.ok(body.trim().endsWith('🤖 Generated with [Claude Code](https://claude.com/claude-code)'));
  assert.deepEqual(findLeaks(body), []);
});

// ------------------------------------------------------------------ 台帳・予算

test('store: 台帳の集計と予算判定（日付ごと）、緊急停止ファイル', () => {
  const d = tmp();
  try {
    const cfg = loadConfig({ stateDir: d, limits: { claudeUsdPerDay: 1, codexCallsPerDay: 2, codexEffectiveTokensPerDay: 1000 } });
    const s = new Store(cfg);
    assert.equal(s.budgetBlock('claude'), null);
    s.ledgerAppend({ tool: 'claude', ok: true, costUsd: 0.6 });
    assert.equal(s.budgetBlock('claude'), null);
    s.ledgerAppend({ tool: 'claude', ok: true, costUsd: 0.5 });
    assert.match(s.budgetBlock('claude'), /Claude の 1 日の上限/);
    assert.equal(s.budgetBlock('codex'), null);
    s.ledgerAppend({ tool: 'codex', ok: true, effectiveTokens: 600 });
    s.ledgerAppend({ tool: 'codex', ok: false, effectiveTokens: 0 });
    assert.match(s.budgetBlock('codex'), /呼び出し上限/);
    s.ledgerAppend({ tool: 'claude', ok: true, costUsd: 99, day: '2020-01-01' });
    assert.equal(s.usageToday().claudeUsd, 1.1, '別の日の記録は数えない');
    assert.equal(s.usageToday().failedCalls, 1);
    assert.equal(s.stopRequested(), false);
    s.requestStop('test'); assert.equal(s.stopRequested(), true); s.clearStop(); assert.equal(s.stopRequested(), false);
    s.event('x', { token: FAKE_SK });
    assert.ok(!fs.readFileSync(s.eventsFile, 'utf8').includes(FAKE_SK.slice(0, 9)), 'イベントログに秘密が残らない');
  } finally { rmrf(d); }
});

// ------------------------------------------------------------------ プロセス

const TREE_SCRIPT = `
const { spawn } = require('node:child_process');
const gc = spawn(process.execPath, ['-e', "setInterval(()=>{},1000)"], { stdio: 'ignore' });
require('node:fs').writeFileSync(process.argv[1], String(gc.pid));
setInterval(() => {}, 1000);
`;

test('killTree: Windows で子と孫の両方を止める。自分自身と親は止めない', { skip: process.platform !== 'win32' }, async () => {
  const d = tmp();
  try {
    const pidFile = path.join(d, 'gc.pid');
    const child = spawn(process.execPath, ['-e', TREE_SCRIPT, pidFile], { stdio: 'ignore', windowsHide: true });
    await waitFor(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8'), { what: '孫の PID' });
    const gcPid = Number(fs.readFileSync(pidFile, 'utf8'));
    assert.ok(isAlive(child.pid) && isAlive(gcPid));
    assert.equal(killTree(process.pid).ok, false); assert.equal(killTree(process.ppid).ok, false); assert.equal(killTree(0).ok, false); assert.equal(killTree(-5).ok, false);
    assert.equal(killTree(child.pid).ok, true);
    await waitFor(() => !isAlive(child.pid) && !isAlive(gcPid), { what: '子と孫の終了' });
  } finally { rmrf(d); }
});

function runningTreeMember(pid) {
  if (!isAlive(pid)) return false;
  if (process.platform === 'win32') return true;
  // POSIX では、孫が終了しても親を引き継いだプロセスが回収するまで PID が残る。
  const r = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });
  return !/^\s*Z/.test(r.stdout ?? '') && isAlive(pid);
}

test('killTree: POSIX で runChild のプロセスグループごと子と孫を止める', { skip: process.platform === 'win32' }, async () => {
  const d = tmp();
  const pidFile = path.join(d, 'gc.pid');
  let childPid;
  const child = runChild({
    cmd: process.execPath, args: ['-e', TREE_SCRIPT, pidFile], cwd: d,
    stdoutFile: path.join(d, 'out'), stderrFile: path.join(d, 'err'), timeoutMs: 10000,
    onSpawn: (pid) => { childPid = pid; },
  });
  let gcPid;
  try {
    gcPid = Number(await waitFor(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8'), { timeout: 5000, what: '孫の PID' }));
    assert.ok(runningTreeMember(childPid) && runningTreeMember(gcPid));
    assert.equal(killTree(childPid).ok, true);
    const result = await child;
    assert.equal(result.signal, 'SIGKILL');
    assert.equal(result.timedOut, false);
    await waitFor(() => !runningTreeMember(childPid) && !runningTreeMember(gcPid), { timeout: 5000, what: '子と孫の終了' });
  } finally {
    if (runningTreeMember(childPid)) killTree(childPid);
    if (runningTreeMember(gcPid)) process.kill(gcPid, 'SIGKILL');
    await child;
    rmrf(d);
  }
});

test('runChild: POSIX でだけ子を独立したプロセスグループにする', () => {
  const cwd = HARNESS_DIR;
  const env = {};
  const stdio = ['pipe', 3, 4];
  for (const [platform, detached] of [['linux', true], ['darwin', true], ['win32', false]]) {
    assert.deepEqual(spawnOptions(platform, cwd, env, stdio), { cwd, env, detached, windowsHide: true, stdio }, platform);
  }
});

test('runChild: タイムアウトで孫までツリーごと止め、結果は例外ではなく timedOut で返る', async () => {
  const d = tmp();
  try {
    const pidFile = path.join(d, 'gc.pid');
    const r = await runChild({ cmd: process.execPath, args: ['-e', TREE_SCRIPT, pidFile], cwd: d, timeoutMs: 1500, stdoutFile: path.join(d, 'o'), stderrFile: path.join(d, 'e'), pollMs: 100, killGraceMs: 5000 });
    assert.equal(r.timedOut, true);
    const gcPid = Number(fs.readFileSync(pidFile, 'utf8'));
    await waitFor(() => !runningTreeMember(gcPid), { what: '孫の終了' });
  } finally { rmrf(d); }
});

test('runChild: shouldStop（緊急停止）で止まる。標準入力・標準出力・終了コードが正しく扱われる', async () => {
  const d = tmp();
  try {
    const echo = await runChild({ cmd: process.execPath, args: ['-e', "process.stdin.setEncoding('utf8');let s='';process.stdin.on('data',x=>s+=x).on('end',()=>{process.stdout.write('got:'+s);process.exit(3)})"], cwd: d, input: 'こんにちは', timeoutMs: 20000, stdoutFile: path.join(d, 'o1'), stderrFile: path.join(d, 'e1') });
    assert.equal(echo.code, 3); assert.equal(fs.readFileSync(echo.stdoutFile, 'utf8'), 'got:こんにちは');
    let stop = false; setTimeout(() => { stop = true; }, 600);
    const r = await runChild({ cmd: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'], cwd: d, timeoutMs: 60000, stdoutFile: path.join(d, 'o2'), stderrFile: path.join(d, 'e2'), shouldStop: () => stop, pollMs: 100 });
    assert.equal(r.stopped, true); assert.equal(r.timedOut, false);
    const bad = await runChild({ cmd: path.join(d, 'no-such-binary.exe'), args: [], cwd: d, timeoutMs: 5000, stdoutFile: path.join(d, 'o3'), stderrFile: path.join(d, 'e3') });
    assert.ok(bad.spawnError, '起動できないときは spawnError で返る（例外にしない）');
    assert.ok(!isPidAlive(0) && !isPidAlive(-1) && isPidAlive(process.pid));
  } finally { rmrf(d); }
});

test('config: 不正な設定は起動時に拒否される', () => {
  assert.throws(() => loadConfig({ limits: { maxRevisions: -1 } }), HarnessError);
  assert.throws(() => loadConfig({ limits: { maxProposalSize: 'XL' } }), HarnessError);
  assert.throws(() => loadConfig({ allowedRoots: ['../x'] }), HarnessError);
  assert.throws(() => loadConfig({ allowedRoots: ['C:\\x'] }), HarnessError);
  assert.throws(() => loadConfig({ allowedRepos: [] }), HarnessError);
  assert.throws(() => loadConfig({ timeoutsMin: { plan: 0 } }), HarnessError);
  assert.equal(loadConfig({ limits: { maxRevisions: 5 } }).limits.maxRevisions, 5);
  assert.equal(loadConfig({ limits: { maxRevisions: 5 } }).limits.maxOpenPrs, defaultConfig().limits.maxOpenPrs, '上書きしない項目は既定値のまま');
  void sleep;
});

test('config: リポジトリ内の既定値を使い、環境変数より設定ファイルと引数を優先する', () => {
  const d = tmp();
  const disk = path.join(d, 'disk');
  const env = {
    HARNESS_STATE_DIR: d, HARNESS_REPO: path.join(d, 'env-repo'), HARNESS_WORKTREE_ROOT: path.join(d, 'env-wt'),
    HARNESS_ALLOWED_REPOS: 'fixture/repo, fork/other',
  };
  try {
    const defaults = defaultConfig(process.platform === 'win32' ? { LOCALAPPDATA: d } : { XDG_DATA_HOME: d });
    assert.equal(defaults.repo, path.resolve(HARNESS_DIR, '..', '..'));
    assert.equal(defaults.baseBranch, 'origin/main');
    assert.equal(defaults.worktreeRoot, path.join(d, 'recipe-harness', 'wt'));
    const cfg = loadConfig({}, env);
    assert.equal(cfg.repo, env.HARNESS_REPO);
    assert.equal(cfg.worktreeRoot, env.HARNESS_WORKTREE_ROOT);
    assert.deepEqual(cfg.allowedRepos, ['fixture/repo', 'fork/other']);
    assert.throws(() => loadConfig({}, { ...env, HARNESS_REPO: './relative' }), /repo は絶対パス/);
    if (process.platform === 'win32') {
      assert.throws(() => loadConfig({}, { ...env, HARNESS_REPO: '\\repo' }), /repo は絶対パス/);
    }
    for (const invalid of [',', 'no-slash', 'owner/name,', 'owner/..', 'https://github.com/owner/repo']) {
      assert.throws(() => loadConfig({}, { ...env, HARNESS_ALLOWED_REPOS: invalid }), /allowedRepos/);
    }

    fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ repo: disk, worktreeRoot: disk, allowedRepos: ['disk/repo'] }));
    const fromFile = loadConfig({}, { ...env, HARNESS_ALLOWED_REPOS: '' });
    assert.equal(fromFile.repo, disk);
    assert.equal(fromFile.worktreeRoot, disk);
    assert.deepEqual(fromFile.allowedRepos, ['disk/repo']);
    const overrides = { repo: d, worktreeRoot: d, allowedRepos: ['override/repo'] };
    const explicit = loadConfig(overrides, env);
    assert.equal(explicit.repo, d);
    assert.equal(explicit.worktreeRoot, d);
    assert.deepEqual(explicit.allowedRepos, overrides.allowedRepos);

    fs.mkdirSync(disk);
    fs.writeFileSync(path.join(disk, 'config.json'), JSON.stringify({ allowedRepos: ['other/config'] }));
    assert.deepEqual(loadConfig({ stateDir: disk }, env).allowedRepos, ['other/config']);
  } finally { rmrf(d); }
});

test('config: 空の環境変数は既定値を上書きしない', async (t) => {
  const defaults = defaultConfig({});
  const configFile = path.join(defaults.stateDir, 'config.json');
  const readFileSync = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file, ...args) => file === configFile ? '{}' : readFileSync(file, ...args));

  const names = ['HARNESS_REPO', 'HARNESS_STATE_DIR', 'HARNESS_WORKTREE_ROOT', 'HARNESS_ALLOWED_REPOS'];
  for (const [label, value] of [['空文字列', ''], ['空白のみ', ' \t ']]) {
    await t.test(label, () => {
      const env = Object.fromEntries(names.map((name) => [name, value]));
      assert.deepEqual(loadConfig({}, env), defaults);
    });
  }
  await t.test('pm-tools/.env.example', () => {
    const env = parseEnv(fs.readFileSync(new URL('../../.env.example', import.meta.url), 'utf8'));
    assert.deepEqual(loadConfig({}, env), defaults);
  });
});

test('環境変数ファイル: 実環境を保ち、指定ファイル、鍵置き場、pm-tools の順に読む', () => {
  const d = tmp();
  const homeVar = process.platform === 'win32' ? 'LOCALAPPDATA' : 'XDG_CONFIG_HOME';
  const keys = ['HARNESS_NO_ENV_FILE', 'HARNESS_ENV_FILE', homeVar, 'H1_KEEP', 'H1_EXPLICIT', 'H1_SECRETS', 'H1_REPO'];
  const originalEnv = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const nativeLoad = process.loadEnvFile;
  const explicit = path.join(d, 'explicit.env');
  const secrets = path.join(d, 'recipe-harness', 'secrets');
  try {
    fs.mkdirSync(secrets, { recursive: true });
    fs.writeFileSync(explicit, 'H1_KEEP=file\nH1_EXPLICIT=explicit\n');
    fs.writeFileSync(path.join(secrets, 'harness.env'), 'H1_EXPLICIT=secrets\nH1_SECRETS=secrets\n');
    fs.writeFileSync(path.join(d, '.env'), 'H1_SECRETS=repo\nH1_REPO=repo\n');
    process.env.HARNESS_ENV_FILE = explicit;
    process.env[homeVar] = d;
    for (const load of [nativeLoad, undefined]) {
      process.loadEnvFile = load;
      for (const key of keys.slice(3)) delete process.env[key];
      process.env.H1_KEEP = '';
      process.env.HARNESS_NO_ENV_FILE = '1';
      const read = () => loadEnvFiles({ inspect: true, pmToolsDir: d });
      assert.deepEqual(read().map((file) => file.status), ['disabled', 'disabled', 'disabled']);
      assert.equal(process.env.H1_EXPLICIT, undefined);
      delete process.env.HARNESS_NO_ENV_FILE;
      assert.deepEqual(read().map((file) => [file.status, file.names]), [
        ['found', ['H1_EXPLICIT', 'H1_KEEP']], ['found', ['H1_EXPLICIT', 'H1_SECRETS']], ['found', ['H1_REPO', 'H1_SECRETS']],
      ]);
      assert.deepEqual(keys.slice(3).map((key) => process.env[key]), ['', 'explicit', 'secrets', 'repo']);
    }
    process.env.HARNESS_ENV_FILE = path.join(d, 'missing.env');
    assert.equal(loadEnvFiles({ pmToolsDir: d })[0].status, 'missing');
  } finally {
    process.loadEnvFile = nativeLoad;
    for (const [name, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    rmrf(d);
  }
});

test('doctor: コマンドの出力を伏せ、指定時だけログイン状態の終了コードを表示する', (t) => {
  const d = tmp();
  const sha = 'a'.repeat(40);
  const fakeKey = ['gh', 'p_', 'a'.repeat(30)].join('');
  const calls = [];
  let failedIdent;
  const spawnMock = t.mock.method(childProcess, 'spawnSync', (cmd, args, options) => {
    calls.push({ cmd, args, options });
    if (args.includes('--version')) return { status: 0, stdout: `4.5.6 ${fakeKey} C:\\Users\\alice mail@example.org` };
    if (args.includes('status') && cmd !== 'git') return { status: 7, stderr: 'private output' };
    if (args.includes('--verify')) return { status: 0, stdout: sha + '\n' };
    if (cmd === 'git' && args.at(-2) === 'var') {
      return { status: args.at(-1) === failedIdent ? 128 : 0, stdout: 'Alice Example <alice@example.org> 1700000000 +0000\n' };
    }
    return { status: 0, stdout: '' };
  });
  syncBuiltinESMExports();
  try {
    const cfg = loadConfig({
      repo: d, stateDir: d, repoSlug: 'fixture/repo', allowedRepos: ['fixture/repo'],
      ghCmd: { cmd: 'fake-gh', args: [] }, claudeCmd: { cmd: 'fake-claude', args: [] }, codexCmd: { cmd: 'fake-codex', args: [] },
    }, {});
    const store = new Store(cfg);
    const lines = [];
    t.mock.method(console, 'log', (line) => lines.push(line));
    // バージョン番号以外に、画面に出す環境変数名でも伏せ字を確認する。
    const envFiles = [{ location: 'HARNESS_ENV_FILE', status: 'found', names: ['H1_VISIBLE_NAME', fakeKey] }];
    doctor(cfg, store, { envFiles });
    const logins = () => calls.filter(({ args }) => ['auth', 'login'].includes(args[0]));
    assert.equal(logins().length, 0);
    assert.ok(calls.some(({ args }) => args.includes('--verify') && args.at(-1) === 'origin/main'));
    const probe = calls.find(({ args }) => args.includes('--dry-run'));
    assert.deepEqual(probe.args.slice(-2), ['.', sha + ':refs/heads/harness/doctor-probe']);
    assert.equal(probe.options.env.GIT_ALLOW_PROTOCOL, 'file');
    doctor(cfg, store, { envFiles, checkLogin: true });
    assert.deepEqual(logins().map(({ cmd, args, options }) => [cmd, args, options.stdio]), [
      ['fake-claude', ['auth', 'status'], 'ignore'], ['fake-codex', ['login', 'status'], 'ignore'],
    ]);
    const output = lines.join('\n');
    assert.match(output, /claude — 4\.5\.6/);
    assert.match(output, /codex — 4\.5\.6/);
    assert.match(output, /claude auth status — 終了コード 7/);
    assert.match(output, /codex login status — 終了コード 7/);
    assert.match(output, /H1_VISIBLE_NAME/);
    assert.doesNotMatch(output, /alice|mail@example\.org|private output/);
    assert.ok(!output.includes(fakeKey), '鍵の形をした文字列は画面に出ない');
    assert.match(output, /^OK +git の作者（user\.name・user\.email） — 設定あり$/m);
    assert.doesNotMatch(output, /Alice Example|alice@example\.org/);

    for (failedIdent of ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT']) {
      lines.length = 0;
      assert.equal(doctor(cfg, store, { envFiles }), 1, failedIdent);
      const failure = lines.join('\n');
      assert.match(failure, /^NG +git の作者（user\.name・user\.email） — git config --global user\.name "<名前>" と git config --global user\.email "<メール>"/m);
      assert.doesNotMatch(failure, /Alice Example|alice@example\.org/);
    }
  } finally {
    spawnMock.mock.restore();
    syncBuiltinESMExports();
    rmrf(d);
  }
});

// ==== H9: doctor が基準ブランチの直し方を表示する（BACKLOG #18） ====

test('doctor: H9 基準ブランチがない場合だけ直し方を表示する', async (t) => {
  const d = tmp();
  let verifyStatus;
  const spawnMock = t.mock.method(childProcess, 'spawnSync', (cmd, args) => {
    if (args.includes('--version')) return { status: 0, stdout: '4.5.6' };
    if (cmd === 'git' && args.includes('rev-parse') && args.includes('--verify')) {
      return { status: verifyStatus, stdout: verifyStatus === 0 ? 'a'.repeat(40) + '\n' : '',
        stderr: 'Alice Example <alice@example.org> C:\\Users\\alice' };
    }
    return { status: 0, stdout: '' };
  });
  syncBuiltinESMExports();
  try {
    const cfg = loadConfig({
      repo: d, stateDir: d, repoSlug: 'fixture/repo', allowedRepos: ['fixture/repo'], remote: 'origin',
      ghCmd: { cmd: 'fake-gh', args: [] }, claudeCmd: { cmd: 'fake-claude', args: [] }, codexCmd: { cmd: 'fake-codex', args: [] },
    }, {});
    const store = new Store(cfg);
    const lines = [];
    t.mock.method(console, 'log', (line) => lines.push(line));
    const inspect = (baseBranch, status) => {
      verifyStatus = status;
      lines.length = 0;
      const code = doctor({ ...cfg, baseBranch }, store);
      const output = lines.join('\n');
      assert.doesNotMatch(output, /alice/i);
      assert.ok(!output.includes(d), 'リポジトリのパスは画面に出ない');
      return { code, line: lines.find((line) => /^(?:OK|NG) +基準ブランチ(?: — |$)/.test(line)) };
    };

    await t.test('既定の基準ブランチがなければ取得方法を表示する', () => {
      const { code, line } = inspect(cfg.baseBranch, 1);
      assert.equal(code, 1);
      assert.equal(line, 'NG   基準ブランチ — `origin/main` が見つかりません。`git fetch origin main:refs/remotes/origin/main` で取得するか、設定 baseBranch を実在するブランチにしてください');
    });
    await t.test('別の基準ブランチがなければ設定された名前を表示する', () => {
      const { code, line } = inspect('upstream/develop', 1);
      assert.equal(code, 1);
      assert.match(line, /^NG +基準ブランチ — `upstream\/develop` が見つかりません。/);
    });
    await t.test('基準ブランチがあれば OK だけを表示する', () => {
      const { line } = inspect(cfg.baseBranch, 0);
      assert.equal(line, 'OK   基準ブランチ');
    });
  } finally {
    spawnMock.mock.restore();
    syncBuiltinESMExports();
    rmrf(d);
  }
});

// ------------------------------------------------------------------ クラッシュ復旧の「止める／止めない」の判定

const SLEEPER = ['-e', 'setInterval(() => {}, 1000)'];

test('recoverCrashed: 記録された子プロセスが生きていて起動時刻が合うときだけ止める。PID が再利用された無関係なプロセスは止めない', async () => {
  const d = tmp();
  const orphans = [];
  try {
    const cfg = loadConfig({ stateDir: d });
    const store = new Store(cfg);
    const state = store.load();
    // 1) 残っていた本物の孤児（detached だけが親の終了後も残る）: 止める
    const orphan = spawn(process.execPath, SLEEPER, { stdio: 'ignore', detached: true, windowsHide: true }); orphan.unref(); orphans.push(orphan);
    state.activeChild = { pid: orphan.pid, label: 'codex:implement', startedAt: new Date().toISOString() };
    const notes1 = recoverCrashed(makeCtx(cfg, store, state));
    await waitFor(() => !isAlive(orphan.pid), { what: '孤児の停止' });
    assert.ok(notes1.some((n) => /を停止: ok/.test(n)), JSON.stringify(notes1));
    assert.equal(state.activeChild, null);
    // 2) 記録の時刻が 1 時間前（= その PID は、いまは別のプロセスのもの）: 止めない
    const stranger = spawn(process.execPath, SLEEPER, { stdio: 'ignore', detached: true, windowsHide: true }); stranger.unref(); orphans.push(stranger);
    state.activeChild = { pid: stranger.pid, label: 'codex:implement', startedAt: new Date(Date.now() - 3600e3).toISOString() };
    const notes2 = recoverCrashed(makeCtx(cfg, store, state));
    assert.ok(isAlive(stranger.pid), '無関係なプロセスを止めてはいけない');
    assert.ok(notes2.some((n) => /既にいません/.test(n)), JSON.stringify(notes2));
    // 3) 記録されたプロセスが存在しない: 何も止めず、記録だけ消す
    state.activeChild = { pid: 2147483000, label: 'x', startedAt: new Date().toISOString() };
    recoverCrashed(makeCtx(cfg, store, state));
    assert.equal(state.activeChild, null);
    // 4) 実行中のまま残った段階は、再実行できる段階に戻る。上限を超えたら BLOCKED
    const task = newTask({ id: 'H-0001', title: 't', slug: 's' }); state.tasks['H-0001'] = task;
    transition(task, 'SPECCING'); transition(task, 'SPEC_READY'); transition(task, 'IMPLEMENTING');
    recoverCrashed(makeCtx(cfg, store, state));
    assert.equal(task.stage, 'SPEC_READY'); assert.equal(task.recoveries, 1);
    for (let i = 0; i < cfg.limits.maxRecoveries; i += 1) { if (task.stage === 'SPEC_READY') transition(task, 'IMPLEMENTING'); recoverCrashed(makeCtx(cfg, store, state)); }
    assert.equal(task.stage, 'BLOCKED', '復旧を繰り返しても進まないタスクは止める（無限ループ防止）');
    assert.equal(task.blocked.kind, 'unknown');
  } finally { for (const o of orphans) { try { process.kill(o.pid, 'SIGKILL'); } catch { /* 既に終了 */ } } rmrf(d); }
});

// ==== H7: e2e を必須にする（BACKLOG #1） ====

const H7_ONE_PASS = "console.log('  ok   g / n\\ne2e: 1 scenarios, 1 passed, 0 failed');\n";

function h7E2e(t, gates = {}) {
  const dir = tmp();
  t.after(() => rmrf(dir));
  const cfg = loadConfig({ stateDir: dir, gates: { e2e: ['base.mjs'], e2eExtraGlob: 'extra-{{id}}.mjs', e2eMinScenarios: 0, ...gates } });
  return {
    write: (source, file = 'base.mjs') => fs.writeFileSync(path.join(dir, file), source),
    run: (ui = false) => runE2e(cfg, { id: 'H-0001' }, dir, path.join(dir, 'run'), () => false, { ui }),
  };
}

test('H7 runE2e: 無効設定は UI タスクだけ拒否する', async (t) => {
  const { run } = h7E2e(t, { e2e: null });
  assert.deepEqual(await run(true), {
    name: 'e2e', ok: false, unavailable: true, required: true, skipped: true,
    reason: 'UI を変更するタスクですが、e2e を実行しない設定です（検収できません）',
  });
  assert.deepEqual(await run(false), { name: 'e2e', ok: true, required: false, skipped: true, reason: null });
});

test('H7 runE2e: 基本ファイルの欠落は UI の有無によらず失敗する', async (t) => {
  const { run } = h7E2e(t);
  for (const ui of [false, true]) {
    const r = await run(ui);
    assert.equal(r.ok, false);
    assert.equal(r.unavailable, true);
    assert.equal(r.required, ui);
    assert.equal(r.reason, 'e2e のファイルがありません: base.mjs');
  }
});

test('H7 runE2e: タスク固有ファイルが無ければ基本の結果だけで合格する', async (t) => {
  const { run, write } = h7E2e(t);
  write(H7_ONE_PASS);
  const r = await run();
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.scenarios, 1);
  assert.deepEqual(r.results.map((x) => x.label), ['base']);
});

test('H7 runE2e: 下限が 0 でも 0 件は失敗する', async (t) => {
  const { run, write } = h7E2e(t);
  write("console.log('e2e: 0 scenarios, 0 passed, 0 failed');");
  const r = await run();
  assert.equal(r.ok, false);
  assert.equal(r.unavailable, false);
  assert.equal(r.results[0].code, 0);
  assert.equal(r.scenarios, 0);
});

test('H7 runE2e: 集計前に異常終了すると環境不備になる', async (t) => {
  const { run, write } = h7E2e(t);
  write('process.exit(1);');
  const r = await run();
  assert.equal(r.ok, false);
  assert.equal(r.results[0].code, 1);
  assert.equal(r.results[0].scenarios, null);
  assert.equal(r.unavailable, true);
});

test('H7 runE2e: 集計後のシナリオ失敗とブラウザ起動失敗を区別する', async (t) => {
  const { run, write } = h7E2e(t);
  write("console.log('  FAIL g / n\\ne2e: 1 scenarios, 0 passed, 1 failed'); process.exitCode = 1;");
  const failed = await run();
  assert.equal(failed.ok, false);
  assert.equal(failed.unavailable, false);
  assert.match(failed.reason, /g \/ n/);
  write(`${H7_ONE_PASS}console.error('browser exited early');`);
  const browser = await run();
  assert.equal(browser.ok, false);
  assert.equal(browser.unavailable, true);
  assert.equal(browser.results[0].code, 0);
});

test('H7 runE2e: 下限は基本の件数だけで判定する', async (t) => {
  const { run, write } = h7E2e(t, { e2eMinScenarios: 2 });
  write(H7_ONE_PASS);
  write(H7_ONE_PASS, 'extra-H-0001.mjs');
  const low = await run();
  assert.equal(low.ok, false);
  assert.equal(low.unavailable, false);
  assert.equal(low.scenarios, 2);
  assert.match(low.reason, /シナリオ数が下限を下回っています（1 < 2）/);
  write("console.log('  ok   g / n\\n  ok   g / other\\ne2e: 2 scenarios, 2 passed, 0 failed');");
  const enough = await run();
  assert.equal(enough.ok, true, enough.reason);
  assert.equal(enough.scenarios, 3);
});

test('H7 runE2e: 必須名は基本の ok 行に必要で、欠落名は最大 5 件表示する', async (t) => {
  const names = ['g / a', 'g / b', 'g / c', 'g / d', 'g / e', 'g / f'];
  const { run, write } = h7E2e(t, { e2eRequiredScenarios: names });
  const requiredOutput = `console.log(${JSON.stringify([...names.map((name) => `  ok   ${name}`), 'e2e: 6 scenarios, 6 passed, 0 failed'].join('\n'))});`;
  write(H7_ONE_PASS);
  write(requiredOutput, 'extra-H-0001.mjs');
  const missing = await run();
  assert.equal(missing.ok, false);
  assert.equal(missing.unavailable, false);
  for (const name of names.slice(0, 5)) assert.ok(missing.reason.includes(name), name);
  assert.ok(!missing.reason.includes(names[5]));
  write(requiredOutput);
  const present = await run();
  assert.equal(present.ok, true, present.reason);
});

test('H7 isUiChange: タスクの指定または変更パスの glob で判定する', () => {
  const cfg = defaultConfig({});
  assert.equal(isUiChange(cfg, { ui: true }, []), true);
  for (const file of ['index.html', 'styles.css', 'src/app.js']) {
    assert.equal(isUiChange(cfg, { ui: false }, [{ file, status: 'D' }]), true, file);
  }
  const search = [{ file: 'src/search.js', status: 'M' }];
  assert.equal(isUiChange(cfg, { ui: false }, search), false);
  assert.equal(isUiChange({ gates: { uiGlobs: ['src/*.js'] } }, { ui: false }, search), true);
});

test('H7 composePrBody: ブラウザ検証の未実行とシナリオ成功を表示する', () => {
  const skipped = composePrBody({ gate: { e2e: { skipped: true } } }, {});
  assert.match(skipped, /ブラウザでの e2e[^\n]*\*\*未実行\*\*（実行しない設定のため、ブラウザでの検証はしていません）/);
  assert.doesNotMatch(skipped, /シナリオ成功/);
  const missing = composePrBody({ gate: {} }, {});
  assert.match(missing, /ブラウザでの e2e[^\n]*\*\*未実行\*\*（未検証）/);
  assert.match(composePrBody({ gate: { e2e: { ok: true, scenarios: 44 } } }, {}), /44 シナリオ成功/);
});

test('H7 parseE2e: ok 行の名前だけを前後の空白なしで返す', () => {
  const r = parseE2e('  ok   g / a  \r\n  FAIL g / b\r\n  ok   g / c\r\ne2e: 3 scenarios, 2 passed, 1 failed\r\n');
  assert.deepEqual(r.passedNames, ['g / a', 'g / c']);
});

test('H7 config: e2e の下限と文字列配列の既定値と型を検査する', () => {
  const gates = defaultConfig({}).gates;
  assert.equal(gates.e2eMinScenarios, 52);
  assert.deepEqual(gates.e2eRequiredScenarios, []);
  assert.deepEqual(gates.uiGlobs, ['index.html', 'styles.css', 'src/app.js']);
  for (const value of [-1, Infinity, NaN, '52']) {
    assert.throws(() => loadConfig({ gates: { e2eMinScenarios: value } }), /gates\.e2eMinScenarios/);
  }
  for (const key of ['e2eRequiredScenarios', 'uiGlobs']) {
    for (const value of ['x', ['x', 1]]) {
      assert.throws(() => loadConfig({ gates: { [key]: value } }), (e) => e.message.includes(`gates.${key}`));
    }
  }
});

// ==== H6: 外部送信の承認ファイル（BACKLOG #5） ====

const H6_REQUEST = { operation: 'push', repo: 'alice/fixture', branch: 'harness/H-0001-fixture', sha: 'a'.repeat(40) };
const H6_APPROVAL = {
  id: 'A-fixture', operation: 'push', repo: 'Alice/Fixture', branch: 'harness/*', count: 2, expiresAt: '2099-01-01T00:00:00Z',
};

function withApprovalStore(name, fn) {
  test(`H6: ${name}`, () => {
    const stateDir = tmp();
    try {
      const cfg = loadConfig({ stateDir });
      fn(cfg, new Store(cfg));
    } finally { rmrf(stateDir); }
  });
}

function writeApprovalFixture(cfg, ...entries) {
  fs.writeFileSync(approvals.approvalsPath(cfg), JSON.stringify({ version: 1, approvals: entries }));
}

withApprovalStore('承認ファイルがないか不正なら拒否し、有効なら許可する', (cfg, store) => {
  const file = path.join(cfg.stateDir, 'approvals.json');
  assert.equal(approvals.approvalsPath(cfg), file);
  for (const [contents, reason] of [
    [null, /ファイルがありません/], ['{ broken', /JSON/],
    [JSON.stringify({ version: 2, approvals: [H6_APPROVAL] }), /version/], ['{"version":1,"approvals":{}}', /approvals/],
  ]) {
    if (contents !== null) fs.writeFileSync(file, contents);
    const result = approvals.checkApproval(cfg, store, H6_REQUEST);
    assert.equal(result.ok, false);
    assert.match(result.reason, reason);
    assert.deepEqual(approvals.loadApprovals(cfg).approvals, []);
  }
  writeApprovalFixture(cfg, H6_APPROVAL);
  assert.deepEqual(approvals.loadApprovals(cfg), { approvals: [H6_APPROVAL], problems: [] });
  assert.deepEqual(approvals.checkApproval(cfg, store, H6_REQUEST), { ok: true, id: H6_APPROVAL.id });
});

withApprovalStore('設定された承認ファイルを使い、設定の型を検証する', (cfg, store) => {
  const approvalsFile = path.join(cfg.stateDir, 'ceo-approvals.json');
  const custom = loadConfig({ stateDir: cfg.stateDir, approvalsFile });
  assert.equal(approvals.approvalsPath(custom), approvalsFile);
  writeApprovalFixture(custom, H6_APPROVAL);
  assert.equal(approvals.checkApproval(custom, store, H6_REQUEST).ok, true);
  assert.equal(approvals.checkApproval(cfg, store, H6_REQUEST).ok, false);
  assert.throws(() => loadConfig({ stateDir: cfg.stateDir, approvalsFile: 1 }), /approvalsFile/);
});

withApprovalStore('操作・リポジトリ・ブランチを照合し、ワイルドカードはスラッシュをまたがない', (cfg, store) => {
  writeApprovalFixture(cfg, H6_APPROVAL);
  for (const [change, reason] of [
    [{ operation: 'pr-create' }, /操作/], [{ repo: 'bob/fixture' }, /リポジトリ/],
    [{ branch: 'other/fixture' }, /ブランチ/], [{ branch: 'harness/sub/fixture' }, /ブランチ/],
  ]) {
    const result = approvals.checkApproval(cfg, store, { ...H6_REQUEST, ...change });
    assert.equal(result.ok, false);
    assert.match(result.reason, reason);
  }
  writeApprovalFixture(cfg, { ...H6_APPROVAL, branch: 'harness/**' });
  assert.equal(approvals.checkApproval(cfg, store, { ...H6_REQUEST, branch: 'harness/sub/fixture' }).ok, false);
  writeApprovalFixture(cfg, { ...H6_APPROVAL, branch: H6_REQUEST.branch });
  assert.equal(approvals.checkApproval(cfg, store, H6_REQUEST).ok, true);
  assert.equal(approvals.checkApproval(cfg, store, { ...H6_REQUEST, branch: `${H6_REQUEST.branch}-other` }).ok, false);
});

withApprovalStore('期限切れの承認を除外し、拒否理由に期限を示す', (cfg, store) => {
  const expired = { ...H6_APPROVAL, expiresAt: '2000-01-01T00:00:00Z' };
  const other = { ...H6_APPROVAL, id: 'A-other', operation: 'pr-create' };
  writeApprovalFixture(cfg, expired, other);
  const loaded = approvals.loadApprovals(cfg);
  assert.deepEqual(loaded.approvals, [other]);
  assert.match(loaded.problems[0], /期限/);
  const result = approvals.authorize(cfg, store, H6_REQUEST);
  assert.equal(result.ok, false);
  assert.match(result.reason, /期限/);
  assert.deepEqual(store.ledgerRows(), []);
});

withApprovalStore('SHA を省略でき、指定した場合は完全一致を要求する', (cfg, store) => {
  const otherSha = 'b'.repeat(40);
  writeApprovalFixture(cfg, H6_APPROVAL);
  assert.equal(approvals.checkApproval(cfg, store, H6_REQUEST).ok, true);
  assert.equal(approvals.checkApproval(cfg, store, { ...H6_REQUEST, sha: otherSha }).ok, true);
  writeApprovalFixture(cfg, { ...H6_APPROVAL, sha: H6_REQUEST.sha });
  assert.equal(approvals.checkApproval(cfg, store, H6_REQUEST).ok, true);
  const result = approvals.checkApproval(cfg, store, { ...H6_REQUEST, sha: otherSha });
  assert.equal(result.ok, false);
  assert.match(result.reason, /SHA/);
});

withApprovalStore('不正な項目と重複 ID を破棄しても、有効な別の承認を使える', (cfg, store) => {
  const invalid = [
    null,
    ...Object.entries({ id: '', operation: 'merge', repo: 'no-slug', branch: 1, sha: 'A'.repeat(40), expiresAt: 'invalid', count: '1', note: 1 })
      .map(([field, value], i) => ({ ...H6_APPROVAL, id: `A-invalid-${i}`, [field]: value })),
    { ...H6_APPROVAL, id: 'A-missing', count: undefined },
  ];
  const duplicate = { ...H6_APPROVAL, id: 'A-duplicate' };
  writeApprovalFixture(cfg, ...invalid, duplicate, duplicate, H6_APPROVAL);
  const loaded = approvals.loadApprovals(cfg);
  assert.deepEqual(loaded.approvals, [H6_APPROVAL]);
  assert.equal(loaded.problems.length, invalid.length + 2);
  assert.equal(loaded.problems.filter((p) => p.includes('重複')).length, 2);
  assert.deepEqual(approvals.checkApproval(cfg, store, H6_REQUEST), { ok: true, id: H6_APPROVAL.id });
});

withApprovalStore('使用回数を台帳に記録し、上限で拒否しても AI の利用量と予算判定は変わらない', (cfg, store) => {
  writeApprovalFixture(cfg, H6_APPROVAL);
  const file = approvals.approvalsPath(cfg);
  const original = fs.readFileSync(file, 'utf8');
  store.ledgerAppend({ tool: 'claude', costUsd: cfg.limits.claudeUsdPerDay, ok: false, approval: H6_APPROVAL.id });
  store.ledgerAppend({ tool: 'codex', effectiveTokens: 123, ok: true });
  const usage = store.usageToday();
  const budgets = ['claude', 'codex'].map((tool) => store.budgetBlock(tool));
  assert.equal(approvals.usedCount(store, H6_APPROVAL.id), 0);
  for (let i = 0; i < H6_APPROVAL.count; i += 1) {
    assert.deepEqual(approvals.authorize(cfg, store, H6_REQUEST), { ok: true, id: H6_APPROVAL.id });
  }
  const denied = approvals.authorize(cfg, store, H6_REQUEST);
  assert.equal(denied.ok, false);
  assert.match(denied.reason, /回数/);
  assert.equal(approvals.usedCount(store, H6_APPROVAL.id), H6_APPROVAL.count);
  const rows = store.ledgerRows().filter((r) => r.tool === 'approval');
  assert.equal(rows.length, H6_APPROVAL.count);
  for (const { at, day, ...row } of rows) {
    assert.deepEqual(row, { tool: 'approval', approval: H6_APPROVAL.id, ...H6_REQUEST, ok: true });
  }
  assert.deepEqual(store.usageToday(), usage);
  assert.deepEqual(['claude', 'codex'].map((tool) => store.budgetBlock(tool)), budgets);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
});

test('H6: 承認ファイルを作成・変更する関数を公開しない', () => {
  assert.deepEqual(Object.keys(approvals).sort(), ['approvalsPath', 'authorize', 'checkApproval', 'loadApprovals', 'usedCount']);
});

// ==== H5: 検収した内容と push する内容の一致（BACKLOG #4） ====

test('H5 workTreeSha: 実 index と HEAD を変えず、未追跡ファイルを含む commit の tree を再現する', (t) => {
  const repo = tmp(); t.after(() => rmrf(repo));
  git(repo, ['init', '-q']);
  const write = (name, content) => fs.writeFileSync(path.join(repo, name), content);
  write('.gitignore', 'ignored.txt\n');
  write('tracked.txt', 'original\n');
  const before = commitAll(repo, 'initial').sha;
  write('tracked.txt', 'staged\n');
  git(repo, ['add', '-A']);
  write('tracked.txt', 'working\n');
  const withoutNewFile = workTreeSha(repo);
  write('new.txt', 'a');
  write('ignored.txt', 'a');
  const status = () => git(repo, ['status', '--porcelain']).out;
  const beforeStatus = status();
  const index = () => fs.readFileSync(path.join(repo, '.git', 'index'));
  const beforeIndex = index();
  const tree = workTreeSha(repo);
  assert.deepEqual(index(), beforeIndex);
  assert.equal(status(), beforeStatus);
  assert.equal(git(repo, ['rev-parse', 'HEAD']).out.trim(), before);
  assert.equal(fs.readFileSync(path.join(repo, 'tracked.txt'), 'utf8'), 'working\n');
  assert.notEqual(tree, withoutNewFile);
  assert.equal(workTreeSha(repo), tree);
  write('ignored.txt', 'b');
  assert.equal(workTreeSha(repo), tree);
  write('new.txt', 'b');
  const changed = workTreeSha(repo);
  assert.notEqual(changed, tree);
  assert.equal(fs.readFileSync(path.join(repo, 'new.txt'), 'utf8'), 'b');
  assert.equal(fs.readFileSync(path.join(repo, 'ignored.txt'), 'utf8'), 'b');
  assert.equal(commitAll(repo, 'reviewed').committed, true);
  assert.equal(headTreeSha(repo), changed);
  assert.deepEqual(git(repo, ['ls-tree', '--name-only', 'HEAD']).out.trim().split(/\r?\n/), ['.gitignore', 'new.txt', 'tracked.txt']);
});

test('H5 pushBranch: expectedSha と一致するブランチだけをローカルの origin に送る', (t) => {
  const w = makeWorld(); t.after(() => w.cleanup());
  const base = git(w.repo, ['rev-parse', 'HEAD']).out.trim();
  fs.writeFileSync(path.join(w.repo, 'change.txt'), 'change\n');
  const { sha } = commitAll(w.repo, 'reviewed');
  const branch = 'harness/h5-match';
  const other = 'harness/h5-mismatch';
  git(w.repo, ['branch', branch, sha]);
  git(w.repo, ['branch', other, base]);
  assert.deepEqual(pushBranch(w.cfg, branch, { expectedSha: sha }), { ok: true });
  assert.deepEqual(remoteBranchSha(w.cfg, branch), { ok: true, sha });
  const bad = pushBranch(w.cfg, other, { expectedSha: sha });
  assert.equal(bad.ok, false);
  assert.equal(bad.kind, 'mismatch');
  assert.deepEqual(w.originBranches().sort(), [branch, 'main']);
});

test('H5 remoteBranchSha: 別の SHA、存在しないブランチ、問い合わせ失敗を区別する', (t) => {
  const w = makeWorld(); t.after(() => w.cleanup());
  const base = git(w.repo, ['rev-parse', 'HEAD']).out.trim();
  fs.writeFileSync(path.join(w.repo, 'change.txt'), 'change\n');
  const { sha } = commitAll(w.repo, 'reviewed');
  const remote = remoteBranchSha(w.cfg, 'main');
  assert.deepEqual(remote, { ok: true, sha: base });
  assert.notEqual(remote.sha, sha);
  assert.deepEqual(remoteBranchSha(w.cfg, 'harness/h5-missing'), { ok: true, sha: null });
  const missing = remoteBranchSha({ ...w.cfg, remote: path.join(w.root, 'missing.git') }, 'main');
  assert.equal(missing.ok, false);
  assert.match(missing.message, /ls-remote/);
});

test('H5 pushBranch: 送信前の比較と送信後の照会を個別に行う', (t) => {
  const branch = 'harness/h5-remote';
  const expectedSha = '1'.repeat(40);
  const different = '2'.repeat(40);
  const commands = [];
  const sent = [];
  let local = different;
  let readback;
  const mock = t.mock.method(childProcess, 'spawnSync', (cmd, args) => {
    const operation = args[4];
    commands.push(operation);
    if (operation === 'show-ref') return { status: 0, stdout: `${local}\n` };
    if (operation === 'push') { sent.push(args.at(-1)); return { status: 0 }; }
    assert.equal(operation, 'ls-remote');
    return readback;
  });
  syncBuiltinESMExports();
  try {
    const cfg = { repo: '.', remote: 'origin', branchPrefix: 'harness/' };
    readback = { status: 0, stdout: `${expectedSha}\trefs/heads/${branch}\n` };
    const blocked = pushBranch(cfg, branch, { expectedSha });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.kind, 'mismatch');
    assert.deepEqual(commands, ['show-ref']);

    local = expectedSha;
    commands.length = 0;
    for (const response of [{ status: 0, stdout: `${different}\trefs/heads/${branch}\n` }, { status: 128 }]) {
      readback = response;
      const result = pushBranch(cfg, branch, { expectedSha });
      assert.equal(result.ok, false);
      assert.equal(result.kind, 'mismatch');
      assert.match(result.message, /push は済んで/);
    }
    assert.deepEqual(commands, ['show-ref', 'push', 'ls-remote', 'show-ref', 'push', 'ls-remote']);
    assert.deepEqual(sent, Array(2).fill(`${expectedSha}:refs/heads/${branch}`));
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
});
