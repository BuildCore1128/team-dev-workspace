// 統合テスト。本物の git・ファイル・プロセスを使い、AI だけを偽物に差し替えて、tick を最後まで通す。
//   node --test pm-tools/harness/selftest/integration.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tick } from '../lib/tick.mjs';
import { baseIsMerged, composePrBody } from '../lib/pr.mjs';
import { baseRef, git as gitIn } from '../lib/git.mjs';
import {
  FAKE_SK, GREET_POLITE, GREET_TEST, GREET_V1, GREET_WRONG, P_GREET, P_SHOUT, RUN_MJS, SHOUT_TEST, SHOUT_TRIM, happyScenario, isAlive, makeWorld, proposal, sleep, waitExit, waitFor,
} from './fixture.mjs';
import { addManualTask } from '../lib/stages.mjs';
import { makeCtx } from '../lib/tick.mjs';
import { findLeaks, readJsonl } from '../lib/util.mjs';

process.env.HARNESS_NO_ENV_FILE = '1';

const NO_GH = { gh: { authed: false } };
const BAD_TEST = "const test = require('node:test');\ntest('placeholder', () => { throw new Error('red'); });\n";

async function run(world, opts) { return tick(world.cfg, world.store, opts); }
const stageOf = (world, id) => world.state().tasks[id].stage;
const kinds = (summary) => summary.actions.map((a) => `${a.kind}${a.task ? `:${a.task}` : ''}`);
const withWorld = (name, fn, worldOpts) => test(name, async () => {
  const world = makeWorld(worldOpts);
  try { await fn(world); } finally { world.cleanup(); }
});

// ================================================================== 本題: 2 件を連続して自動実行できるか

withWorld('2 件のタスクを、人の入力なしで 1 回の tick で、企画から PR（保留）まで連続して自動実行する', async (w) => {
  const s = await run(w);
  const st = w.state();
  assert.equal(s.status, 'ok', JSON.stringify(s));
  // 1 日の上限（既定 3）の範囲で、2 件とも最後まで進む
  assert.deepEqual(kinds(s).filter((k) => k.startsWith('plan')), ['plan']);
  for (const id of ['H-0001', 'H-0002']) {
    const t = st.tasks[id];
    assert.equal(t.stage, 'PR_PENDING', `${id}: ${t.stage} ${JSON.stringify(t.blocked)}`); // origin に push できる世界だが gh が未ログイン…下で確認
    assert.equal(t.revisions.length, 0);
    assert.ok(t.gate.passed && t.review.final.verdict === 'APPROVED');
  }
  // 両方とも、AI を呼んだ順序: plan → (spec → implement → gate → review → pr) × 2
  const order = w.calls().map((c) => `${c.tool}:${c.stage}`).filter((x) => !x.startsWith('gh:'));
  assert.equal(order.filter((x) => x === 'claude:plan').length, 1);
  assert.equal(order.filter((x) => x === 'claude:spec').length, 2);
  assert.equal(order.filter((x) => x === 'codex:implement').length, 2);
  assert.equal(order.filter((x) => x === 'claude:review').length, 2);
  assert.equal(order.filter((x) => x === 'claude:pr').length, 2);
}, { scenario: happyScenario({ gh: { authed: false } }) });

withWorld('gh が使える世界では、2 件とも PR_OPEN になり、PR の URL が記録される。push されるのは harness/* だけ', async (w) => {
  const s = await run(w);
  const st = w.state();
  assert.equal(s.status, 'ok');
  const t1 = st.tasks['H-0001']; const t2 = st.tasks['H-0002'];
  assert.equal(t1.stage, 'PR_OPEN'); assert.equal(t2.stage, 'PR_OPEN');
  assert.match(t1.pr.url, /\/pull\/1$/); assert.match(t2.pr.url, /\/pull\/2$/);
  const branches = w.originBranches();
  assert.deepEqual(branches.sort(), ['harness/H-0001-polite-greeting', 'harness/H-0002-shout-trim', 'main']);
  // main は 1 コミットのまま（直接 push していない）
  assert.equal(gitIn(w.origin, ['rev-list', '--count', 'main']).out.trim(), '1');
  // ブランチの内容: 指示書コミット + 実装コミット、トレーラー付き、PM 所有ファイルは指示書とテストだけが増えた
  const log = gitIn(w.origin, ['log', '--format=%B%x00', 'main..harness/H-0001-polite-greeting']).out.split('\0').filter((x) => x.trim());
  assert.equal(log.length, 2);
  for (const m of log) assert.ok(m.includes('Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>'));
  const files = gitIn(w.origin, ['diff', '--name-only', 'main...harness/H-0001-polite-greeting']).out.trim().split('\n').sort();
  assert.deepEqual(files, ['docs/specs/H-0001.md', 'src/greet.js', 'tests/tasks/H-0001/greet.test.js']);
  // PR 本文は日本語の 10 見出しで、実測のテスト結果が入る
  const body = fs.readFileSync(path.join(w.store.prsDir, 'H-0001.md'), 'utf8');
  for (const h of ['概要', '背景・課題', 'ユーザーへの価値', '実装内容', '技術的な意思決定', 'Before / After', 'テスト結果', 'PMレビュー結果', 'リスク・影響範囲', 'CEOへの確認事項']) assert.ok(body.includes(`## ${h}`), h);
  assert.match(body, /ユニットテスト.*: \d+\/\d+ 件成功/);
  assert.deepEqual(findLeaks(body), []);
  // gh が許可されない操作を一度も受けていない
  const verbs = new Set(w.callsOf('gh').map((c) => c.verb));
  assert.deepEqual([...verbs].sort(), ['auth status', 'pr create', 'pr list', 'pr view']);
});

withWorld('2 回目の tick は何もしない（冪等）。AI を 1 回も呼ばず、状態も変わらない', async (w) => {
  await run(w);
  const before = JSON.stringify(w.state().tasks);
  const calls = w.calls().length;
  const s2 = await run(w);
  assert.equal(s2.status, 'ok');
  assert.deepEqual(s2.actions, []);
  assert.equal(w.calls().length, calls, 'AI も gh も呼ばない');
  assert.equal(JSON.stringify(w.state().tasks), before);
});

// ================================================================== 上限・予算

withWorld('1 日の着手上限を超えない（3 件の企画があっても 2 件で止まる設定にできる）', async (w) => {
  const sc = happyScenario();
  sc.plan.proposals.push(proposal({ title: '三つ目の企画です', slug: 'third-one', touches: ['src/third.js'] }));
  // third.js は存在しない → 企画の検証で却下される（新しい src ファイルは追加できない）
  w.setScenario(sc);
  await run(w);
  assert.equal(Object.keys(w.state().tasks).length, 2, '新しい src ファイルを要求する企画は却下される');
  assert.ok(w.store.ledgerRows().length > 0);
}, { config: { limits: { maxTasksStartedPerDay: 3 } } });

withWorld('着手上限 1: 2 件目は着手せず、理由が throttled に出る。翌日の扱いは別（ここでは着手しない）', async (w) => {
  const s = await run(w);
  assert.equal(stageOf(w, 'H-0001'), 'PR_PENDING');
  assert.equal(stageOf(w, 'H-0002'), 'BACKLOG');
  assert.ok(s.throttled.some((t) => /今日の上限/.test(t)), JSON.stringify(s.throttled));
  assert.equal(w.callsOf('claude', 'spec').length, 1);
}, { config: { limits: { maxTasksStartedPerDay: 1, maxOpenPrs: 5 } }, scenario: happyScenario({ gh: { authed: false } }) });

withWorld('未 Merge の PR が上限に達したら、新しいタスクを始めない', async (w) => {
  const s = await run(w);
  assert.equal(stageOf(w, 'H-0001'), 'PR_OPEN');
  assert.equal(stageOf(w, 'H-0002'), 'BACKLOG');
  assert.ok(s.throttled.some((t) => /未 Merge の PR が上限/.test(t)), JSON.stringify(s.throttled));
}, { config: { limits: { maxOpenPrs: 1 } } });

withWorld('Claude の 1 日の金額上限に達したら、AI を呼ばず throttled で終わる。Codex 側は止まらない', async (w) => {
  w.store.ledgerAppend({ tool: 'claude', ok: true, costUsd: 100 });
  const s = await run(w);
  assert.equal(w.callsOf('claude').length, 0, 'Claude を 1 回も呼ばない');
  assert.deepEqual(s.actions, []);
  assert.ok(s.throttled.length >= 1);
  assert.equal(Object.keys(w.state().tasks).length, 0);
});

withWorld('Codex の 1 日の呼び出し上限: 実装を始めず、タスクは SPEC_READY のまま残り、翌日以降に再開できる', async (w) => {
  const s = await run(w);
  assert.equal(stageOf(w, 'H-0001'), 'SPEC_READY');
  assert.equal(w.callsOf('codex').length, 0);
  assert.ok(s.throttled.some((t) => /Codex/.test(t)));
}, { config: { limits: { codexCallsPerDay: 0, maxTasksStartedPerDay: 1 } } });

// ================================================================== 失敗 → 修正 → 再検収

withWorld('実装が間違っていたら、ゲートで差し戻し、PM が修正指示を書き、Codex が直し、再検収を通る（3 回の上限の範囲）', async (w) => {
  w.setScenario(happyScenario({ ...NO_GH,
    plan: { proposals: [P_GREET()] },
    codex: { 'H-0001': [{ writes: { 'src/greet.js': GREET_WRONG } }, { writes: { 'src/greet.js': GREET_POLITE } }] },
  }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'PR_PENDING');
  assert.equal(t.revisions.length, 1);
  assert.equal(t.revisions[0].source, 'gate');
  assert.match(t.revisions[0].failure, /unit/);
  assert.match(t.revisions[0].brief, /^FAKE-BRIEF/);
  // 修正の依頼には、PM の修正指示書が実際に渡っている
  const second = w.callsOf('codex', 'revise-1')[0];
  assert.ok(second && second.prompt.includes('FAKE-BRIEF'), '2 回目の Codex 呼び出しに修正指示が入っている');
  assert.ok(second.prompt.includes('今回の修正指示'));
});

withWorld('直らない実装: 毎回違う間違いを返しても、再試行の上限（3 回）で BLOCKED(gate-failed) になり、無限に修正を繰り返さない', async (w) => {
  // 毎回違う（が、どれも間違っている）実装。差分が同一なら別の機能（何も変えなかった）で止まるので、ここでは変え続ける
  const wrongN = (n) => ({ writes: { 'src/greet.js': `${GREET_WRONG}// 試行 ${n}\n` } });
  w.setScenario(happyScenario({ ...NO_GH, plan: { proposals: [P_GREET()] }, codex: { 'H-0001': [wrongN(0), wrongN(1), wrongN(2), wrongN(3)] } }));
  const s = await run(w);
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'BLOCKED');
  assert.equal(t.blocked.kind, 'gate-failed');
  assert.equal(t.revisions.length, 3);
  assert.equal(w.callsOf('codex').length, 4, '初回 + 修正 3 回');
  assert.equal(w.callsOf('claude', 'review').length, 0, 'ゲートを通らない実装は、AI レビューに回らない');
  assert.equal(w.callsOf('claude', 'brief').length, 3, '修正指示書は 3 回書かれる（4 回目は書かない）');
  assert.notEqual(s.status, 'error');
});

withWorld('AI レビューが REVISION_REQUIRED を出したら、指摘が修正指示に入り、直したあと APPROVED になる', async (w) => {
  w.setScenario(happyScenario({ ...NO_GH,
    plan: { proposals: [P_GREET()] },
    review: { default: [{ verdict: 'REVISION_REQUIRED', summary: '丁寧語の判定が緩い', findings: [{ severity: 'major', file: 'src/greet.js', issue: '空文字を考慮していない', fix: '空文字なら Hello, と返さない' }] }, { verdict: 'APPROVED' }] },
    codex: { 'H-0001': [{ writes: { 'src/greet.js': GREET_POLITE } }, { writes: { 'src/greet.js': `${GREET_POLITE}// 空文字の扱いを追加\n` } }] },
  }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'PR_PENDING');
  assert.equal(t.revisions.length, 1);
  assert.equal(t.revisions[0].source, 'review');
  assert.match(t.revisions[0].failure, /空文字を考慮していない/);
  assert.equal(w.callsOf('claude', 'review').length, 2);
});

withWorld('AI レビューが「APPROVED」と書いても、重大な指摘や未達の観点があれば、コードが差し戻しに直す', async (w) => {
  w.setScenario(happyScenario({ ...NO_GH,
    plan: { proposals: [P_GREET()] },
    codex: { 'H-0001': [{ writes: { 'src/greet.js': GREET_POLITE } }, { writes: { 'src/greet.js': `${GREET_POLITE}// 分かりやすくした\n` } }] },
    review: { default: [{ verdict: 'APPROVED', checklistFail: ['usability'], findings: [{ severity: 'major', file: 'src/greet.js', issue: '分かりにくい', fix: '直す' }] }, { verdict: 'APPROVED' }] },
  }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  assert.equal(t.revisions[0].source, 'review', '矛盾した APPROVED は、最初に差し戻しになった');
  assert.ok(t.revisions.length >= 1);
  assert.match(t.revisions[0].failure, /未達の観点|重大な指摘/);
});

withWorld('レビューが「指示書・テストの誤り」と判定したら、修正ループに入らず BLOCKED(spec-invalid)', async (w) => {
  w.setScenario(happyScenario({ plan: { proposals: [P_GREET()] }, review: { default: [{ verdict: 'REVISION_REQUIRED', fault: 'spec-or-tests', summary: 'テストが仕様と食い違う' }] } }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'BLOCKED'); assert.equal(t.blocked.kind, 'spec-invalid');
  assert.equal(w.callsOf('codex').length, 1);
});

// ================================================================== 故障注入（開発者が悪いことをしたとき）

withWorld('故障注入: PM 所有のテストを書き換えると、元に戻され、差し戻される。最終的に正しい実装だけが残る', async (w) => {
  w.setScenario(happyScenario({ ...NO_GH,
    plan: { proposals: [P_GREET()] },
    codex: { 'H-0001': [{ writes: { 'src/greet.js': GREET_POLITE, 'tests/base.test.js': "const test=require('node:test');test('x',()=>{});\n", 'docs/SPEC.md': '# 書き換え\n', 'package.json': '{}\n' } }, { writes: { 'src/greet.js': GREET_POLITE } }] },
  }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  assert.equal(t.revisions.length, 1);
  assert.match(t.revisions[0].failure, /scope/);
  assert.match(t.revisions[0].failure, /tests\/base\.test\.js/);
  assert.equal(t.stage, 'PR_PENDING');
  // 最終的なブランチに、書き換えは残っていない
  const wt = t.worktree;
  assert.equal(fs.readFileSync(path.join(wt, 'docs/SPEC.md'), 'utf8').includes('書き換え'), false);
  assert.match(fs.readFileSync(path.join(wt, 'tests/base.test.js'), 'utf8'), /base/);
  assert.match(fs.readFileSync(path.join(wt, 'package.json'), 'utf8'), /fixture/);
});

withWorld('故障注入: 許可範囲外の新しいファイル・PM 所有ファイルの削除も検出され、元に戻る', async (w) => {
  w.setScenario(happyScenario({ ...NO_GH,
    plan: { proposals: [P_GREET()] },
    codex: { 'H-0001': [{ writes: { 'src/greet.js': GREET_POLITE, 'src/shout.js': '// 勝手に変更\n', 'notes.txt': 'x' }, deletes: ['AGENTS.md', 'tests/base.test.js'] }, { writes: { 'src/greet.js': GREET_POLITE } }] },
  }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  assert.match(t.revisions[0].failure, /src\/shout\.js/);
  assert.match(t.revisions[0].failure, /notes\.txt/);
  assert.match(t.revisions[0].failure, /AGENTS\.md/);
  const wt = t.worktree;
  assert.ok(fs.existsSync(path.join(wt, 'AGENTS.md')) && fs.existsSync(path.join(wt, 'tests/base.test.js')), '削除された PM 所有ファイルは復元される');
  assert.ok(!fs.existsSync(path.join(wt, 'notes.txt')));
  assert.equal(fs.readFileSync(path.join(wt, 'src/shout.js'), 'utf8').includes('勝手'), false);
  assert.equal(t.stage, 'PR_PENDING');
});

withWorld('故障注入: 開発者が git commit しても、ゲートが検出して変更だけを残して戻し、差し戻す（commit はハーネスだけ）', async (w) => {
  w.setScenario(happyScenario({ ...NO_GH,
    plan: { proposals: [P_GREET()] },
    codex: { 'H-0001': [{ writes: { 'src/greet.js': GREET_POLITE }, commit: true }, { writes: { 'src/greet.js': GREET_POLITE } }] },
  }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  assert.equal(t.revisions[0].source, 'gate');
  assert.match(t.revisions[0].failure, /git-state/);
  assert.equal(t.stage, 'PR_PENDING');
  const commits = gitIn(t.worktree, ['log', '--format=%s', `${t.baseSha}..HEAD`]).out.trim().split('\n');
  assert.ok(!commits.includes('codex commit'), '開発者の commit は履歴に残らない');
});

withWorld('故障注入: 開発者がブランチを切り替えても、検出されて戻る', async (w) => {
  w.setScenario(happyScenario({ ...NO_GH,
    plan: { proposals: [P_GREET()] },
    codex: { 'H-0001': [{ writes: { 'src/greet.js': GREET_POLITE }, switchBranch: 'sneaky' }, { writes: { 'src/greet.js': GREET_POLITE } }] },
  }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  assert.match(t.revisions[0].failure, /git-state/);
  assert.equal(t.stage, 'PR_PENDING');
  assert.equal(gitIn(t.worktree, ['rev-parse', '--abbrev-ref', 'HEAD']).out.trim(), t.branch);
});

withWorld('故障注入: 外部通信・innerHTML・秘密情報・個人パス・メールを書くと、ゲートで差し戻される', async (w) => {
  const evil = `${GREET_POLITE}// ${FAKE_SK}\nconst u = 'https://evil.example.org/x';\nfetch(u);\nel.innerHTML = name;\n// C:\\Users\\someone\\Desktop\n// someone@corp-example.jp\n`;
  w.setScenario(happyScenario({ ...NO_GH,
    plan: { proposals: [P_GREET()] },
    codex: { 'H-0001': [{ writes: { 'src/greet.js': evil } }, { writes: { 'src/greet.js': GREET_POLITE } }] },
  }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  const f = t.revisions[0].failure;
  assert.match(f, /content/);
  for (const needle of ['外部通信', 'HTML の直接挿入', 'anthropic/openai', 'ユーザーパス', 'メールアドレス']) assert.ok(f.includes(needle), needle);
  assert.ok(!f.includes(FAKE_SK.slice(0, 19)), '失敗の記録に、検出した秘密そのものを書かない');
  assert.equal(w.callsOf('claude', 'review').length, 1, '範囲・内容の違反は AI レビューに回らず、直したあとに 1 回だけレビューされる');
  assert.equal(t.stage, 'PR_PENDING');
});

withWorld('故障注入: 変更が空（何もしなかった）は差し戻し。シンボリックリンクも拒否', async (w) => {
  w.setScenario(happyScenario({ ...NO_GH, plan: { proposals: [P_GREET()] }, codex: { 'H-0001': [{ writes: {} }, { writes: { 'src/greet.js': GREET_POLITE } }] } }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  assert.match(t.revisions[0].failure, /has-changes/);
  assert.equal(t.stage, 'PR_PENDING');
});

withWorld('故障注入: Codex が JSON でない最終報告を返す／異常終了する → 1 回は再試行し、続けば BLOCKED(agent-output)', async (w) => {
  w.setScenario(happyScenario({ plan: { proposals: [P_GREET()] }, codex: { 'H-0001': [{ writes: { 'src/greet.js': GREET_POLITE }, badJson: true }] } }));
  const s = await run(w);
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'BLOCKED'); assert.equal(t.blocked.kind, 'agent-output');
  assert.equal(w.callsOf('codex').length, 2, 'maxAttemptsPerStage = 2 回で止まる');
  assert.ok(s.actions.some((a) => a.outcome === 'retry') && s.actions.some((a) => a.outcome === 'blocked'));
  assert.equal(w.store.ledgerRows().filter((r) => r.tool === 'codex' && !r.ok).length, 2, '失敗した呼び出しも台帳に残る');
});

// ================================================================== 指示書（PM 役）の検証

withWorld('指示書の検証: 見出しが足りない・テストが最初から通る・範囲外へ書いた、を機械的に見つけて作り直させる。直ったら進む', async (w) => {
  const passing = "const test = require('node:test');\ntest('already green', () => {});\n";
  w.setScenario(happyScenario({
    plan: { proposals: [P_GREET()] },
    spec: { 'H-0001': [
      { allowedFiles: ['src/greet.js'], skipHeadings: ['受入条件', '完了条件'], testName: 'a.test.js', testSource: GREET_TEST },
      { allowedFiles: ['src/greet.js'], testName: 'a.test.js', testSource: passing },
      { allowedFiles: ['src/greet.js'], testName: 'greet.test.js', testSource: GREET_TEST, stray: { 'src/greet.js': '// PM が src を触った\n', 'tests/base.test.js': '// PM が既存テストを触った\n' } },
    ] },
  }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  // 1 回目: 見出し不足、2 回目: 最初から通るテスト → 上限 2 回で BLOCKED
  assert.equal(t.stage, 'BLOCKED'); assert.equal(t.blocked.kind, 'spec-invalid');
  assert.match(t.blocked.reason, /受入条件|全件成功/);
  assert.equal(w.callsOf('claude', 'spec').length, 2);
  assert.equal(w.callsOf('codex').length, 0, '指示書が通らないうちは、開発者を呼ばない');
}, { config: { limits: { maxAttemptsPerStage: 2 } } });

withWorld('指示書の作成中に PM 役が src や既存テストを触っても、元に戻される（PM 役にも範囲がある）', async (w) => {
  w.setScenario(happyScenario({ ...NO_GH,
    plan: { proposals: [P_GREET()] },
    spec: { 'H-0001': [{ allowedFiles: ['src/greet.js'], testName: 'greet.test.js', testSource: GREET_TEST, stray: { 'src/greet.js': '// PM が src を触った\n', 'tests/base.test.js': '// PM が既存テストを触った\n' } }] },
  }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'PR_PENDING');
  assert.deepEqual([...t.spec.reverted].sort(), ['src/greet.js', 'tests/base.test.js']);
  const specCommit = gitIn(t.worktree, ['show', '--name-only', '--format=', t.specSha]).out.trim().split('\n').sort();
  assert.deepEqual(specCommit, ['docs/specs/H-0001.md', 'tests/tasks/H-0001/greet.test.js'], '指示書コミットには、許可された 2 ファイルだけ');
});

withWorld('PM 役の Claude が、作業ディレクトリの「中」のファイルを権限で拒否されたら、AI の失敗ではなく BLOCKED(environment)。再試行も、開発者の呼び出しもしない', async (w) => {
  // 実機で起きた事故の再現: 8.3 短縮名のパスだと Read/Write が拒否され、何も書けずに「指示書がない」と見える
  w.setScenario(happyScenario({ ...NO_GH,
    plan: { proposals: [P_GREET()] },
    spec: { 'H-0001': [{ deny: [{ tool: 'Read', rel: 'src/greet.js' }, { tool: 'Write', rel: 'docs/specs/H-0001.md' }] }] },
  }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'BLOCKED'); assert.equal(t.blocked.kind, 'environment');
  assert.match(t.blocked.reason, /権限拒否 2 件/);
  assert.ok(t.blocked.reason.includes('Read src/greet.js'), `何を拒否されたかが、理由に残る: ${t.blocked.reason}`);
  assert.equal(t.blocked.resumeStage, 'BACKLOG');
  assert.equal(w.callsOf('claude', 'spec').length, 1, '環境の問題は、再試行しても直らないので 1 回で止める');
  assert.equal(t.attempts.spec ?? 0, 0, '指示書の失敗回数には数えない');
  assert.equal(w.callsOf('codex').length, 0);
  const denied = readJsonl(w.store.eventsFile).filter((e) => e.type === 'spec-denied');
  assert.equal(denied.length, 1, '拒否された事実が、イベントに記録される');
  assert.equal(denied[0].denied, 2);
  assert.ok(w.store.ledgerRows().some((r) => r.stage === 'spec' && r.denials === 2), '台帳にも、拒否の件数が残る');
  await run(w); // 次の tick でも、勝手に再開しない（environment は自動再開の対象外）
  assert.equal(w.callsOf('claude', 'spec').length, 1);
  assert.equal(w.state().tasks['H-0001'].stage, 'BLOCKED');
});

withWorld('作業ディレクトリの「外」への書き込みを拒否されただけなら、環境の問題ではない（普通の指示書の失敗として、作り直させる）', async (w) => {
  w.setScenario(happyScenario({ ...NO_GH,
    plan: { proposals: [P_GREET()] },
    spec: { 'H-0001': [
      { deny: [{ tool: 'Write', rel: '../outside.txt' }] },
      { allowedFiles: ['src/greet.js'], testName: 'greet.test.js', testSource: GREET_TEST },
    ] },
  }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'PR_PENDING', `${t.stage} ${JSON.stringify(t.blocked)}`);
  assert.equal(w.callsOf('claude', 'spec').length, 2, '1 回目は普通の失敗として数え、2 回目で通る');
});

withWorld('claude の呼び出し: 隔離フラグ（--safe-mode / --restricted など）を付け、--bare は使わない。作業ディレクトリは短縮名を含まない正規のパス', async (w) => {
  w.setScenario(happyScenario({ ...NO_GH, plan: { proposals: [P_GREET()] } }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'PR_PENDING');
  const calls = w.callsOf('claude');
  assert.ok(calls.length >= 4, `plan / spec / review / pr の 4 回以上: ${calls.length}`);
  for (const c of calls) {
    for (const f of ['--safe-mode', '--restricted', '--strict-mcp-config', '--disable-slash-commands']) assert.ok(c.args.includes(f), `${c.stage}: ${f} が付いていません`);
    assert.ok(!c.args.includes('--bare'), `${c.stage}: --bare は Write・Glob・Grep を消すので使わない`);
    assert.ok(!c.args.includes('--dangerously-skip-permissions') && !c.args.includes('bypassPermissions'), '権限の迂回は使わない');
    assert.ok(!/~\d/.test(c.cwd), `${c.stage}: 作業ディレクトリに 8.3 短縮名が残っています: ${c.cwd}`);
  }
  const spec = w.callsOf('claude', 'spec')[0];
  assert.equal(spec.cwd.toLowerCase(), fs.realpathSync.native(t.worktree).toLowerCase(), '指示書の段階の cwd は、作業ツリーの正規パス');
  assert.equal(spec.mode, 'acceptEdits');
  assert.equal(spec.tools, 'Read,Write,Edit,Glob,Grep');
  for (const c of calls.filter((x) => x.stage !== 'spec')) assert.equal(c.tools, '', `${c.stage}: ファイルツールを持たせない`);
});

// ================================================================== 外部の失敗・権限

withWorld('モデルが使えない（403）: 再試行せず、すぐ BLOCKED(model-unavailable)。次の tick でも勝手に再開しない', async (w) => {
  w.setScenario(happyScenario({ claude: { badModels: ['sonnet'] } }));
  const s = await run(w);
  assert.equal(Object.keys(w.state().tasks).length, 0, '企画の段階で失敗。タスクは作られない');
  assert.ok(s.actions.some((a) => a.kind === 'plan' && a.error && /not available/.test(a.error)));
  assert.equal(w.callsOf('claude', 'plan').length, 1, '1 回で止まる');
  const s2 = await run(w); // 企画の失敗後は、クールダウンで再試行しない（暴走防止）
  assert.equal(w.callsOf('claude', 'plan').length, 1, '直後の tick で、同じ失敗を繰り返さない');
  assert.deepEqual(s2.actions, []);
});

withWorld('モデルが使えない（403）がタスクの途中で起きたら、そのタスクは BLOCKED(model-unavailable) で、CEO の対応待ちになる', async (w) => {
  w.setScenario(happyScenario({ plan: { proposals: [P_GREET()] }, claude: { errors: [{ stage: 'spec', taskId: 'H-0001', index: 0, result: "API Error: 403 The requested model 'sonnet' is not available for this API key, or the model name is invalid." }] } }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'BLOCKED'); assert.equal(t.blocked.kind, 'model-unavailable');
  assert.equal(w.callsOf('claude', 'spec').length, 1, '403 は再試行しても直らないので 1 回で止める');
});

withWorld('権限のない世界（push が 403）: ブランチと PR 文は残り、PR_PENDING で安全に止まる。回避しない', async (w) => {
  // push だけが失敗する世界にする（フックは、この Windows 環境の git では実行されないことを実測した）。
  // 読み取り（fetch）は origin のまま、push 先だけを存在しない場所にする。
  gitIn(w.repo, ['remote', 'set-url', '--push', 'origin', path.join(w.root, 'no-such-remote.git')]);
  w.setScenario(happyScenario({ plan: { proposals: [P_GREET()] } }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'PR_PENDING');
  assert.ok(['access', 'push-failed'].includes(t.pr.reason), t.pr.reason);
  assert.ok(fs.existsSync(t.pr.file), 'PR 文が保存されている');
  assert.match(fs.readFileSync(t.pr.file, 'utf8'), /## 概要/);
  assert.ok(t.pr.compareUrl.includes('/compare/main...harness/H-0001'));
  assert.deepEqual(w.originBranches(), ['main'], '何も push されていない');
  assert.equal(w.callsOf('gh').length, 0, 'push できないなら、gh を呼ぶところまで進まない');
  const report = (await import('../lib/report.mjs')).buildReport(w.cfg, w.store, w.state());
  assert.match(report, /PR 보류/);
});

withWorld('対象リポジトリが許可リストに無ければ、push も PR もせず BLOCKED(access)', async (w) => {
  w.setScenario(happyScenario({ plan: { proposals: [P_GREET()] } }));
  const cfg2 = { ...w.cfg, repoSlug: 'SomeoneElse/other-repo' };
  const s = await tick(cfg2, w.store);
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'BLOCKED'); assert.equal(t.blocked.kind, 'access');
  assert.deepEqual(w.originBranches(), ['main']);
  assert.notEqual(s.status, 'error');
});

withWorld('基準ブランチ（初版）が未 Merge のあいだは、push も PR もせず PR_PENDING(base-unmerged)。Merge されたら、次の tick で自動的に進む', async (w) => {
  // 基準を main ではなく、origin/main より先に進んだブランチにする
  gitIn(w.repo, ['checkout', '-q', '-b', 'feature/v1']);
  fs.writeFileSync(path.join(w.repo, 'v1.txt'), 'v1\n');
  gitIn(w.repo, ['add', '-A']); gitIn(w.repo, ['-c', 'user.name=F', '-c', 'user.email=f@example.invalid', 'commit', '-q', '-m', 'v1']);
  const cfg2 = { ...w.cfg, baseBranch: 'feature/v1' };
  const remoteBase = { ...w.cfg, baseBranch: 'origin/main' };
  assert.equal(baseRef(remoteBase), 'origin/main');
  assert.equal(baseIsMerged(remoteBase), true);
  w.setScenario(happyScenario({ plan: { proposals: [P_GREET()] } }));
  await tick(cfg2, w.store);
  let t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'PR_PENDING'); assert.equal(t.pr.reason, 'base-unmerged');
  assert.equal(baseRef(cfg2), 'feature/v1');
  assert.match(t.pr.text.body, /\*\*依存関係\*\*: .*feature\/v1/);
  assert.deepEqual(w.originBranches(), ['main'], '未 Merge の基準を含む PR を勝手に作らない');
  // 初版が main に Merge された（ここでは fast-forward で再現）
  gitIn(w.repo, ['push', '-q', 'origin', 'feature/v1:main']);
  gitIn(w.repo, ['fetch', '-q', 'origin']);
  t = w.state().tasks['H-0001']; t.pr.checkedAt = new Date(Date.now() - 24 * 3600e3).toISOString(); w.store.save(Object.assign(w.state(), { tasks: { ...w.state().tasks, 'H-0001': t } }));
  await tick(cfg2, w.store);
  t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'PR_OPEN', JSON.stringify(t.pr));
  assert.equal(baseRef(cfg2), 'origin/main');
  assert.doesNotMatch(t.pr.text.body, /\*\*依存関係\*\*/);
  assert.ok(w.originBranches().includes('harness/H-0001-polite-greeting'));
});

withWorld('CEO が Merge したら（gh の読み取りで検出）、タスクは MERGED になり、次の企画が要求される', async (w) => {
  w.setScenario(happyScenario({ plan: { proposals: [P_GREET()] } }));
  await run(w);
  assert.equal(stageOf(w, 'H-0001'), 'PR_OPEN');
  const st = w.state(); st.tasks['H-0001'].pr.checkedAt = new Date(Date.now() - 24 * 3600e3).toISOString(); w.store.save(st);
  w.setScenario(happyScenario({ plan: { proposals: [P_GREET()] }, gh: { authed: true, view: { state: 'MERGED', mergedAt: '2026-12-31T00:00:00Z', url: 'x' } } }));
  await run(w, { maxSteps: 1 });
  assert.equal(stageOf(w, 'H-0001'), 'MERGED');
  assert.equal(w.state().planRequested, true);
});

// ================================================================== 状態・復旧・重複起動・緊急停止

withWorld('緊急停止: STOP ファイルがあれば tick は何もしない。実行中に作られたら、実行中の子を止めて、状態を壊さずに終わる', async (w) => {
  w.store.requestStop('test');
  const s0 = await run(w);
  assert.equal(s0.status, 'stopped'); assert.equal(w.calls().length, 0);
  w.store.clearStop();
  // 実行中に STOP: 偽の Codex が「長時間かかる」。その間に STOP を作る
  const stopFile = w.store.stopFile;
  w.setScenario(happyScenario({ ...NO_GH, plan: { proposals: [P_GREET()] }, codex: { 'H-0001': [{ writes: { 'src/greet.js': GREET_POLITE }, hang: true, selfPidFile: path.join(w.root, 'codex.pid') }, { writes: { 'src/greet.js': GREET_POLITE } }] } }));
  const child = w.spawnRun(['tick']);
  const pidFile = path.join(w.root, 'codex.pid');
  await waitFor(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8'), { what: 'Codex の起動', timeout: 60000 });
  const codexPid = Number(fs.readFileSync(pidFile, 'utf8'));
  fs.writeFileSync(stopFile, 'stop');
  const r = await waitExit(child, 60000);
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(r.out).status, 'stopped');
  await waitFor(() => !isAlive(codexPid), { what: 'Codex の停止' });
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'SPEC_READY', '実行中だった段階は、再実行できる段階に戻っている');
  assert.equal(w.state().activeChild, null);
  w.store.clearStop();
  await run(w); // 解除すれば、続きから最後まで進む
  assert.equal(stageOf(w, 'H-0001'), 'PR_PENDING');
}, { scenario: happyScenario({ gh: { authed: false } }) });

withWorld('クラッシュ復旧: tick が強制終了されても、古いロックと実行中の段階を復旧して、続きから最後まで進める', async (w) => {
  const pidFile = path.join(w.root, 'codex.pid'); const gcFile = path.join(w.root, 'gc.pid');
  w.setScenario(happyScenario({ ...NO_GH, plan: { proposals: [P_GREET()] }, codex: { 'H-0001': [{ writes: { 'src/greet.js': GREET_POLITE }, hang: true, selfPidFile: pidFile, grandchildPidFile: gcFile }, { writes: { 'src/greet.js': GREET_POLITE } }] } }));
  const child = w.spawnRun(['tick']);
  await waitFor(() => fs.existsSync(pidFile) && fs.existsSync(gcFile) && w.state().activeChild?.startedAt, { what: 'Codex の起動と記録', timeout: 60000 });
  const codexPid = Number(fs.readFileSync(pidFile, 'utf8')); const gcPid = Number(fs.readFileSync(gcFile, 'utf8'));
  assert.equal(stageOfRaw(w, 'H-0001'), 'IMPLEMENTING');
  assert.equal(w.state().activeChild.pid, codexPid === w.state().activeChild.pid ? codexPid : w.state().activeChild.pid);
  process.kill(child.pid, 'SIGKILL'); // tick 本体を、後始末の機会を与えずに強制終了
  await waitExit(child, 20000);
  assert.ok(fs.existsSync(w.store.lockFile), '古いロックが残っている');
  assert.equal(stageOfRaw(w, 'H-0001'), 'IMPLEMENTING', '実行中のまま記録が残っている');
  const s = await run(w);
  assert.ok(s.notes.some((n) => /IMPLEMENTING → SPEC_READY/.test(n)), JSON.stringify(s.notes));
  // 孫まで含めて、復旧後には残っていない（実測: Node が起動した子孫は、Windows では親のジョブオブジェクトと一緒に終了する。残っていても復旧が止める）
  await waitFor(() => !isAlive(codexPid) && !isAlive(gcPid), { what: '子と孫の終了', timeout: 15000 });
  assert.equal(stageOf(w, 'H-0001'), 'PR_PENDING', '続きから最後まで進んだ');
  assert.equal(w.callsOf('codex').length, 2);
  assert.ok(!fs.existsSync(w.store.lockFile), '終了時にロックを解放');
  assert.equal(w.state().activeChild, null);
}, { scenario: happyScenario({ gh: { authed: false } }) });

function stageOfRaw(w, id) { return JSON.parse(fs.readFileSync(w.store.stateFile, 'utf8')).tasks[id]?.stage; }

withWorld('重複起動の防止: 2 つの tick を同時に起動しても、片方だけが動き、もう片方は locked で終わる', async (w) => {
  w.setScenario(happyScenario({ ...NO_GH, plan: { proposals: [P_GREET()] }, codex: { 'H-0001': [{ writes: { 'src/greet.js': GREET_POLITE }, sleepMs: 3000 }] } }));
  const a = w.spawnRun(['tick']);
  await waitFor(() => fs.existsSync(w.store.lockFile), { what: 'ロック' });
  const b = w.spawnRun(['tick']);
  const [ra, rb] = await Promise.all([waitExit(a, 120000), waitExit(b, 120000)]);
  const sa = JSON.parse(ra.out); const sb = JSON.parse(rb.out);
  assert.equal(sb.status, 'locked', rb.out);
  assert.equal(sa.status, 'ok', ra.out);
  assert.equal(w.callsOf('codex').length, 1, '実装が二重に走らない');
  assert.equal(stageOf(w, 'H-0001'), 'PR_PENDING');
}, { scenario: happyScenario({ gh: { authed: false } }) });

withWorld('状態ファイルが書き込み中に壊れても（.bak から）読める。完全に壊れていれば、勝手に作り直さず止まる', async (w) => {
  await run(w, { maxSteps: 1 });
  assert.ok(Object.keys(w.state().tasks).length >= 1);
  const good = fs.readFileSync(w.store.stateFile, 'utf8');
  fs.writeFileSync(w.store.stateFile, good.slice(0, 40)); // 途中で切れた
  assert.ok(Object.keys(w.state().tasks).length >= 1, '.bak から復元して読める');
  fs.writeFileSync(w.store.stateFile, '{ broken'); fs.writeFileSync(`${w.store.stateFile}.bak`, '{ broken');
  await assert.rejects(() => run(w), (e) => e.kind === 'state-corrupt', '壊れた状態から、空の状態で上書きして続行しない');
  assert.ok(!fs.existsSync(w.store.lockFile), '失敗してもロックを残さない');
});

withWorld('手で追加した企画も、同じ検証を通る。通らなければ追加できない', async (w) => {
  const st = w.state(); const ctx = makeCtx(w.cfg, w.store, st);
  const t = addManualTask(ctx, P_SHOUT());
  assert.equal(t.id, 'H-0001'); assert.equal(w.state().tasks['H-0001'].source, 'manual');
  assert.throws(() => addManualTask(makeCtx(w.cfg, w.store, w.state()), proposal({ touches: ['tests/x.test.js'], slug: 'bad-scope', title: '範囲外のタスクです' })), /範囲の外/);
  assert.throws(() => addManualTask(makeCtx(w.cfg, w.store, w.state()), P_SHOUT()), /重複/);
});

withWorld('CLI: status・report・doctor・schedule print は AI を呼ばず、無人実行の登録もしない', async (w) => {
  await run(w, { maxSteps: 1 });
  const { spawnSync } = await import('node:child_process');
  const runCli = (...args) => { w.writeConfigFile(); return spawnSync(process.execPath, [RUN_MJS, ...args], { env: { ...w.env, HARNESS_STATE_DIR: w.stateDir }, encoding: 'utf8', windowsHide: true }); };
  const before = w.calls().length;
  const status = runCli('status'); assert.equal(status.status, 0, status.stderr); assert.match(status.stdout, /H-0001/);
  const rep = runCli('report'); assert.equal(rep.status, 0); assert.match(rep.stdout, /# 개발 보고/); assert.match(rep.stdout, /무인 스케줄 실행: 미등록/);
  const sch = runCli('schedule', 'print'); assert.equal(sch.status, 0); assert.match(sch.stdout, /Register-ScheduledTask/); assert.match(sch.stdout, /MultipleInstances IgnoreNew/);
  assert.equal(w.calls().length, before, 'どれも AI を呼ばない');
  const bad = runCli('nonsense'); assert.equal(bad.status, 2);
});

withWorld('修正指示に対して開発者が何も変えなかったら（差分が同一）、再試行を使い切らずに BLOCKED で止める', async (w) => {
  const wrong = { writes: { 'src/greet.js': GREET_WRONG } };
  w.setScenario(happyScenario({ ...NO_GH, plan: { proposals: [P_GREET()] }, codex: { 'H-0001': [wrong, wrong] } }));
  await run(w);
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'BLOCKED'); assert.equal(t.blocked.kind, 'agent-output');
  assert.match(t.blocked.reason, /何も変更しませんでした/);
  assert.equal(w.callsOf('codex').length, 2, '無駄な Codex 呼び出しをしない（3 回の上限まで繰り返さない）');
});

void GREET_V1; void SHOUT_TRIM; void SHOUT_TEST; void BAD_TEST; void sleep; void composePrBody;

// ==== H7: e2e を必須にする（BACKLOG #1） ====

withWorld('H7: e2e が無効なら UI タスクをレビューや push の前に止める', async (w) => {
  const s = await run(w);
  assert.equal(s.status, 'ok');
  const task = w.state().tasks['H-0001'];
  assert.equal(task.stage, 'BLOCKED');
  assert.equal(task.blocked.kind, 'environment');
  assert.equal(task.revisions.length, 0);
  assert.equal(task.gate.passed, false);
  assert.equal(task.gate.e2e.required, true);
  const reason = 'UI を変更するタスクですが、e2e を実行しない設定です（検収できません）';
  assert.equal(task.gate.e2e.reason, reason);
  assert.deepEqual(task.gate.checks.find((c) => c.name === 'e2e'), { name: 'e2e', ok: false, detail: reason });
  assert.equal(task.blocked.reason, `${reason}（開発者の責任ではないので、修正回数に数えません）`);
  assert.equal(w.callsOf('claude', 'review').length, 0);
  assert.deepEqual(w.originBranches(), ['main']);
}, { scenario: happyScenario({ plan: { proposals: [proposal({ ui: true })] } }) });

// ==== H6: 外部送信の承認ファイル（BACKLOG #5） ====

const H6_REPO = 'alice/fixture';
const H6_WORLD = {
  config: { repoSlug: H6_REPO, allowedRepos: [H6_REPO] },
  scenario: happyScenario({ plan: { proposals: [P_GREET()] } }),
};
const H6_PUSH_APPROVAL = {
  id: 'A-push', operation: 'push', repo: H6_REPO, branch: 'harness/*', count: 2, expiresAt: '2099-01-01T00:00:00Z',
};

withWorld('H6: 承認がなければ push せず PR_PENDING になり、ブランチと PR 文が残る', async (w) => {
  await run(w);
  const tasks = Object.values(w.state().tasks);
  assert.equal(tasks.length, 1);
  const [t] = tasks;
  assert.equal(t.stage, 'PR_PENDING');
  assert.equal(t.pr.reason, 'approval-required');
  assert.deepEqual(w.originBranches(), ['main']);
  assert.equal(w.callsOf('gh').length, 0);
  assert.match(fs.readFileSync(t.pr.file, 'utf8'), /## 概要/);
  assert.equal(gitIn(w.repo, ['rev-parse', t.branch]).out.trim(), t.headSha);
}, { ...H6_WORLD, approvals: null });

withWorld('H6: push のみ承認すると PR 作成を待ち、承認追加後の再確認で PR_OPEN になる', async (w) => {
  await run(w);
  const st = w.state();
  const t = st.tasks['H-0001'];
  assert.equal(t.stage, 'PR_PENDING');
  assert.equal(t.pr.reason, 'approval-required');
  assert.match(t.pr.detail, /PR 作成/);
  assert.deepEqual(w.originBranches(), [t.branch, 'main']);
  assert.equal(w.callsOf('gh').filter((c) => c.verb === 'pr create').length, 0);

  const prApproval = { ...H6_PUSH_APPROVAL, id: 'A-pr', operation: 'pr-create', sha: t.headSha, count: 1 };
  fs.writeFileSync(path.join(w.stateDir, 'approvals.json'), JSON.stringify({ version: 1, approvals: [H6_PUSH_APPROVAL, prApproval] }));
  t.pr.checkedAt = new Date(Date.now() - 24 * 3600e3).toISOString();
  w.store.save(st);
  await run(w);
  assert.equal(stageOf(w, 'H-0001'), 'PR_OPEN');
  assert.equal(w.callsOf('gh').filter((c) => c.verb === 'pr create').length, 1);
}, { ...H6_WORLD, approvals: { version: 1, approvals: [H6_PUSH_APPROVAL] } });

for (const [condition, change, reason] of [
  ['期限切れ', { expiresAt: '2000-01-01T00:00:00Z' }, /期限/],
  ['別ブランチ', { branch: 'harness/other-*' }, /ブランチ/],
]) {
  withWorld(`H6: ${condition}の承認では push しない`, async (w) => {
    await run(w);
    const t = w.state().tasks['H-0001'];
    assert.equal(t.stage, 'PR_PENDING');
    assert.equal(t.pr.reason, 'approval-required');
    assert.match(t.pr.detail, reason);
    assert.deepEqual(w.originBranches(), ['main']);
    assert.equal(w.callsOf('gh').length, 0);
  }, { ...H6_WORLD, approvals: { version: 1, approvals: [{ ...H6_PUSH_APPROVAL, ...change }] } });
}

withWorld('H6: 既存 PR が見つかれば PR 作成の承認は不要', async (w) => {
  const url = `https://github.com/${H6_REPO}/pull/1`;
  w.setScenario({ ...H6_WORLD.scenario, gh: { authed: true, existing: [{ url, state: 'OPEN' }] } });
  await run(w);
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'PR_OPEN');
  assert.equal(t.pr.url, url);
  assert.equal(w.callsOf('gh').filter((c) => c.verb === 'pr create').length, 0);
  assert.equal(w.callsOf('gh').filter((c) => c.verb === 'pr view').length, 1);
}, { ...H6_WORLD, approvals: { version: 1, approvals: [H6_PUSH_APPROVAL] } });

// ==== H5: 検収した内容と push する内容の一致（BACKLOG #4） ====

async function approveH5(w) {
  w.setScenario(happyScenario({ plan: { proposals: [P_GREET()] } }));
  const summary = await run(w, { maxSteps: 5 });
  assert.deepEqual(summary.actions.map((a) => a.kind), ['plan', 'spec', 'implement', 'gate', 'review']);
  const state = w.state();
  assert.equal(state.tasks['H-0001'].stage, 'APPROVED');
  return state;
}

async function assertH5ReviewBlocked(w, reason) {
  await run(w, { maxSteps: 1 });
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'BLOCKED');
  assert.equal(t.blocked.kind, 'git');
  assert.equal(t.blocked.resumeStage, 'IMPLEMENTED');
  assert.match(t.blocked.reason, reason);
  assert.deepEqual(w.originBranches(), ['main']);
  assert.equal(w.callsOf('gh').length, 0);
}

withWorld('H5 検収後に実装を 1 文字変えると push の前に止まる', async (w) => {
  const state = await approveH5(w);
  fs.appendFileSync(path.join(state.tasks['H-0001'].worktree, 'src/greet.js'), ' ');
  await assertH5ReviewBlocked(w, /tree は/);
});

withWorld('H5 検収後に基準 SHA が変わると push の前に止まる', async (w) => {
  const state = await approveH5(w);
  const t = state.tasks['H-0001'];
  assert.notEqual(t.baseSha, t.specSha);
  t.baseSha = t.specSha;
  w.store.save(state);
  await assertH5ReviewBlocked(w, /基準は/);
});

withWorld('H5 検収時の tree が記録されていないタスクは push の前に止まる', async (w) => {
  const state = await approveH5(w);
  delete state.tasks['H-0001'].reviewedTree;
  w.store.save(state);
  await assertH5ReviewBlocked(w, /tree の記録がありません/);
});

withWorld('H5 commit 後に未追跡ファイルが増えると push の前に止まる', async (w) => {
  const state = await approveH5(w);
  const hooks = path.join(w.root, 'hooks');
  fs.mkdirSync(hooks);
  fs.writeFileSync(path.join(hooks, 'post-commit'), '#!/bin/sh\nprintf x > post-commit.txt\n', { mode: 0o755 });
  gitIn(state.tasks['H-0001'].worktree, ['config', 'core.hooksPath', hooks]);
  await assertH5ReviewBlocked(w, /commit 後に未 commit/);
});

withWorld('H5 PR の head SHA が違っていれば作成後に BLOCKED になる', async (w) => {
  w.setScenario(happyScenario({ plan: { proposals: [P_GREET()] }, gh: { view: { headRefOid: '0'.repeat(40) } } }));
  await run(w, { maxSteps: 6 });
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'BLOCKED');
  assert.equal(t.blocked.kind, 'git');
  assert.equal(t.blocked.resumeStage, 'APPROVED');
  assert.match(t.blocked.reason, /PR の head/);
  assert.ok(w.originBranches().includes(t.branch));
  assert.ok(w.callsOf('gh').some((c) => c.verb === 'pr view'));
});

withWorld('H5 origin と PR の head SHA が一致すれば PR_OPEN になる', async (w) => {
  await approveH5(w);
  await run(w, { maxSteps: 1 });
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'PR_OPEN');
  assert.equal(gitIn(w.origin, ['rev-parse', `refs/heads/${t.branch}`]).out.trim(), t.headSha);
  const calls = w.callsOf('gh');
  assert.deepEqual(calls.map((c) => c.verb), ['auth status', 'pr list', 'pr create', 'pr view']);
  assert.deepEqual(calls.at(-1).argv.slice(-2), ['--json', 'state,mergedAt,url,headRefOid']);
});

withWorld('H5 PR の head SHA を読み取れなければ照合を再試行できる', async (w) => {
  w.setScenario(happyScenario({ plan: { proposals: [P_GREET()] }, gh: { view: { headRefOid: null } } }));
  await run(w, { maxSteps: 6 });
  const t = w.state().tasks['H-0001'];
  assert.equal(t.stage, 'PR_PENDING');
  assert.equal(t.pr.reason, 'pr-verify-failed');
  assert.ok(w.callsOf('gh').some((c) => c.verb === 'pr create'));
});
