import { DurableObject } from 'cloudflare:workers';
import { releaseUsage, reserveUsage } from './counters.mjs';

export class UsageLimiter extends DurableObject {
  reserve(clientKey, limits) {
    const storage = this.ctx.storage;
    return storage.transactionSync(() => reserveUsage(storage.kv, { clientKey, nowMs: Date.now(), limits }));
  }

  release(keys) {
    const storage = this.ctx.storage;
    storage.transactionSync(() => releaseUsage(storage.kv, keys));
  }
}
