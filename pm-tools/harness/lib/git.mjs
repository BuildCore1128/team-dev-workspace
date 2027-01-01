// git の安全ラッパー。AI は git の書き込みをしない。書き込み（commit・push）はここだけが行い、禁止事項はコードで拒否する。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureDir, HarnessError, matchesAny, toPosix } from './util.mjs';

export const COMMIT_TRAILER = 'Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>';
const PROTECTED_BRANCH = /^(?:refs\/heads\/)?(?:main|master|develop|production|gh-pages|release\/.+|hotfix\/.+)$/i;

export function git(cwd, args, { input, allowFail = false, timeout = 180000, env } = {}) {
  const r = spawnSync('git', ['-c', 'core.quotepath=false', '-c', 'core.autocrlf=false', ...args], {
    cwd, encoding: 'utf8', input, timeout, windowsHide: true, maxBuffer: 512 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GCM_INTERACTIVE: 'never', ...env },
  });
  const res = { code: r.status, out: r.stdout ?? '', err: r.stderr ?? '' };
  if (!allowFail && res.code !== 0) {
    throw new HarnessError('git', `git ${args.slice(0, 4).join(' ')} が失敗しました（${res.code}）: ${res.err.trim().slice(0, 400)}`, { res });
  }
  return res;
}

export const head = (cwd) => git(cwd, ['rev-parse', 'HEAD']).out.trim();
export const currentBranch = (cwd) => git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).out.trim();
export const branchExists = (cwd, name) => git(cwd, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`], { allowFail: true }).code === 0;

export function safeSlug(s, fallback = 'task') {
  const slug = String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/g, '');
  return slug || fallback;
}

/** push の引数を検査する。許可するのは「harness/<id>-<slug> を同名で送る」ことだけ。 */
export function assertSafePush(cfg, argv) {
  const flags = argv.filter((a) => a.startsWith('-'));
  for (const f of flags) {
    if (/^(--force|-f|--force-with-lease|--force-if-includes|--delete|-d|--mirror|--all|--prune|--tags|--follow-tags|--no-verify|--receive-pack|--exec)(=.*)?$/.test(f)) {
      throw new HarnessError('git', `禁止された push オプション: ${f}`);
    }
  }
  const positional = argv.filter((a) => !a.startsWith('-'));
  const [remote, ...refspecs] = positional;
  if (remote !== cfg.remote) throw new HarnessError('git', `push 先は ${cfg.remote} だけです（指定: ${remote}）`);
  if (refspecs.length !== 1) throw new HarnessError('git', 'push するブランチは 1 つだけです');
  const spec = refspecs[0];
  if (spec.startsWith('+')) throw new HarnessError('git', '強制 push（+refspec）は禁止です');
  const parts = spec.split(':');
  if (parts.length > 2) throw new HarnessError('git', `refspec が不正です: ${spec}`);
  const src = parts[0];
  const dst = (parts[1] ?? parts[0]).replace(/^refs\/heads\//, '');
  if (!src || /^(HEAD|)$/.test(src) && src !== 'HEAD') throw new HarnessError('git', `refspec の送り元が不正です: ${spec}`);
  for (const name of [src === 'HEAD' ? dst : src.replace(/^refs\/heads\//, ''), dst]) {
    if (PROTECTED_BRANCH.test(name)) throw new HarnessError('git', `保護されたブランチへの push は禁止です: ${name}`);
    if (!name.startsWith(cfg.branchPrefix)) throw new HarnessError('git', `push できるのは ${cfg.branchPrefix}* だけです: ${name}`);
    if (/[\s~^:?*[\\]|\.\./.test(name) || name.endsWith('.lock')) throw new HarnessError('git', `ブランチ名が不正です: ${name}`);
  }
  return { remote, src, dst };
}

/** remote の URL から「所有者/リポジトリ」を取り出す。取り出せなければ null。 */
export function repoSlugFromUrl(url) {
  const m = String(url).trim().match(/(?:github\.com[:/])([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/);
  return m ? `${m[1]}/${m[2]}` : null;
}

export function remoteUrl(cfg) {
  const r = git(cfg.repo, ['remote', 'get-url', cfg.remote], { allowFail: true });
  return r.code === 0 ? r.out.trim() : null;
}

/** 基準ブランチがリモートの PR 対象ブランチに取り込まれているか。 */
export function baseIsMerged(cfg, env) {
  const target = `${cfg.remote}/${cfg.prTarget}`;
  return git(cfg.repo, ['merge-base', '--is-ancestor', '--', cfg.baseBranch, target], { allowFail: true, env }).code === 0;
}

/** 基準が取り込み済みなら、最新の PR 対象ブランチから作業を始める。 */
export function baseRef(cfg) {
  return baseIsMerged(cfg) ? `${cfg.remote}/${cfg.prTarget}` : cfg.baseBranch;
}

const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };

/** 作業ツリーを冪等に用意する。クラッシュ後の再実行でも、同じ結果になる。 */
export function ensureWorktree(cfg, task, baseRef) {
  const branch = `${cfg.branchPrefix}${task.id}-${safeSlug(task.slug)}`;
  const dir = path.join(cfg.worktreeRoot, task.id);
  ensureDir(cfg.worktreeRoot);
  const registered = git(cfg.repo, ['worktree', 'list', '--porcelain']).out.split(/\r?\n/)
    .filter((l) => l.startsWith('worktree ')).map((l) => real(l.slice(9)));
  const isRegistered = fs.existsSync(dir) && registered.includes(real(dir));
  if (isRegistered && fs.existsSync(dir)) {
    if (currentBranch(dir) !== branch) throw new HarnessError('git', `作業ツリー ${dir} のブランチが想定と違います`);
    return { branch, dir, baseSha: task.baseSha || git(dir, ['merge-base', 'HEAD', baseRef]).out.trim() };
  }
  if (fs.existsSync(dir)) throw new HarnessError('git', `${dir} が存在しますが、git の作業ツリーではありません。人の確認が必要です`);
  git(cfg.repo, ['worktree', 'prune']);
  if (branchExists(cfg.repo, branch)) git(cfg.repo, ['worktree', 'add', dir, branch]);
  else git(cfg.repo, ['worktree', 'add', '--no-track', '-b', branch, dir, baseRef]);
  return { branch, dir, baseSha: git(dir, ['rev-parse', 'HEAD']).out.trim() };
}

export function removeWorktree(cfg, task) {
  if (!task.worktree) return false;
  const dir = path.resolve(task.worktree);
  if (!real(dir).startsWith(real(cfg.worktreeRoot) + path.sep)) throw new HarnessError('git', `管理外のパスは削除しません: ${dir}`);
  const r = git(cfg.repo, ['worktree', 'remove', '--force', dir], { allowFail: true });
  git(cfg.repo, ['worktree', 'prune'], { allowFail: true });
  return r.code === 0;
}

/** 直前のコミット（仕様コミット）の状態に戻し、未追跡ファイルも消す。作業ツリー（ハーネスが作ったもの）だけが対象。 */
export function resetTo(dir, sha) {
  git(dir, ['reset', '--hard', sha]);
  git(dir, ['clean', '-fdq']);
}

function parseZ(text) { return text.split('\0').filter((s) => s.length); }

/** 基準コミットからの変更ファイル（コミット済み・未コミット・未追跡）。 */
export function changedFiles(dir, sinceSha) {
  const out = new Map();
  const diff = parseZ(git(dir, ['diff', '--name-status', '-z', '--no-renames', sinceSha]).out);
  for (let i = 0; i + 1 < diff.length; i += 2) out.set(toPosix(diff[i + 1]), diff[i][0]);
  for (const f of parseZ(git(dir, ['ls-files', '--others', '--exclude-standard', '-z']).out)) out.set(toPosix(f), 'A');
  return [...out.entries()].map(([file, status]) => ({ file, status })).sort((a, b) => (a.file < b.file ? -1 : 1));
}

/** 追加された行だけを、ファイルごとに返す（未追跡ファイルは全行）。バイナリは binary: true。 */
export function addedLines(dir, sinceSha) {
  const result = new Map();
  const numstat = parseZ(git(dir, ['diff', '--numstat', '-z', '--no-renames', sinceSha]).out);
  const binary = new Set();
  for (const e of numstat) {
    const m = e.match(/^(-|\d+)\t(-|\d+)\t(.*)$/);
    if (m && m[1] === '-' && m[2] === '-') binary.add(toPosix(m[3]));
  }
  const patch = git(dir, ['diff', '--no-color', '--no-renames', '-U0', sinceSha]).out;
  let file = null;
  for (const line of patch.split('\n')) {
    const h = line.match(/^\+\+\+ b\/(.*)$/);
    if (h) { file = toPosix(h[1]); if (!result.has(file)) result.set(file, []); continue; }
    if (line.startsWith('+++ ') || line.startsWith('--- ')) continue;
    if (file && line.startsWith('+')) result.get(file).push(line.slice(1));
  }
  for (const f of parseZ(git(dir, ['ls-files', '--others', '--exclude-standard', '-z']).out)) {
    const abs = path.join(dir, f);
    let st; try { st = fs.lstatSync(abs); } catch { continue; }
    if (!st.isFile()) continue;
    const buf = fs.readFileSync(abs);
    if (buf.includes(0)) { binary.add(toPosix(f)); continue; }
    result.set(toPosix(f), buf.toString('utf8').split(/\r?\n/));
  }
  return { files: result, binary };
}

export function unifiedDiff(dir, sinceSha, maxBytes) {
  let patch = git(dir, ['diff', '--no-color', '--no-renames', sinceSha]).out;
  for (const f of parseZ(git(dir, ['ls-files', '--others', '--exclude-standard', '-z']).out)) {
    const abs = path.join(dir, f);
    let st; try { st = fs.lstatSync(abs); } catch { continue; }
    if (!st.isFile()) continue;
    const buf = fs.readFileSync(abs);
    if (buf.includes(0)) { patch += `\n[binary file added: ${f}]\n`; continue; }
    patch += `\ndiff --git a/${f} b/${f}\nnew file\n--- /dev/null\n+++ b/${f}\n${buf.toString('utf8').split(/\r?\n/).map((l) => `+${l}`).join('\n')}\n`;
  }
  const size = Buffer.byteLength(patch);
  if (size <= maxBytes) return { text: patch, truncated: false, bytes: size };
  return { text: `${Buffer.from(patch).subarray(0, maxBytes).toString('utf8')}\n[…差分が大きいため、ここで切り詰めました（${size} バイト中 ${maxBytes}）]`, truncated: true, bytes: size };
}

/** ハーネスだけが commit する。作者は設定済みの git 識別子のまま、文末に所定のトレーラーを付ける。 */
export function commitAll(dir, subject, body = '') {
  git(dir, ['add', '-A']);
  const staged = git(dir, ['diff', '--cached', '--quiet'], { allowFail: true });
  if (staged.code === 0) return { committed: false, sha: head(dir) };
  const message = `${subject}\n\n${body ? `${body}\n\n` : ''}${COMMIT_TRAILER}\n`;
  git(dir, ['commit', '-q', '-F', '-'], { input: message });
  return { committed: true, sha: head(dir) };
}

export function classifyPushError(text) {
  const t = String(text);
  if (/denied to|Permission to .* denied|returned error: 40[13]|Authentication failed|could not read Username|terminal prompts disabled|Repository not found|write access/i.test(t)) return 'access';
  if (/protected branch|GH006|GH013/i.test(t)) return 'access';
  return 'git';
}

/** 保護された対象への送信を拒否したうえで、タスクのブランチだけを push する。 */
export function pushBranch(cfg, branch, { expectedSha } = {}) {
  const ref = `refs/heads/${branch}`;
  const argv = [cfg.remote, `${branch}:${ref}`];
  assertSafePush(cfg, argv);
  if (expectedSha !== undefined) {
    const local = git(cfg.repo, ['show-ref', '--verify', '--hash', ref], { allowFail: true });
    if (local.code !== 0 || local.out.trim() !== expectedSha) {
      const actual = local.code === 0 ? local.out.trim().slice(0, 12) : '取得不可';
      return { ok: false, kind: 'mismatch', message: `push 前のブランチの SHA が一致しません（実際 ${actual}、期待 ${expectedSha?.slice(0, 12) || 'なし'}）。` };
    }
    // 照合後にブランチが動いても、確認した commit を送る。
    argv[1] = `${expectedSha}:${ref}`;
  }
  const r = git(cfg.repo, ['push', ...argv], { allowFail: true, timeout: 300000 });
  if (r.code !== 0) return { ok: false, kind: classifyPushError(`${r.err}\n${r.out}`), message: `${r.err}${r.out}`.trim().slice(0, 600) };
  if (expectedSha !== undefined) {
    const remote = remoteBranchSha(cfg, branch);
    if (!remote.ok || remote.sha !== expectedSha) {
      const detail = remote.ok ? `実際 ${remote.sha?.slice(0, 12) || 'なし'}、期待 ${expectedSha.slice(0, 12)}` : remote.message;
      return { ok: false, kind: 'mismatch', message: `push は済んでいますが、リモートのブランチの SHA の一致を確認できません（${detail}）。` };
    }
  }
  return { ok: true };
}

export function pmOwnedRegexList(cfg) {
  return { dirs: cfg.pmOwnedDirs.map((d) => `${d.replace(/\/$/, '')}/**`), files: cfg.pmOwnedFiles, free: cfg.pmFreeGlobs };
}

export function isPmOwned(cfg, file) {
  const { dirs, files, free } = pmOwnedRegexList(cfg);
  if (matchesAny(file, free)) return false;
  return matchesAny(file, dirs) || matchesAny(file, files);
}

export function workTreeSha(dir) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-index-'));
  const env = { GIT_INDEX_FILE: path.join(temp, 'index') };
  try {
    git(dir, ['read-tree', 'HEAD'], { env });
    git(dir, ['add', '-A'], { env });
    return git(dir, ['write-tree'], { env }).out.trim();
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

export const headTreeSha = (dir) => git(dir, ['rev-parse', 'HEAD^{tree}']).out.trim();

export function remoteBranchSha(cfg, branch) {
  const ref = `refs/heads/${branch}`;
  const r = git(cfg.repo, ['ls-remote', '--', cfg.remote, ref], { allowFail: true });
  if (r.code !== 0) return { ok: false, message: `git ls-remote が失敗しました（終了コード ${r.code ?? '不明'}）。` };
  const match = r.out.split(/\r?\n/).find((line) => line.endsWith(`\t${ref}`));
  return { ok: true, sha: match?.split('\t')[0] ?? null };
}
