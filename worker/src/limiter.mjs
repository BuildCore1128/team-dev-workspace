import { DurableObject } from 'cloudflare:workers';
import { recordTokens, releaseUsage, reserveUsage } from './counters.mjs';

export class UsageLimiter extends DurableObject {
  reserve(clientKey, limits) {
    const storage = this.ctx.storage;
    return storage.transactionSync(() => reserveUsage(storage.kv, { clientKey, nowMs: Date.now(), limits }));
  }

  recordTokens(route, tokens) {
    const storage = this.ctx.storage;
    storage.transactionSync(() => recordTokens(storage.kv, route, tokens, Date.now()));
  }

  release(keys) {
    const storage = this.ctx.storage;
    storage.transactionSync(() => releaseUsage(storage.kv, keys));
  }
}
