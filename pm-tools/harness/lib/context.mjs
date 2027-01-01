// AI に渡す文脈の収集。決定的（AI を使わない）。リポジトリの「基準ブランチ」の内容だけを読む。
import fs from 'node:fs';
import path from 'node:path';
import * as G from './git.mjs';
import { HARNESS_DIR } from './config.mjs';
import { toPosix } from './util.mjs';

export const loadPrompt = (name) => fs.readFileSync(path.join(HARNESS_DIR, 'prompts', `${name}.md`), 'utf8');

export function showAt(cfg, ref, file) {
  const r = G.git(cfg.repo, ['show', `${ref}:${file}`], { allowFail: true });
  return r.code === 0 ? r.out : '';
}

export function listFilesAt(cfg, ref) {
  const r = G.git(cfg.repo, ['ls-tree', '-r', '--name-only', '-z', ref]);
  return r.out.split('\0').filter(Boolean).map(toPosix);
}

const clip = (s, n) => (s.length <= n ? s : `${s.slice(0, n)}\n…（以下省略）`);

export function bullets(items, empty = '（なし）') {
  return items.length ? items.map((s) => `- ${s}`).join('\n') : empty;
}

const ACTIVE = new Set(['SPECCING', 'SPEC_READY', 'IMPLEMENTING', 'IMPLEMENTED', 'GATING', 'REVIEWING', 'REVISION_REQUIRED', 'REVISING', 'APPROVED', 'PR_PENDING', 'PR_OPEN']);

export function taskOneLine(t) {
  return `${t.id} [${t.stage}] ${t.title}（${t.kind}/${t.size}）`;
}

/** 実装中・PR 待ち・PR 中のタスクが触るファイル（衝突を避けるため）。 */
export function occupiedFiles(state, exceptId) {
  const set = new Set();
  for (const t of Object.values(state.tasks)) {
    if (t.id === exceptId || !ACTIVE.has(t.stage)) continue;
    for (const f of t.allowedFiles?.length ? t.allowedFiles : t.proposal?.touches || []) set.add(f);
  }
  return [...set];
}

export function planContext(cfg, state, maxProposals) {
  const ref = G.baseRef(cfg);
  const readme = clip(showAt(cfg, ref, 'README.md'), 3500);
  const agents = clip(showAt(cfg, ref, 'AGENTS.md'), 3500);
  const specText = showAt(cfg, ref, 'docs/SPEC.md');
  const outline = specText.split('\n').filter((l) => /^#{1,3}\s/.test(l)).slice(0, 60).join('\n');
  const files = listFilesAt(cfg, ref);
  const testFiles = files.filter((f) => f.startsWith('tests/'));
  const byDir = {};
  for (const f of testFiles) { const d = f.split('/').slice(0, 2).join('/'); byDir[d] = (byDir[d] || 0) + 1; }
  const tasks = Object.values(state.tasks);
  const live = tasks.filter((t) => ACTIVE.has(t.stage) || t.stage === 'BACKLOG');
  const past = tasks.filter((t) => ['MERGED', 'CLOSED', 'BLOCKED'].includes(t.stage));
  return {
    product: readme,
    constraints: `${agents}\n\n【ハーネスからの追加の制約】\n- 新しい src ファイルは追加しない（既存の静的テストが src のファイル一覧を固定している）。\n- 既存の PM 所有テスト（tests/ 直下の *.test.js など）は変更しない。追加だけで足りる企画にする。`,
    specOutline: clip(outline, 2500),
    fileList: files.filter((f) => !f.startsWith('tests/fixtures/')).join('\n'),
    testSummary: Object.entries(byDir).map(([d, n]) => `${d}: ${n} ファイル`).join(' / ') || '（なし）',
    backlog: bullets(live.map((t) => `${taskOneLine(t)} — 触る: ${(t.allowedFiles?.length ? t.allowedFiles : t.proposal?.touches || []).join(', ')}`)),
    history: bullets(past.map((t) => `${t.id} [${t.stage}] ${t.title}${t.blocked ? ` — ${t.blocked.kind}: ${t.blocked.reason}` : ''}`)),
    gitLog: G.git(cfg.repo, ['log', '--oneline', '-15', ref]).out.trim(),
    maxProposals,
    allowedRoots: cfg.allowedRoots.join(', '),
    openPrFiles: occupiedFiles(state).join(', ') || '（なし）',
  };
}

export function baseFileSet(cfg) {
  return new Set(listFilesAt(cfg, G.baseRef(cfg)));
}
