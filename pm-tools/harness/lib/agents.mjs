// 外部エージェントの呼び出し: Claude（企画・指示書・検収・PR 文）と Codex（実装）。
// どちらも「呼び出す前に予算を確認し、呼び出したあとに必ず台帳へ記録する」。失敗は種別に分類して例外にする。
import fs from 'node:fs';
import path from 'node:path';
import { HarnessError, ensureDir, longPath, redact } from './util.mjs';
import { exeCandidates, runChild } from './proc.mjs';

function windowsNpmBin(candidates, pkg, file, exists) {
  return candidates
    .map((candidate) => path.win32.join(path.win32.dirname(candidate), 'node_modules', pkg, 'bin', file))
    .find(exists);
}

export function selectClaude(candidates, exists, platform) {
  if (platform !== 'win32') return candidates.find(exists) || null;
  return candidates.find((file) => /\.exe$/i.test(file) && exists(file))
    || windowsNpmBin(candidates, '@anthropic-ai/claude-code', 'claude.exe', exists)
    || null;
}

export function resolveClaude(cfg) {
  if (cfg.claudeCmd) return cfg.claudeCmd;
  const exe = selectClaude(exeCandidates('claude'), fs.existsSync, process.platform);
  if (!exe) throw new HarnessError('unknown', process.platform === 'win32'
    ? 'claude.exe が PATH または npm のグローバルインストール先に見つかりません。拡張子なしのシムや .cmd からは起動できません'
    : 'claude コマンドが PATH に見つかりません');
  return { cmd: exe, args: [] };
}

export function selectCodex(candidates, exists, platform) {
  if (platform !== 'win32') {
    const executable = candidates.find(exists);
    return executable ? { cmd: executable, args: [] } : null;
  }
  const shims = candidates.filter((file) => !path.win32.extname(file) || /\.cmd$/i.test(file));
  const js = windowsNpmBin(shims, '@openai/codex', 'codex.js', exists);
  if (js) return { cmd: process.execPath, args: [js] };
  const exe = candidates.find((file) => /\.exe$/i.test(file) && exists(file));
  return exe ? { cmd: exe, args: [] } : null;
}

export function resolveCodex(cfg) {
  if (cfg.codexCmd) return cfg.codexCmd;
  const codexJs = process.env.CODEX_JS;
  const platform = process.platform;
  if (codexJs && fs.existsSync(codexJs)) return { cmd: process.execPath, args: [codexJs] };
  const candidates = platform === 'win32' ? [...exeCandidates('codex.cmd'), ...exeCandidates('codex')] : exeCandidates('codex');
  const spec = selectCodex(candidates, fs.existsSync, platform);
  if (!spec) throw new HarnessError('unknown', 'codex の実行ファイルが見つかりません。Codex をインストールするか CODEX_JS を設定してください');
  return spec;
}

const AGENT_SECRETS = {
  claude: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'],
  codex: ['OPENAI_API_KEY', 'CODEX_API_KEY'],
};

/** 子プロセスに渡す環境変数。相手に不要な鍵や、呼び出し元セッションの状態を持ち込まない。 */
export function agentEnv(tool, base = process.env) {
  const env = {};
  for (const [k, v] of Object.entries(base)) {
    if (/(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i.test(k)) {
      const name = process.platform === 'win32' ? k.toUpperCase() : k;
      if (AGENT_SECRETS[tool]?.includes(name)) env[k] = v;
      continue;
    }
    if (/^(GIT_ASKPASS|SSH_AUTH_SOCK|AWS_|AZURE_|GEMINI_|GOOGLE_|VERTEX_)/i.test(k)) continue;
    if (tool === 'claude') {
      if (/^(OPENAI_|CODEX_)/i.test(k)) continue;
      if (/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_EFFORT|CLAUDE_PID)/i.test(k) && k !== 'CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS') continue;
    } else if (tool === 'codex') {
      if (/^(ANTHROPIC_|CLAUDE)/i.test(k)) continue;
    }
    env[k] = v;
  }
  return env;
}

export function classifyClaudeError(text) {
  const t = String(text || '');
  if (/not available for this API key|model name is invalid|model_not_found|invalid model/i.test(t)) return 'model-unavailable';
  if (/error_max_budget|budget/i.test(t)) return 'budget';
  if (/\b(429|500|502|503|504|529)\b|rate.?limit|overloaded|ECONNRESET|ETIMEDOUT|fetch failed|socket hang up|temporar/i.test(t)) return 'timeout';
  if (/\b40[13]\b|unauthori[sz]ed|authentication|invalid api key/i.test(t)) return 'access';
  return 'agent-output';
}

/**
 * claude -p を 1 回呼ぶ。出力は JSON（--output-format json）。
 * tools: 使わせる組み込みツール（'' で無し）。mode: 権限モード。cwd 内だけが書き込み対象になる。
 */
export async function runClaude(ctx, o) {
  const { cfg, store } = ctx;
  const blocked = store.budgetBlock('claude');
  if (blocked) throw new HarnessError('budget', blocked);
  const spec = resolveClaude(cfg);
  const runDir = store.runDir(o.taskId);
  const base = path.join(runDir, `${o.label}`);
  const maxUsd = o.maxUsd ?? cfg.limits.claudeUsdPerCall;
  // 隔離フラグ（--safe-mode / --restricted など）は設定で決める。--bare は使わない: 実測で Write・Glob・Grep が出なくなる
  // 作業ディレクトリは正規の（8.3 短縮名を含まない）パスにする: 短縮名だと Read/Write が「疑わしいパス」として拒否される
  const cwd = o.cwd ? longPath(o.cwd) : o.cwd;
  const args = [...spec.args, '-p', ...(cfg.claudeIsolation || []), '--output-format', 'json',
    '--tools', o.tools ?? '',
    '--permission-mode', o.mode || 'default', '--permission-prompts', 'none',
    '--max-budget-usd', String(maxUsd), '--model', o.model || cfg.models.claude, '--no-session-persistence'];
  if (o.allow && o.allow.length) args.push('--allowedTools', ...o.allow);
  if (o.effort) args.push('--effort', o.effort);
  if (o.schema) args.push('--json-schema', JSON.stringify(o.schema));
  const r = await runChild({
    cmd: spec.cmd, args, cwd, input: o.prompt, env: o.env ?? agentEnv('claude'),
    timeoutMs: (o.timeoutMin ?? 10) * 60000, stdoutFile: `${base}.out.json`, stderrFile: `${base}.err.txt`,
    shouldStop: ctx.shouldStop, onSpawn: (pid) => ctx.noteChild?.(pid, `claude:${o.label}`),
  });
  ctx.clearChild?.();
  const outText = fs.readFileSync(r.stdoutFile, 'utf8');
  const errText = fs.readFileSync(r.stderrFile, 'utf8');
  fs.writeFileSync(`${base}.prompt.txt`, redact(o.prompt));
  let json = null;
  try { json = JSON.parse(outText); } catch { /* 下で処理 */ }
  const entry = { tool: 'claude', stage: o.stage, taskId: o.taskId || null, label: o.label, durationMs: r.durationMs, costUsd: json?.total_cost_usd ?? 0, model: Object.keys(json?.modelUsage || {})[0] || null, inputTokens: json?.usage?.input_tokens ?? null, outputTokens: json?.usage?.output_tokens ?? null, denials: json?.permission_denials?.length || 0 };
  const fail = (kind, message) => {
    store.ledgerAppend({ ...entry, ok: false, error: `${kind}: ${redact(message).slice(0, 300)}` });
    throw new HarnessError(kind, `claude(${o.label}): ${redact(message).slice(0, 500)}`);
  };
  if (r.stopped) fail('timeout', '緊急停止の要求により中断しました');
  if (r.timedOut) fail('timeout', `${o.timeoutMin ?? 10} 分でタイムアウトしました`);
  if (r.spawnError) fail('unknown', `起動できません: ${r.spawnError}`);
  if (!json) fail(classifyClaudeError(`${errText}${outText}`) === 'agent-output' ? 'agent-output' : classifyClaudeError(`${errText}${outText}`), `JSON を読めません（exit ${r.code}）: ${(errText || outText).trim().slice(0, 300)}`);
  if (json.is_error || json.subtype?.startsWith('error')) fail(classifyClaudeError(`${json.result} ${json.subtype}`), String(json.result || json.subtype));
  if (o.schema && (json.structured_output === undefined || json.structured_output === null)) {
    // まれに構造化出力が result 文字列に入る。読めればそれを使う
    try { json.structured_output = JSON.parse(String(json.result)); } catch { fail('agent-output', '構造化出力がありません'); }
  }
  store.ledgerAppend({ ...entry, ok: true });
  return { data: json.structured_output ?? null, text: json.result ?? '', costUsd: json.total_cost_usd ?? 0, denials: json.permission_denials || [], raw: json };
}

export function parseCodexEvents(file) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { usage: null, messages: [], failed: null }; }
  let usage = null; const messages = []; let failed = null;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (j.type === 'turn.completed' && j.usage) usage = j.usage;
    if (j.type === 'item.completed' && j.item?.type === 'agent_message') messages.push(j.item.text);
    if (j.type === 'turn.failed' || j.type === 'error') failed = j.error?.message || j.message || 'error';
  }
  return { usage, messages, failed };
}

export const effectiveTokens = (u) => (u ? Math.max(0, (u.input_tokens || 0) - (u.cached_input_tokens || 0)) + (u.output_tokens || 0) : 0);

/**
 * codex exec を 1 回呼ぶ（実装者）。作業ツリーの中だけに書き込める（workspace-write）。承認は求めない。
 * 返すのは最終メッセージ（JSON）と使用量。commit・push はプロンプトで禁止し、ゲートでも検出する。
 */
export async function runCodex(ctx, o) {
  const { cfg, store } = ctx;
  const blocked = store.budgetBlock('codex');
  if (blocked) throw new HarnessError('budget', blocked);
  const spec = resolveCodex(cfg);
  const runDir = store.runDir(o.taskId);
  const base = path.join(runDir, `${o.label}`);
  const lastFile = `${base}.last.txt`;
  try { fs.rmSync(lastFile, { force: true }); } catch { /* 無ければ良い */ }
  const args = [...spec.args, 'exec', '-C', o.cwd, '-m', cfg.models.codex, '--effort', o.effort, '-s', 'workspace-write',
    '-c', 'approval_policy="never"', '--ephemeral', '--json', '--output-schema', o.schemaFile, '-o', lastFile, '-'];
  const stallMs = (cfg.timeoutsMin.stall || 20) * 60000;
  let lastSize = -1; let lastGrowth = Date.now();
  const shouldStop = () => {
    if (ctx.shouldStop?.()) return true;
    try {
      const size = fs.statSync(`${base}.events.jsonl`).size;
      if (size !== lastSize) { lastSize = size; lastGrowth = Date.now(); }
    } catch { /* まだ無い */ }
    return Date.now() - lastGrowth > stallMs;
  };
  const r = await runChild({
    cmd: spec.cmd, args, cwd: o.cwd, input: o.prompt, env: o.env ?? agentEnv('codex'),
    timeoutMs: o.timeoutMin * 60000, stdoutFile: `${base}.events.jsonl`, stderrFile: `${base}.err.txt`,
    shouldStop, onSpawn: (pid) => ctx.noteChild?.(pid, `codex:${o.label}`), pollMs: 2000,
  });
  ctx.clearChild?.();
  fs.writeFileSync(`${base}.prompt.txt`, redact(o.prompt));
  const ev = parseCodexEvents(r.stdoutFile);
  const tokens = effectiveTokens(ev.usage);
  const entry = { tool: 'codex', stage: o.stage, taskId: o.taskId, label: o.label, durationMs: r.durationMs, effectiveTokens: tokens, inputTokens: ev.usage?.input_tokens ?? null, outputTokens: ev.usage?.output_tokens ?? null, model: cfg.models.codex };
  const fail = (kind, message) => {
    store.ledgerAppend({ ...entry, ok: false, error: `${kind}: ${redact(message).slice(0, 300)}` });
    throw new HarnessError(kind, `codex(${o.label}): ${redact(message).slice(0, 500)}`);
  };
  if (ctx.shouldStop?.() && r.stopped) fail('timeout', '緊急停止の要求により中断しました');
  if (r.timedOut) fail('timeout', `${o.timeoutMin} 分でタイムアウトしました`);
  if (r.stopped) fail('timeout', `${cfg.timeoutsMin.stall} 分間、出力が止まりました（応答なし）`);
  if (r.spawnError) fail('unknown', `起動できません: ${r.spawnError}`);
  let last = '';
  try { last = fs.readFileSync(lastFile, 'utf8'); } catch { last = ev.messages[ev.messages.length - 1] || ''; }
  if (r.code !== 0) {
    const errTail = fs.readFileSync(r.stderrFile, 'utf8').split('\n').filter((l) => !/mcp|rmcp|slack/i.test(l)).slice(-6).join(' | ');
    fail(/model.*(not|unavailable)|401|403/i.test(errTail + (ev.failed || '')) ? 'model-unavailable' : 'agent-output', `exit ${r.code} ${ev.failed || ''} ${errTail}`);
  }
  let report = null;
  try { report = JSON.parse(last); } catch { /* 下で処理 */ }
  if (!report || typeof report !== 'object') fail('agent-output', `最終メッセージが JSON ではありません: ${last.slice(0, 200)}`);
  store.ledgerAppend({ ...entry, ok: true });
  return { report, usage: ev.usage, effectiveTokens: tokens, durationMs: r.durationMs };
}

export function writeSchemaFile(dir, name, schema) {
  ensureDir(dir);
  const file = path.join(dir, name);
  fs.writeFileSync(file, `${JSON.stringify(schema, null, 2)}\n`);
  return file;
}
