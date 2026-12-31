// 各段階の構造化出力のスキーマ。使うのは type / properties / required / items / enum / additionalProperties だけ。
const str = { type: 'string' };
const bool = { type: 'boolean' };
const strs = { type: 'array', items: str };
const obj = (props, required = Object.keys(props)) => ({ type: 'object', additionalProperties: false, required, properties: props });

export const KINDS = ['feature', 'quality', 'a11y', 'perf', 'tech', 'dx', 'docs'];

export const decisionSchema = obj({
  problem: str, options: strs, chosen: str, why: str, rejected: str, downsides: str, verification: str,
});

export const PLAN_SCHEMA = obj({
  analysis: str,
  proposals: {
    type: 'array',
    items: obj({
      title: str, slug: str, kind: { type: 'string', enum: KINDS }, size: { type: 'string', enum: ['S', 'M', 'L'] },
      priority: { type: 'integer' }, persona: str, userStory: str, problem: str, valueHypothesis: str, whyNow: str,
      touches: strs, ui: bool, risks: str, titleKo: str, whyKo: str, effectKo: str,
    }),
  },
});

export const SPEC_SCHEMA = obj({
  summary: str,
  specFile: str,
  allowedFiles: strs,
  testFiles: strs,
  decisions: { type: 'array', items: decisionSchema },
  notes: str,
});

const check = obj({ ok: bool, note: str });
export const REVIEW_SCHEMA = obj({
  verdict: { type: 'string', enum: ['APPROVED', 'REVISION_REQUIRED', 'BLOCKED'] },
  fault: { type: 'string', enum: ['none', 'implementation', 'spec-or-tests', 'environment'] },
  summary: str,
  checklist: obj({
    requirements: check, intent: check, usability: check, regression: check, readability: check, complexity: check,
    errorHandling: check, tests: check, browser: check, security: check, scope: check,
  }),
  findings: {
    type: 'array',
    items: obj({ severity: { type: 'string', enum: ['blocker', 'major', 'minor', 'nit'] }, file: str, issue: str, fix: str }),
  },
  prNotes: str,
});

export const PR_SCHEMA = obj({
  title: str, overview: str, background: str, userValue: str, implementation: str, decisions: str,
  before: str, after: str, risks: str, ceoQuestions: str, ceoSummaryKo: str,
});

// Codex の最終報告。既存の docs/prompts/report.schema.json と同じ形（strict な出力スキーマの条件を満たす）
export const CODEX_REPORT_SCHEMA = obj({
  summary: str,
  files_changed: strs,
  commands_run: { type: 'array', items: obj({ command: str, exit_code: { type: 'integer' }, result: str }) },
  deviations: strs,
  open_questions: strs,
  risks: strs,
  not_verified: strs,
});

export const CHECKLIST_LABELS = {
  requirements: '要求された機能が実装されているか',
  intent: '仕様の意図を満たしているか',
  usability: 'ユーザーにとって使いやすいか',
  regression: '既存機能を壊していないか',
  readability: 'コードの可読性が適切か',
  complexity: '不要な複雑化がないか',
  errorHandling: '異常系が考慮されているか',
  tests: 'テスト内容が十分か',
  browser: '実際にブラウザで動作するか',
  security: 'セキュリティ上の問題がないか',
  scope: '変更範囲が適切か',
};

export const PR_HEADINGS = ['概要', '背景・課題', 'ユーザーへの価値', '実装内容', '技術的な意思決定', 'Before / After', 'テスト結果', 'PMレビュー結果', 'リスク・影響範囲', 'CEOへの確認事項'];
export const SPEC_HEADINGS = ['開発目的', '背景', '対象ユーザー', 'ユーザーストーリー', '機能要件', '非機能要件', '技術的制約', '実装対象', '変更禁止範囲', '受入条件', 'テストケース', '完了条件'];

export const BRIEF_SCHEMA = obj({ rootCause: str, brief: str });
