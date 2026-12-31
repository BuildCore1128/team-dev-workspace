// 状態の保存（state.json）、イベントログ、利用量の台帳（ledger.jsonl）、緊急停止ファイル。
import fs from 'node:fs';
import path from 'node:path';
import { appendJsonl, atomicWriteJson, ensureDir, HarnessError, localDay, nowIso, readJson, readJsonl, redact } from './util.mjs';

const EMPTY = () => ({ schema: 1, seq: 0, createdAt: nowIso(), lastPlanAt: null, lastTickAt: null, lastTickId: null, activeChild: null, tasks: {} });

export class Store {
  constructor(cfg) {
    this.cfg = cfg;
    this.dir = ensureDir(cfg.stateDir);
    this.stateFile = path.join(this.dir, 'state.json');
    this.eventsFile = path.join(this.dir, 'events.jsonl');
    this.ledgerFile = path.join(this.dir, 'ledger.jsonl');
    this.lockFile = path.join(this.dir, 'tick.lock');
    this.stopFile = path.join(this.dir, 'STOP');
    this.runsDir = ensureDir(path.join(this.dir, 'runs'));
    this.reportsDir = ensureDir(path.join(this.dir, 'reports'));
    this.prsDir = ensureDir(path.join(this.dir, 'prs'));
    this.artifactsDir = ensureDir(path.join(this.dir, 'artifacts'));
  }

  load() {
    const state = readJson(this.stateFile, null);
    if (state === null) return EMPTY();
    if (state.schema !== 1) throw new HarnessError('state-corrupt', `未対応の state.json のバージョン: ${state.schema}`);
    return state;
  }

  save(state) {
    state.savedAt = nowIso();
    atomicWriteJson(this.stateFile, state);
  }

  nextTaskId(state) {
    state.seq += 1;
    return `H-${String(state.seq).padStart(4, '0')}`;
  }

  event(type, data = {}) {
    appendJsonl(this.eventsFile, { at: nowIso(), type, ...JSON.parse(redact(JSON.stringify(data))) });
  }

  // ---- 緊急停止 ----
  stopRequested() { return fs.existsSync(this.stopFile); }
  requestStop(reason = '') { fs.writeFileSync(this.stopFile, `${nowIso()} ${reason}\n`); }
  clearStop() { try { fs.unlinkSync(this.stopFile); } catch { /* 無ければ何もしない */ } }

  // ---- 利用量の台帳 ----
  ledgerAppend(entry) {
    appendJsonl(this.ledgerFile, { at: nowIso(), day: localDay(), ...entry });
  }

  ledgerRows() { return readJsonl(this.ledgerFile); }

  usageToday(day = localDay()) {
    const u = { claudeCalls: 0, claudeUsd: 0, codexCalls: 0, codexEffectiveTokens: 0, failedCalls: 0 };
    for (const r of this.ledgerRows()) {
      if (r.day !== day) continue;
      if (!r.ok) u.failedCalls += 1;
      if (r.tool === 'claude') { u.claudeCalls += 1; u.claudeUsd += r.costUsd || 0; }
      if (r.tool === 'codex') { u.codexCalls += 1; u.codexEffectiveTokens += r.effectiveTokens || 0; }
    }
    u.claudeUsd = Math.round(u.claudeUsd * 10000) / 10000;
    return u;
  }

  /** 次の AI 呼び出しを許してよいか。理由があれば文字列を返す（無ければ null）。 */
  budgetBlock(tool) {
    const L = this.cfg.limits;
    const u = this.usageToday();
    if (tool === 'claude' && u.claudeUsd >= L.claudeUsdPerDay) return `Claude の 1 日の上限に達しました（${u.claudeUsd} / ${L.claudeUsdPerDay} USD）`;
    if (tool === 'codex' && u.codexCalls >= L.codexCallsPerDay) return `Codex の 1 日の呼び出し上限に達しました（${u.codexCalls} / ${L.codexCallsPerDay}）`;
    if (tool === 'codex' && u.codexEffectiveTokens >= L.codexEffectiveTokensPerDay) return `Codex の 1 日のトークン上限に達しました（${u.codexEffectiveTokens} / ${L.codexEffectiveTokensPerDay}）`;
    return null;
  }

  tasksStartedToday(state, day = localDay()) {
    let n = 0;
    for (const t of Object.values(state.tasks)) {
      if (t.log.some((l) => l.to === 'SPECCING' && l.at && localDay(new Date(l.at)) === day && l.from === 'BACKLOG')) n += 1;
    }
    return n;
  }

  openPrCount(state) {
    return Object.values(state.tasks).filter((t) => t.stage === 'PR_OPEN' || t.stage === 'PR_PENDING').length;
  }

  runDir(taskId) { return ensureDir(path.join(this.runsDir, taskId || '_global')); }
}
