// リモートの最新状態の取得（読み取りだけ。`git fetch`）。失敗してもハーネスは止めない（オフラインでも動く）。
import * as G from './git.mjs';
import { nowIso } from './util.mjs';

export function syncRemote(ctx) {
  const { cfg, state, store } = ctx;
  const last = state.lastFetchAt ? Date.parse(state.lastFetchAt) : 0;
  if (Date.now() - last < cfg.fetchEveryMin * 60000) return null;
  state.lastFetchAt = nowIso();
  const r = G.git(cfg.repo, ['fetch', cfg.remote, '--prune', '--quiet'], { allowFail: true, timeout: 90000 });
  store.save(state);
  if (r.code !== 0) { store.event('fetch-failed', { err: r.err.trim().slice(0, 200) }); return `fetch 失敗（続行）: ${r.err.trim().slice(0, 120)}`; }
  return null;
}
