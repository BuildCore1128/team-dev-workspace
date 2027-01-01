// 状態の表示と、CEO への日次報告（韓国語）。数字は台帳と状態から決定的に出す。AI の文章は PR 作成時の要約（ceoSummaryKo）だけ。
import { localDay } from './util.mjs';

const STAGE_KO = {
  BACKLOG: '대기', SPECCING: '지시서 작성 중', SPEC_READY: '구현 대기', IMPLEMENTING: '구현 중', IMPLEMENTED: '검증 대기', GATING: '검증 중',
  REVIEWING: '검수 대기', REVISION_REQUIRED: '수정 필요', REVISING: '수정 중', APPROVED: '승인(PR 대기)', PR_PENDING: 'PR 보류', PR_OPEN: 'PR 열림',
  MERGED: '머지됨', CLOSED: '닫힘', BLOCKED: '중단됨',
};

export function formatStatus(cfg, store, state) {
  const u = store.usageToday();
  const L = cfg.limits;
  const lines = [
    `緊急停止: ${store.stopRequested() ? 'あり（STOP ファイル）' : 'なし'} / 最終 tick: ${state.lastTickAt || '—'}`,
    `今日の利用量: Claude ${u.claudeCalls} 回 ${u.claudeUsd}/${L.claudeUsdPerDay} USD、Codex ${u.codexCalls}/${L.codexCallsPerDay} 回 ${u.codexEffectiveTokens}/${L.codexEffectiveTokensPerDay} トークン、失敗 ${u.failedCalls} 回`,
    `今日の着手: ${store.tasksStartedToday(state)}/${L.maxTasksStartedPerDay} / 未 Merge の PR: ${store.openPrCount(state)}/${L.maxOpenPrs}`, '',
  ];
  const tasks = Object.values(state.tasks).sort((a, b) => (a.id < b.id ? -1 : 1));
  if (!tasks.length) lines.push('（タスクなし）');
  for (const t of tasks) {
    lines.push(`${t.id} [${t.stage}] ${t.title}（${t.kind}/${t.size}、修正 ${t.revisions.length} 回）${t.blocked ? `\n    └ BLOCKED(${t.blocked.kind}): ${t.blocked.reason}` : ''}${t.pr?.url ? `\n    └ PR: ${t.pr.url}` : ''}${t.stage === 'PR_PENDING' ? `\n    └ PR 保留: ${t.pr?.reason} — ${t.pr?.detail?.slice(0, 160)}` : ''}`);
  }
  return lines.join('\n');
}

/** CEO への報告（韓国語）。観測した事実と、まだ確認できていないことを分けて書く。 */
export function buildReport(cfg, store, state) {
  const day = localDay();
  const tasks = Object.values(state.tasks);
  const u = store.usageToday(day);
  const by = (st) => tasks.filter((t) => t.stage === st);
  const todayDone = tasks.filter((t) => t.log.some((l) => l.at && localDay(new Date(l.at)) === day && ['PR_OPEN', 'PR_PENDING', 'MERGED'].includes(l.to)));
  const out = [`# 개발 보고 (${day})`, ''];

  out.push('## 오늘 완성된 것');
  if (!todayDone.length) out.push('- 없음');
  for (const t of todayDone) {
    const g = t.gate || {};
    out.push(`- **${t.id} ${t.title}** — ${t.pr?.text?.ceoSummaryKo || t.proposal?.effectKo || ''}`);
    out.push(`  - 검증: 유닛 ${g.unit ? `${g.unit.pass}/${g.unit.total}` : '미실행'}, 브라우저 e2e ${g.e2e ? (g.e2e.skipped ? '미실행(설정)' : `${g.e2e.scenarios} 시나리오`) : '미실행'} (하네스가 직접 실행한 결과), 수정 ${t.revisions.length}회`);
    out.push(`  - 상태: ${STAGE_KO[t.stage]}${t.pr?.url ? ` — ${t.pr.url}` : ''}`);
  }
  out.push('', '## 머지해 주세요');
  const open = by('PR_OPEN');
  if (!open.length) out.push('- 현재 머지 대기 중인 PR 없음');
  for (const t of open) out.push(`- ${t.pr.url} — ${t.title} (${t.pr.text?.ceoSummaryKo || ''})`);

  const pend = by('PR_PENDING');
  out.push('', '## 결정/조치가 필요한 것');
  const needs = [];
  for (const t of pend) needs.push(`- **PR 보류 (${t.id} ${t.title})**: ${t.pr?.reason} — ${t.pr?.detail || ''}\n  - 브랜치 \`${t.branch}\`, PR 본문 \`${t.pr?.file}\`, 비교 페이지 ${t.pr?.compareUrl || '—'}`);
  for (const t of by('BLOCKED')) needs.push(`- **중단 (${t.id} ${t.title})**: ${t.blocked.kind} — ${t.blocked.reason}`);
  if (store.stopRequested()) needs.push('- 긴급 정지(STOP) 상태입니다. 재개하려면 `node harness/run.mjs resume`');
  out.push(...(needs.length ? needs : ['- 없음']));

  out.push('', '## 진행 중 / 다음 예정');
  const active = tasks.filter((t) => !['MERGED', 'CLOSED', 'BLOCKED', 'PR_OPEN', 'PR_PENDING'].includes(t.stage));
  if (!active.length) out.push('- 진행 중인 작업 없음');
  for (const t of active) out.push(`- ${t.id} ${t.proposal?.titleKo || t.title} — ${STAGE_KO[t.stage]}`);
  const next = tasks.filter((t) => t.stage === 'BACKLOG').sort((a, b) => b.priority - a.priority)[0];
  out.push(next ? `- 다음 착수 예정: ${next.id} ${next.proposal?.titleKo || next.title} — ${next.proposal?.whyKo || ''}` : '- 다음 착수 예정: 없음 (백로그가 줄면 기획 단계가 자동으로 새 기획을 만듭니다)');

  out.push('', '## 오늘 사용량 (실측)');
  out.push(`- Claude ${u.claudeCalls}회 / ${u.claudeUsd} USD (상한 ${cfg.limits.claudeUsdPerDay}), Codex ${u.codexCalls}회 / 유효 토큰 ${u.codexEffectiveTokens} (상한 ${cfg.limits.codexEffectiveTokensPerDay}), 실패한 호출 ${u.failedCalls}회`);
  out.push('', '## 확인되지 않은 것');
  out.push(`- 무인 스케줄 실행: ${state.scheduleInstalled ? '등록됨' : '미등록 (CEO 허가 후 등록)'}`);
  out.push(`- GitHub PR 생성: ${tasks.some((t) => t.pr?.url) ? '확인됨' : '아직 한 번도 성공하지 못함 (쓰기 권한/로그인 필요)'}`);
  out.push('', '_이 보고서의 숫자는 하네스의 기록(state/ledger)에서 자동 집계한 것입니다._');
  return `${out.join('\n')}\n`;
}
