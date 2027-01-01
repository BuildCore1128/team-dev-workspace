// テスト専用: 実機の検証で「最初の実装だけ、わざと間違える」ために、codex の呼び出しを仲介する。
//   最初の WRAP_FAULT_CALLS 回は、偽の codex（fake-agent.mjs。WRAP_FAULT_SCENARIO の筋書きどおりに間違った実装を書く）を呼ぶ。
//   それ以降は、本物の codex を、受け取った引数・標準入力のまま呼ぶ。
// 目的: 「ゲートが落ちる → 本物の Claude が修正指示を書く → 本物の Codex が直す → ゲート合格 → 検収」という失敗からの回復を、実機で確かめる。
// 間違いを入れるのは最初の 1 回だけで、それ以外（指示書・テスト・修正指示・直す実装・検収）はすべて本物。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveCodex } from '../lib/agents.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const { WRAP_COUNTER: counterFile, WRAP_FAULT_SCENARIO: scenario } = process.env;
const faultCalls = Number(process.env.WRAP_FAULT_CALLS || 1);
if (!counterFile || !scenario) { console.error('WRAP_COUNTER と WRAP_FAULT_SCENARIO が必要です'); process.exit(97); }

let n = 0;
try { n = Number(fs.readFileSync(counterFile, 'utf8')) || 0; } catch { /* 初回 */ }
fs.writeFileSync(counterFile, String(n + 1));

const input = fs.readFileSync(0);
const useFake = n < faultCalls;
const target = useFake ? { cmd: process.execPath, args: [path.join(here, 'fake-agent.mjs'), 'codex'] } : resolveCodex({});
const env = useFake ? { ...process.env, FAKE_SCENARIO: scenario } : process.env;
const r = spawnSync(target.cmd, [...target.args, ...process.argv.slice(2)], { input, env, stdio: ['pipe', 'inherit', 'inherit'], windowsHide: true, maxBuffer: 1 << 28 });
process.exit(r.status ?? 1);
