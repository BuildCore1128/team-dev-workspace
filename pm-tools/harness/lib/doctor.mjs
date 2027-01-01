// 実行環境の点検。AI は呼ばない。「無人で動かしてよいか」を、事実で答える。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as G from './git.mjs';
import { agentEnv, resolveClaude, resolveCodex } from './agents.mjs';
import { resolveGh, repoSlug } from './pr.mjs';
import { findBrowserForDoctor } from './browser.mjs';
import { HARNESS_DIR } from './config.mjs';
import { HarnessError, redact } from './util.mjs';

const FILE_STATUS = {
  disabled: '読み込み無効', unset: '未指定', missing: '見つかりません', found: '見つかりました', error: '読み込めません',
};
const VERSION = /^(?:(?:git|gh) version |codex(?:-cli)? |claude(?:-code)? )?v?(\d+\.\d+\.\d+(?:\.windows\.\d+)?)(?=\s|[-+]|$)/im;
const GIT_LOCAL = { GIT_ALLOW_PROTOCOL: 'file', GIT_NO_LAZY_FETCH: '1' };

export function doctor(cfg, store, { envFiles = [], checkLogin = false } = {}) {
  const rows = [];
  const add = (name, ok, detail = '', level = ok ? 'ok' : 'ng') => rows.push({ name, level, detail });
  const info = (name, detail) => add(name, true, detail, 'info');
  const checkTool = (name, resolve, loginArgs) => {
    let spec;
    try { spec = resolve(); } catch (e) {
      add(name, false, e instanceof HarnessError ? e.message : '実行ファイルを確認できません');
      return;
    }
    if (!spec) {
      add(name, false, '実行ファイルが見つかりません');
      return;
    }
    const env = loginArgs ? agentEnv(name) : { ...process.env, GH_NO_UPDATE_NOTIFIER: '1', GH_NO_EXTENSION_UPDATE_NOTIFIER: '1' };
    const spawn = (args, stdio) => spawnSync(spec.cmd, [...spec.args, ...args], {
      encoding: 'utf8', env, stdio, timeout: 15000, windowsHide: true,
    });
    const version = spawn(['--version'], ['ignore', 'pipe', 'pipe']);
    const match = VERSION.exec(version.stdout || '') || VERSION.exec(version.stderr || '');
    const versionOk = version.status === 0 && Boolean(match);
    add(name, versionOk, versionOk ? match[1] : version.error?.code === 'ENOENT' ? '実行ファイルが見つかりません' : 'バージョンを確認できません');
    if (checkLogin && loginArgs) {
      const { status } = spawn(loginArgs, 'ignore');
      add(name + ' ' + loginArgs.join(' '), status === 0, `終了コード ${status ?? '取得不可'}`);
    }
  };

  add('Node.js（22 以上）', Number(process.versions.node.split('.')[0]) >= 22, process.versions.node);
  checkTool('git', () => ({ cmd: 'git', args: [] }));
  checkTool('gh', () => resolveGh(cfg));
  checkTool('claude', () => resolveClaude(cfg), ['auth', 'status']);
  checkTool('codex', () => resolveCodex(cfg), ['login', 'status']);

  for (const { location, status, names = [] } of envFiles) {
    const identifiers = names.filter((name) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name));
    const detail = [FILE_STATUS[status], ...identifiers].join(' / ');
    add(location, status !== 'error', detail, status === 'error' ? 'ng' : 'info');
  }
  const git = (args, cwd = cfg.repo) => G.git(cwd, args, { allowFail: true, env: GIT_LOCAL });
  const ignored = git(['check-ignore', '--quiet', '--', 'pm-tools/.env'], path.resolve(HARNESS_DIR, '..', '..'));
  add('pm-tools/.env の Git 除外', ignored.code === 0);
  if (Object.keys(process.env).some((name) => /^(GEMINI_|GOOGLE_)/i.test(name))) {
    info('GEMINI_* / GOOGLE_*', 'ハーネスは AI の子プロセスに渡しません');
  }
  for (const name of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY']) {
    info(name, process.env[name] ? '設定あり' : '未設定');
  }

  const repoOk = fs.existsSync(cfg.repo) && git(['rev-parse', '--git-dir']).code === 0;
  add('リポジトリ', repoOk);
  if (repoOk) {
    const author = git(['var', 'GIT_AUTHOR_IDENT']).code;
    const committer = git(['var', 'GIT_COMMITTER_IDENT']).code;
    const identityOk = author === 0 && committer === 0;
    add('git の作者（user.name・user.email）', identityOk, identityOk ? '設定あり' :
      'git config --global user.name "<名前>" と git config --global user.email "<メール>" を設定してください（ハーネスが commit に使います）');
    const base = git(['rev-parse', '--verify', '--quiet', '--end-of-options', cfg.baseBranch]);
    add('基準ブランチ', base.code === 0, base.code === 0 ? '' :
      `\`${cfg.baseBranch}\` が見つかりません。\`git fetch ${cfg.remote} ${cfg.prTarget}:refs/remotes/${cfg.remote}/${cfg.prTarget}\` で取得するか、設定 baseBranch を実在するブランチにしてください`);
    const status = git(['-c', 'core.fsmonitor=false', 'status', '--porcelain']);
    const dirty = status.out.split('\n').filter(Boolean).length;
    add('本体の作業ツリー', status.code === 0, status.code !== 0 ? '状態を確認できません' : dirty ? `未コミットの変更 ${dirty} 件` : 'クリーン',
      status.code !== 0 ? 'ng' : dirty ? 'info' : 'ok');
    const slug = repoSlug(cfg);
    add('対象リポジトリが許可リストにある', Boolean(slug && cfg.allowedRepos.includes(slug)));
    if (base.code === 0) {
      const merged = G.baseIsMerged(cfg, GIT_LOCAL);
      add('基準ブランチの変更が PR 対象に取り込まれている', merged, '', merged ? 'ok' : 'info');
      // GitHub には接続せず、ローカルで refspec を確認する。
      const probe = git(['push', '--dry-run', '--no-verify', '--', '.', `${base.out.trim()}:refs/heads/${cfg.branchPrefix}doctor-probe`]);
      add('push の dry-run（ローカル）', probe.code === 0, probe.code === 0 ? '' : '基準ブランチと push 先の接頭辞を確認してください');
    }
  }
  info('GitHub のログインと push 権限', 'オフライン点検のため未確認です');
  add('e2e 用ブラウザ（Chrome / Edge / Chromium）', Boolean(findBrowserForDoctor()));
  const stopped = store.stopRequested();
  add('緊急停止ファイル', !stopped, stopped ? 'STOP があります（tick は何もしません）' : 'なし', stopped ? 'info' : 'ok');
  const u = store.usageToday();
  add('今日の利用量', true, `Claude ${u.claudeUsd}/${cfg.limits.claudeUsdPerDay} USD、Codex ${u.codexCalls}/${cfg.limits.codexCallsPerDay} 回`, 'info');
  for (const r of rows) console.log(redact(`${r.level === 'ok' ? 'OK  ' : r.level === 'info' ? 'INFO' : 'NG  '} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`));
  const ng = rows.filter((r) => r.level === 'ng');
  console.log(ng.length ? `\n${ng.length} 件の問題があります（NG）` : '\n問題なし');
  return ng.length ? 1 : 0;
}
