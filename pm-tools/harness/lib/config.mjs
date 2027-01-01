// 設定。既定値 + 環境変数 + state/config.json + 実行時の上書き。
// 上限の数値は CEO から指定がないため、小さめの仮置き。CEO が確認したら config.json で変える。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { HarnessError } from './util.mjs';

export const HARNESS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const isWindows = process.platform === 'win32';
const windowsDataHome = (env) => env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

export function defaultConfig(env = process.env) {
  const dataHome = isWindows ? windowsDataHome(env) : env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return {
    repo: path.resolve(HARNESS_DIR, '..', '..'),
    stateDir: path.join(HARNESS_DIR, 'state'),
    worktreeRoot: path.join(dataHome, 'recipe-harness', 'wt'),
    remote: 'origin',
    baseBranch: 'origin/main', // タスクのブランチの起点
    prTarget: 'main',
    allowedRepos: ['BuildCore1128/team-dev-workspace'],
    branchPrefix: 'harness/',
    // AI が触ってよい範囲。これ以外（tests/、docs/、AGENTS.md、package.json など）は PM 所有
    allowedRoots: ['src/**', 'index.html', 'styles.css', 'tests/unit/**'],
    pmOwnedDirs: ['tests', 'docs'],
    pmOwnedFiles: ['AGENTS.md', 'package.json', 'package-lock.json', '.gitignore', 'README.md'],
    pmFreeGlobs: ['tests/unit/**', 'tests/.tmp/**'],
    // 提案が追加で要求してよい対象（CI など）。ここに無いものは提案の段階で却下する
    optionalAllowedGlobs: ['.github/workflows/*.yml'],
    models: { claude: 'sonnet', codex: 'gpt-6.2-sol' },
    // claude -p に常に付ける「隔離」フラグ。--bare は使わない（実測: --bare は Read/Edit/Bash しか出さず、Write・Glob・Grep が無くなる）。
    //  --safe-mode: CLAUDE.md・フック・MCP・プラグイン・メモリなど、人の環境のカスタマイズを読まない
    //  --restricted: 設定ファイルを無視し、実行系ツールを外し、ファイル操作を作業ディレクトリの中に閉じ込める（.git や設定の書き換えも拒否）
    claudeIsolation: ['--safe-mode', '--restricted', '--strict-mcp-config', '--disable-slash-commands'],
    // Claude は --effort、Codex は --effort（サイズ別）。S は high、M は xhigh、L は ultra
    effort: { plan: 'medium', spec: 'high', review: 'high', brief: 'medium', codexBySize: { S: 'high', M: 'xhigh', L: 'ultra' } },
    // コマンドの差し替え口（テストの偽物用）。null なら実物を自動検出。{ cmd, args: [] } の形
    claudeCmd: null,
    codexCmd: null,
    ghCmd: null,
    // ゲートの実行コマンド（node の引数）。e2e が null なら実行しない
    gates: {
      unit: ['--test'], e2e: ['tests/e2e/ui.e2e.mjs'], e2eExtraGlob: 'tests/e2e/tasks/{{id}}.e2e.mjs',
      e2eMinScenarios: 52, e2eRequiredScenarios: [], uiGlobs: ['index.html', 'styles.css', 'src/app.js'],
    },
    contentRules: [
      { name: '外部通信', re: '\\b(fetch|XMLHttpRequest|WebSocket|sendBeacon|EventSource)\\b', files: ['src/**', 'index.html'] },
      { name: '動的コード実行', re: '\\b(eval|new Function)\\s*\\(', files: ['src/**'] },
      { name: 'HTML の直接挿入', re: '\\.(innerHTML|outerHTML)\\s*=|insertAdjacentHTML|document\\.write', files: ['src/**'] },
      { name: '外部 URL', re: 'https?://(?!www\\.w3\\.org/)', files: ['src/**', 'index.html', 'styles.css'] },
      { name: 'テストからの外部実行・通信', re: '\\b(?:child_process|worker_threads|dgram)\\b|require\\s*\\(\\s*[\'"](?:node:)?(?:net|http|https)[\'"]|\\bfetch\\s*\\(', files: ['tests/unit/**'] },
      { name: 'Node 専用 API の混入', re: '\\brequire\\s*\\(\\s*[\'"](?:node:)?(?:child_process|fs|net|http|https|os)[\'"]', files: ['src/**'] },
    ],
    // 別の担当（人が起動した Codex など）が作業中のファイル。企画がここを触る提案は却下する
    reservedGlobs: [],
    fetchEveryMin: 30,
    retryDelayMs: 20000,
    autoUnblockHours: 12,
    autoUnblockKinds: ['timeout', 'agent-output', 'git', 'unknown'],
    repoSlug: null, // テスト用の上書き。通常は remote の URL から決める
    approvalsFile: null,
    prScreenshots: 'none', // 'none' | 'commit'（UI 変更の before/after を docs/pr-assets/ に commit する）
    maxTransientDeferrals: 6,
    limits: {
      maxTasksStartedPerDay: 3,
      maxOpenPrs: 2, // PR_OPEN の上限（新しい PR の作成を止める）。PENDING も含めた数で、新しいタスクの着手も止める
      maxRevisions: 3,
      maxAttemptsPerStage: 2, // 同じ段階の「失敗して戻る」回数の上限（タイムアウト・異常終了）
      maxRecoveries: 3, // クラッシュ復旧の上限
      maxStepsPerTick: 14,
      tickDeadlineMin: 120,
      claudeUsdPerDay: 5,
      claudeUsdPerCall: 1,
      claudeUsdPerSpecCall: 2,
      codexCallsPerDay: 8,
      codexEffectiveTokensPerDay: 4000000, // (入力 − キャッシュ) + 出力
      minBacklog: 2,
      maxProposalsPerPlan: 4,
      planCooldownHours: 6,
      prRecheckMin: 60,
      maxChangedFiles: 40,
      maxDiffKb: 160,
      maxProposalSize: 'M',
    },
    timeoutsMin: { plan: 8, spec: 25, implement: 60, review: 12, brief: 8, pr: 8, unitTests: 10, e2e: 12, stall: 20 },
    schedule: { taskName: 'RecipeHarnessTick', everyMinutes: 15 },
  };
}

function isPlain(v) { return v && typeof v === 'object' && !Array.isArray(v); }
export function deepMerge(base, over) {
  if (!isPlain(over)) return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isPlain(v) && isPlain(base[k]) ? deepMerge(base[k], v) : v;
  return out;
}

export function validateConfig(cfg) {
  const bad = (m) => { throw new HarnessError('unknown', `設定が不正です: ${m}`); };
  if (typeof cfg.repo !== 'string' || !path.isAbsolute(cfg.repo) || (isWindows && path.parse(cfg.repo).root.length === 1)) {
    bad('repo は絶対パスを指定してください');
  }
  if (!cfg.stateDir) bad('stateDir');
  if (cfg.approvalsFile !== null && typeof cfg.approvalsFile !== 'string') bad('approvalsFile は null または文字列を指定してください');
  if (!cfg.branchPrefix || !cfg.branchPrefix.endsWith('/') || /^(main|master|develop)\/?$/.test(cfg.branchPrefix)) bad('branchPrefix は "harness/" のような接頭辞にしてください');
  if (!Array.isArray(cfg.allowedRepos) || !cfg.allowedRepos.length || cfg.allowedRepos.some(
    (slug) => typeof slug !== 'string' || !/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/(?!\.{1,2}$)[A-Za-z0-9_.-]+$/.test(slug),
  )) bad('allowedRepos は空でない owner/repo の一覧を指定してください');
  for (const [k, v] of Object.entries(cfg.limits)) {
    if (k === 'maxProposalSize') { if (!['S', 'M', 'L'].includes(v)) bad(`limits.${k}`); } else if (!(typeof v === 'number' && v >= 0 && Number.isFinite(v))) bad(`limits.${k}`);
  }
  for (const [k, v] of Object.entries(cfg.timeoutsMin)) if (!(typeof v === 'number' && v > 0)) bad(`timeoutsMin.${k}`);
  if (!Array.isArray(cfg.allowedRoots) || cfg.allowedRoots.some((g) => typeof g !== 'string' || g.includes('..') || g.startsWith('/') || /^[A-Za-z]:/.test(g))) bad('allowedRoots');
  if (!Number.isFinite(cfg.gates?.e2eMinScenarios) || cfg.gates.e2eMinScenarios < 0) bad('gates.e2eMinScenarios');
  for (const k of ['e2eRequiredScenarios', 'uiGlobs']) {
    const v = cfg.gates[k];
    if (!Array.isArray(v) || v.some((s) => typeof s !== 'string')) bad(`gates.${k}`);
  }
  return cfg;
}

export function loadConfig(overrides = {}, env = process.env) {
  const base = defaultConfig(env);
  if (env.HARNESS_REPO?.trim()) base.repo = env.HARNESS_REPO;
  if (env.HARNESS_STATE_DIR?.trim()) base.stateDir = path.resolve(env.HARNESS_STATE_DIR);
  if (env.HARNESS_WORKTREE_ROOT?.trim()) base.worktreeRoot = env.HARNESS_WORKTREE_ROOT;
  if (env.HARNESS_ALLOWED_REPOS?.trim()) base.allowedRepos = env.HARNESS_ALLOWED_REPOS.split(',').map((slug) => slug.trim());
  const stateDir = overrides.stateDir || base.stateDir;
  let user = {};
  try { user = JSON.parse(fs.readFileSync(path.join(stateDir, 'config.json'), 'utf8')); } catch { /* 無ければ既定値 */ }
  return validateConfig(deepMerge(deepMerge(base, user), overrides));
}

export function loadEnvFiles({ inspect = false, pmToolsDir = path.dirname(HARNESS_DIR) } = {}) {
  const env = process.env;
  const configHome = isWindows ? windowsDataHome(env) : env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  const files = [
    ['HARNESS_ENV_FILE', env.HARNESS_ENV_FILE],
    [isWindows ? '%LOCALAPPDATA%/recipe-harness/secrets/harness.env' : '$XDG_CONFIG_HOME/recipe-harness/secrets/harness.env（既定は ~/.config 内）',
      path.join(configHome, 'recipe-harness', 'secrets', 'harness.env')],
    ['pm-tools/.env', path.join(pmToolsDir, '.env')],
  ];
  const canLoad = typeof process.loadEnvFile === 'function';
  const disabled = env.HARNESS_NO_ENV_FILE === '1';
  return files.map(([location, file]) => {
    if (disabled) return { location, status: 'disabled' };
    if (!file) return { location, status: 'unset' };
    try {
      if (canLoad) process.loadEnvFile(file);
      const values = inspect || !canLoad ? parseEnv(fs.readFileSync(file, 'utf8')) : {};
      if (!canLoad) {
        for (const [name, value] of Object.entries(values)) {
          if (!Object.hasOwn(env, name)) env[name] = value;
        }
      }
      return { location, status: 'found', names: Object.keys(values).sort() };
    } catch (e) {
      if (e.code === 'ENOENT') return { location, status: 'missing' };
      if (inspect) return { location, status: 'error' };
      throw new HarnessError('unknown', location + ' を読み込めませんでした');
    }
  });
}
