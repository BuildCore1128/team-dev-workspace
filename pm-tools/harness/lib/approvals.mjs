import fs from 'node:fs';
import path from 'node:path';

const EXPIRED = '承認の有効期限が切れています。';

export function approvalsPath(cfg) {
  return cfg.approvalsFile ?? path.join(cfg.stateDir, 'approvals.json');
}

function invalidField(a, idCounts) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return 'オブジェクトを指定してください。';
  if (typeof a.id !== 'string' || !a.id.trim()) return 'id は空でない文字列を指定してください。';
  if (idCounts.get(a.id) > 1) return 'id が重複しています。';
  if (a.operation !== 'push' && a.operation !== 'pr-create') return 'operation は push または pr-create を指定してください。';
  if (typeof a.repo !== 'string' || !/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/(?!\.{1,2}$)[A-Za-z0-9_.-]+$/.test(a.repo)) return 'repo は owner/name 形式で指定してください。';
  if (typeof a.branch !== 'string' || !a.branch.trim()) return 'branch は空でない文字列を指定してください。';
  if (a.sha !== undefined && (typeof a.sha !== 'string' || !/^[a-f0-9]{40}$/.test(a.sha))) return 'sha は 40 桁の小文字 16 進で指定してください。';
  if (typeof a.expiresAt !== 'string' || !Number.isFinite(Date.parse(a.expiresAt))) return 'expiresAt は解釈できる日時の文字列を指定してください。';
  if (!Number.isSafeInteger(a.count) || a.count < 1) return 'count は 1 以上の安全な整数を指定してください。';
  if (a.note !== undefined && typeof a.note !== 'string') return 'note は文字列を指定してください。';
  return null;
}

function readApprovals(cfg) {
  const approvals = [];
  const problems = [];
  let data;
  try {
    data = JSON.parse(fs.readFileSync(approvalsPath(cfg), 'utf8'));
  } catch (e) {
    problems.push(e.code === 'ENOENT' ? '承認ファイルがありません。' : '承認ファイルを JSON として読み込めません。');
    return { approvals, problems };
  }
  if (data?.version !== 1 || !Array.isArray(data.approvals)) {
    problems.push('承認ファイルには version 1 と approvals の配列が必要です。');
    return { approvals, problems };
  }

  const idCounts = new Map();
  for (const a of data.approvals) idCounts.set(a?.id, (idCounts.get(a?.id) ?? 0) + 1);
  for (const [i, a] of data.approvals.entries()) {
    const problem = invalidField(a, idCounts);
    if (problem) problems.push(`承認の ${i + 1} 件目について、${problem}`);
    else approvals.push(a);
  }
  return { approvals, problems };
}

export function loadApprovals(cfg) {
  const { approvals, problems } = readApprovals(cfg);
  const now = Date.now();
  const current = approvals.filter((a) => {
    if (Date.parse(a.expiresAt) > now) return true;
    problems.push(EXPIRED);
    return false;
  });
  return { approvals: current, problems };
}

export function usedCount(store, id) {
  return store.ledgerRows().filter((row) => row?.tool === 'approval' && row.approval === id).length;
}

function matchesBranch(pattern, branch) {
  if (!pattern.includes('*')) return pattern === branch;
  const literals = pattern.split(/\*+/).map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${literals.join('[^/]*')}$`).test(branch);
}

export function checkApproval(cfg, store, { operation, repo, branch, sha }) {
  let { approvals, problems } = readApprovals(cfg);
  if (!approvals.length) return { ok: false, reason: problems[0] || '承認が登録されていません。' };

  const now = Date.now();
  const checks = [
    [(a) => a.operation === operation, '操作が一致する承認がありません。'],
    [(a) => typeof repo === 'string' && a.repo.toLowerCase() === repo.toLowerCase(), 'リポジトリが一致する承認がありません。'],
    [(a) => typeof branch === 'string' && matchesBranch(a.branch, branch), 'ブランチが一致する承認がありません。'],
    [(a) => a.sha === undefined || a.sha === sha, 'SHA が一致する承認がありません。'],
    [(a) => Date.parse(a.expiresAt) > now, EXPIRED],
  ];
  for (const [matches, reason] of checks) {
    approvals = approvals.filter(matches);
    if (!approvals.length) return { ok: false, reason };
  }
  const selected = approvals.find((a) => usedCount(store, a.id) < a.count);
  return selected ? { ok: true, id: selected.id } : { ok: false, reason: '承認の使用回数の上限に達しています。' };
}

export function authorize(cfg, store, { operation, repo, branch, sha }) {
  const result = checkApproval(cfg, store, { operation, repo, branch, sha });
  // 承認の使用記録は、AI 呼び出しの失敗件数に含めない。
  if (result.ok) store.ledgerAppend({ tool: 'approval', approval: result.id, operation, repo, branch, sha, ok: true });
  return result;
}
