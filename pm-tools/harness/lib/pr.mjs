// Pull Request の提出。許可するのは「harness/* ブランチの push」と「PR の作成・状態の読み取り」だけ。
// 承認・マージ・ブランチ保護の変更・force push は、この関数群に存在しない（呼ぶ手段が無い）。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as G from './git.mjs';
import { runClaude } from './agents.mjs';
import { bullets, loadPrompt } from './context.mjs';
import { scanAddedLines } from './gates.mjs';
import { block, transition } from './machine.mjs';
import { resolveExe } from './proc.mjs';
import * as S from './schemas.mjs';
import { HarnessError, atomicWriteFile, ensureDir, fillTemplate, findLeaks, nowIso } from './util.mjs';

export const PR_FOOTER = '🤖 Generated with [Claude Code](https://claude.com/claude-code)';
export { baseIsMerged } from './git.mjs';

export function resolveGh(cfg) {
  if (cfg.ghCmd) return cfg.ghCmd;
  const exe = resolveExe('gh');
  return exe ? { cmd: exe, args: [] } : null;
}

/** gh の呼び出し。使える操作は 4 つだけ。トークンは HARNESS_GITHUB_TOKEN（CEO が明示的に渡したもの）だけを使う。 */
export function ghRun(cfg, verb, p = {}) {
  const spec = resolveGh(cfg);
  if (!spec) return { ok: false, reason: 'no-gh', out: 'gh コマンドがありません' };
  const argv = {
    'auth-status': () => ['auth', 'status', '-h', 'github.com'],
    'pr-create': () => ['pr', 'create', '--repo', p.slug, '--base', p.base, '--head', p.head, '--title', p.title, '--body-file', p.bodyFile],
    'pr-view': () => ['pr', 'view', p.url, '--json', 'state,mergedAt,url,headRefOid'],
    'pr-list': () => ['pr', 'list', '--repo', p.slug, '--head', p.head, '--state', 'all', '--json', 'url,state,mergedAt'],
  }[verb];
  if (!argv) throw new HarnessError('unknown', `許可されていない gh の操作です: ${verb}`);
  const env = { ...process.env };
  for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) delete env[k];
  if (process.env.HARNESS_GITHUB_TOKEN) env.GH_TOKEN = process.env.HARNESS_GITHUB_TOKEN;
  Object.assign(env, { GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' });
  const r = spawnSync(spec.cmd, [...spec.args, ...argv()], { encoding: 'utf8', timeout: 120000, windowsHide: true, env });
  return { ok: r.status === 0, code: r.status, out: `${r.stdout || ''}${r.stderr || ''}`.trim(), stdout: (r.stdout || '').trim() };
}

export function ghAuthed(cfg) { return ghRun(cfg, 'auth-status').ok; }

export function repoSlug(cfg) {
  return cfg.repoSlug || G.repoSlugFromUrl(G.remoteUrl(cfg) || '');
}

export function compareUrl(cfg, slug, branch) {
  return `https://github.com/${slug}/compare/${cfg.prTarget}...${branch}?expand=1`;
}

const PREFIX = { feature: 'feat', quality: 'fix', a11y: 'feat', perf: 'perf', tech: 'refactor', dx: 'chore', docs: 'docs' };

function renderDecision(d, i) {
  return [`**${i + 1}. ${d.chosen}**`, '',
    `| 項目 | 内容 |`, `| --- | --- |`,
    `| 現状の問題 | ${d.problem} |`, `| 検討した選択肢 | ${(d.options || []).join(' / ')} |`, `| 採用した方式 | ${d.chosen} |`,
    `| 採用理由 | ${d.why} |`, `| 採用しなかった方式と理由 | ${d.rejected} |`, `| 想定されるデメリット | ${d.downsides} |`, `| 改善効果の検証方法 | ${d.verification} |`].join('\n');
}

/** PR 本文。ゲートの実測値と PM レビューは、AI の文章ではなく、記録から決定的に書く。 */
export function composePrBody(task, ai, { dependsNote = '' } = {}) {
  const g = task.gate || {};
  const rv = task.review?.final || {};
  const unit = g.unit ? `${g.unit.pass}/${g.unit.total} 件成功` : '未実行';
  const e2e = g.e2e ? (g.e2e.skipped ? '**未実行**（実行しない設定のため、ブラウザでの検証はしていません）' : `${g.e2e.scenarios} シナリオ成功`) : '**未実行**（未検証）';
  const revs = task.revisions || [];
  const decisions = (task.spec?.decisions || []).length ? task.spec.decisions.map(renderDecision).join('\n\n') : ai.decisions;
  const findings = (rv.findings || []).filter((f) => f.severity !== 'nit');
  return [
    '## 概要', ai.overview, '',
    '## 背景・課題', ai.background, '',
    '## ユーザーへの価値', ai.userValue, '',
    '## 実装内容', ai.implementation, '',
    '## 技術的な意思決定', decisions, '',
    '## Before / After', '| | 内容 |', '| --- | --- |', `| Before | ${ai.before} |`, `| After | ${ai.after} |`, '',
    '## テスト結果',
    'ハーネスが PR 作成の直前に、このブランチで **実際に実行した** 結果です（開発者の報告ではありません）。', '',
    `- ユニットテスト（\`node --test\`、PM の受け入れテストを含む）: ${unit}`,
    `- ブラウザでの e2e（headless Chrome/Edge）: ${e2e}`,
    `- 変更範囲・内容の検査（PM 所有ファイルの不変、禁止パターン、機密・個人情報）: ${g.checks?.filter((c) => ['scope', 'content', 'git-state', 'size'].includes(c.name)).every((c) => c.ok) ? '合格' : '要確認'}`,
    `- 変更ファイル: ${(g.changed || []).join(', ') || '（記録なし）'}`, '',
    '## PMレビュー結果',
    `- 判定: **${rv.verdict || '未実施'}**（Claude による内部の品質レビューです。GitHub 上の正式な承認ではありません）`,
    `- 総評: ${rv.summary || '—'}`,
    `- 差し戻し: ${revs.length} 回${revs.length ? `（${revs.map((r) => `第${r.n}回 ${r.source}: ${(r.rootCause || r.failure).replace(/\s+/g, ' ').slice(0, 120)}`).join(' / ')}）` : ''}`,
    ...(findings.length ? ['- 残った指摘:', ...findings.map((f) => `  - [${f.severity}] ${f.file}: ${f.issue}`)] : ['- 残った重大な指摘: なし']),
    ...(rv.prNotes ? [`- 注意点: ${rv.prNotes}`] : []), '',
    '## リスク・影響範囲', ai.risks, ...(dependsNote ? ['', dependsNote] : []), '',
    '## CEOへの確認事項', ai.ceoQuestions, '',
    `タスク: ${task.id} / ブランチ: \`${task.branch}\``, '', PR_FOOTER, '',
  ].join('\n');
}

export function prTitle(task, ai) {
  return `${ai.title}`.slice(0, 70);
}

async function buildText(ctx, task, dependsNote) {
  const { cfg, store } = ctx;
  if (task.pr?.text) {
    // 基準が取り込まれた後の再試行でも、保存済みの本文から依存関係の説明を更新する。
    const { body, ...text } = task.pr.text;
    const note = dependsNote ? `\n\n${dependsNote}` : '';
    return { ...text, body: body.replace(
      /(?:\n\n\*\*依存関係\*\*: このブランチは [^\n]*)?\n\n## CEOへの確認事項\n/,
      () => `${note}\n\n## CEOへの確認事項\n`,
    ) };
  }
  const changed = G.changedFiles(task.worktree, task.baseSha);
  const diff = G.unifiedDiff(task.worktree, task.baseSha, 24 * 1024);
  const prompt = fillTemplate(loadPrompt('pr'), {
    taskId: task.id, title: task.title, proposal: JSON.stringify({ problem: task.proposal.problem, userStory: task.proposal.userStory, valueHypothesis: task.proposal.valueHypothesis }),
    spec: (task.spec?.summary || '').slice(0, 1500), changedFiles: bullets(changed.map((c) => c.file)), diff: diff.text,
    decisions: (task.spec?.decisions || []).length ? JSON.stringify(task.spec.decisions) : '（記録なし）',
    reviewSummary: task.review?.final?.summary || '—', revisionSummary: (task.revisions || []).map((r) => `第${r.n}回(${r.source})`).join(', ') || '差し戻しなし',
    measurements: task.measurements ? JSON.stringify(task.measurements) : '（測定なし）',
  });
  const res = await runClaude(ctx, {
    stage: 'pr', taskId: task.id, label: `pr-text-${(task.prTextCalls = (task.prTextCalls || 0) + 1)}`, cwd: store.runDir(task.id), prompt, tools: '',
    schema: S.PR_SCHEMA, effort: cfg.effort.plan, timeoutMin: cfg.timeoutsMin.pr,
  });
  const ai = res.data;
  const body = composePrBody(task, ai, { dependsNote });
  return { title: prTitle(task, ai), body, ceoSummaryKo: ai.ceoSummaryKo };
}

/**
 * APPROVED / PR_PENDING の PR を前に進める。副作用は、commit（作業ツリー内）→ push（harness/* だけ）→ PR 作成。
 * 権限が無いときは壊さず PR_PENDING に留まり、ブランチと PR 文を残す。
 */
export async function prStage(ctx, task) {
  const { cfg, store, state } = ctx;
  const slug = repoSlug(cfg);
  if (!slug || !cfg.allowedRepos.includes(slug)) {
    block(task, 'access', `対象リポジトリが許可リストにありません（${slug || '不明'}）。許可リスト: ${cfg.allowedRepos.join(', ')}`, task.stage);
    store.save(state);
    return { done: false, blocked: true };
  }
  if (!task.branch || !task.branch.startsWith(cfg.branchPrefix)) {
    block(task, 'git', `ブランチ名が不正です: ${task.branch}`, task.stage);
    store.save(state);
    return { done: false, blocked: true };
  }
  if (task.review?.final?.verdict !== 'APPROVED' || !task.gate?.passed) {
    block(task, 'unknown', '検収・ゲートを通過していないタスクは PR にできません', task.stage);
    store.save(state);
    return { done: false, blocked: true };
  }
  task.pr = task.pr || { attempts: 0 };

  // 1. 実装を commit（ハーネスだけが commit する）。冪等。
  const kind = PREFIX[task.kind] || 'feat';
  const c = G.commitAll(task.worktree, `${kind}: ${task.title}`, `タスク: ${task.id}\n指示書: ${task.spec.file}\n検収: PM 兼 CTO（Claude）が APPROVED。開発者: Codex。`);
  task.headSha = c.sha;
  const tree = G.headTreeSha(task.worktree);
  let mismatch;
  if (!task.reviewedTree) mismatch = '検収時の tree の記録がありません';
  else if (tree !== task.reviewedTree) mismatch = `tree は ${tree.slice(0, 12)}、検収時は ${task.reviewedTree.slice(0, 12)}`;
  else if (task.baseSha !== task.reviewedBase) mismatch = `基準は ${task.baseSha?.slice(0, 12) || 'なし'}、検収時は ${task.reviewedBase?.slice(0, 12) || 'なし'}`;
  else if (G.git(task.worktree, ['status', '--porcelain', '--untracked-files=normal']).out.trim()) mismatch = 'commit 後に未 commit の変更があります';
  if (mismatch) {
    block(task, 'git', `検収した内容と、push しようとしている内容が一致しません（${mismatch}）。検収をやり直す必要があります`, 'IMPLEMENTED');
    store.save(state);
    return { done: false, blocked: true };
  }

  // 2. 公開前の最終検査（全差分。tests/docs も含む）
  const problems = scanAddedLines(cfg, G.addedLines(task.worktree, task.baseSha)).filter((p) => p.kind === 'leak');
  if (problems.length) {
    block(task, 'secret', `公開前の検査で機密・個人情報らしきものを検出: ${problems.map((p) => `${p.file}:${p.name}`).join(', ')}`, task.stage);
    store.save(state);
    return { done: false, blocked: true };
  }

  const merged = G.baseIsMerged(cfg);
  const dependsNote = merged ? '' : `**依存関係**: このブランチは \`${cfg.baseBranch}\` を基準にしています。\`${cfg.prTarget}\` に基準側の変更が取り込まれるまでは、この PR にもその変更が表示されます。`;
  const text = await buildText(ctx, task, dependsNote);
  const leaks = findLeaks(`${text.title}\n${text.body}`);
  if (leaks.length) throw new HarnessError('secret', `PR 文に機密・個人情報らしきものが含まれています: ${leaks.map((l) => l.name).join(', ')}`);
  task.pr.text = text;
  store.save(state);

  const promptFile = path.join(ensureDir(store.prsDir), `${task.id}.md`);
  const writeLocal = (extra) => atomicWriteFile(promptFile, `# ${task.pr.text.title}\n\n${extra}\n\n---\n\n${task.pr.text.body}`);
  task.pr.file = promptFile;
  task.pr.attempts += 1;
  task.pr.checkedAt = nowIso();
  task.pr.compareUrl = compareUrl(cfg, slug, task.branch);

  const pending = (reason, detail) => {
    task.pr.reason = reason; task.pr.detail = detail;
    writeLocal(`状態: **PR 未作成**（${reason}）\n\n${detail}\n\nブランチ: \`${task.branch}\`\n比較ページ: ${task.pr.compareUrl}`);
    if (task.stage !== 'PR_PENDING') transition(task, 'PR_PENDING', `${reason}: ${detail.slice(0, 160)}`);
    store.event('pr-pending', { task: task.id, reason });
    store.save(state);
    return { done: false, pending: true, reason };
  };

  // 3. 基準側の変更が PR に混ざらないよう、取り込みを待つ。
  if (!merged && !cfg.allowStackedPr) return pending('base-unmerged', `基準ブランチ ${cfg.baseBranch} がまだ ${cfg.remote}/${cfg.prTarget} に取り込まれていません。取り込まれるまで待ちます。`);

  const { authorize } = await import('./approvals.mjs');
  const pushAuth = authorize(cfg, store, { operation: 'push', repo: slug, branch: task.branch, sha: task.headSha });
  if (!pushAuth.ok) return pending('approval-required', `外部への送信（push）の承認がありません: ${pushAuth.reason}`);
  // 4. push（harness/* のみ。保護ブランチ・force は assertSafePush が拒否）
  const push = G.pushBranch(cfg, task.branch, { expectedSha: task.headSha });
  if (push.kind === 'mismatch') {
    block(task, 'git', push.message, 'APPROVED');
    store.save(state);
    return { done: false, blocked: true };
  }
  if (!push.ok) return pending(push.kind === 'access' ? 'access' : 'push-failed', `push に失敗しました: ${push.message}`);
  task.pr.pushedAt = nowIso();

  // 5. PR 作成。gh が github.com にログインしていなければ、ここまで（ブランチは push 済み）
  if (!ghAuthed(cfg)) return pending('no-gh-auth', 'ブランチは push しましたが、gh が github.com にログインしていないため PR を作成できません。`gh auth login -h github.com` を実行するか、環境変数 HARNESS_GITHUB_TOKEN に PR 作成権限のあるトークンを設定してください。');
  const existing = ghRun(cfg, 'pr-list', { slug, head: task.branch });
  let url = null;
  if (existing.ok) { try { url = JSON.parse(existing.stdout || '[]')[0]?.url || null; } catch { /* 無視 */ } }
  if (!url) {
    const prAuth = authorize(cfg, store, { operation: 'pr-create', repo: slug, branch: task.branch, sha: task.headSha });
    if (!prAuth.ok) return pending('approval-required', `外部への送信（PR 作成）の承認がありません: ${prAuth.reason}`);
    const bodyFile = path.join(store.runDir(task.id), 'pr-body.md');
    fs.writeFileSync(bodyFile, task.pr.text.body);
    const r = ghRun(cfg, 'pr-create', { slug, base: cfg.prTarget, head: task.branch, title: task.pr.text.title, bodyFile });
    if (!r.ok) return pending('pr-create-failed', `gh pr create が失敗しました: ${r.out.slice(0, 400)}`);
    url = (r.out.match(/https:\/\/github\.com\/[^\s]+\/pull\/\d+/) || [])[0] || null;
    if (!url) return pending('pr-create-failed', `PR の URL を読み取れませんでした: ${r.out.slice(0, 300)}`);
  }
  const view = ghRun(cfg, 'pr-view', { url });
  let headRefOid;
  if (view.ok) { try { headRefOid = JSON.parse(view.stdout)?.headRefOid; } catch { /* 確認を再試行する */ } }
  if (typeof headRefOid !== 'string' || !headRefOid) return pending('pr-verify-failed', `作成済みの PR ${url} の head を読み取れませんでした。`);
  if (headRefOid !== task.headSha) {
    block(task, 'git', `PR の head と、検収した commit が一致しません（実際 ${headRefOid.slice(0, 12)}、期待 ${task.headSha.slice(0, 12)}）。`, 'APPROVED');
    store.save(state);
    return { done: false, blocked: true };
  }
  task.pr.url = url; task.pr.reason = null; task.pr.detail = null;
  writeLocal(`状態: **PR 作成済み** ${url}`);
  transition(task, 'PR_OPEN', `PR 作成: ${url}`);
  store.event('pr-open', { task: task.id, url });
  store.save(state);
  return { done: true, url };
}

/** PR_OPEN の PR が Merge / Close されたかを確認する。gh が使えないときは何もしない。 */
export function pollPr(ctx, task) {
  const { cfg, store, state } = ctx;
  task.pr.checkedAt = nowIso();
  if (!task.pr.url || !ghAuthed(cfg)) { store.save(state); return { changed: false }; }
  const r = ghRun(cfg, 'pr-view', { url: task.pr.url });
  if (!r.ok) { store.save(state); return { changed: false }; }
  let j = null; try { j = JSON.parse(r.stdout); } catch { /* 無視 */ }
  if (!j) return { changed: false };
  if (j.mergedAt) { transition(task, 'MERGED', 'CEO が Merge'); state.planRequested = true; }
  else if (j.state === 'CLOSED') transition(task, 'CLOSED', 'Merge されずに Close');
  else { store.save(state); return { changed: false }; }
  store.event('pr-closed', { task: task.id, state: task.stage });
  store.save(state);
  return { changed: true, stage: task.stage };
}
