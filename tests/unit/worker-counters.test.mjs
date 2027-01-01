import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { clientKeyFromIp, pacificDate, releaseUsage, reserveUsage, secondsToPacificMidnight } from '../../worker/src/counters.mjs';

class KV extends Map {
  put(key, value) { this.set(key, value); }
  list({ prefix, end, limit }) {
    assert.ok(prefix && end.startsWith(prefix) && limit >= 1 && limit <= 100);
    return [...this.keys()].sort().filter(key => key.startsWith(prefix) && key < end)
      .slice(0, limit).map(key => [key, this.get(key)]);
  }
}

const clientKey = 'a0a0a0a0a0a0a0a0';
const nowMs = Date.parse('2026-07-01T07:00:12.001Z');
const ones = { perIpMinute: 1, perIpDaily: 1, globalMinute: 1, globalDaily: 1 };

test('reservation checks the four counters in order and a rejection increases none', () => {
  const kv = new KV();
  const limits = { ...ones };
  const reserve = () => reserveUsage(kv, { clientKey, nowMs, limits });
  const first = reserve();
  assert.equal(first.ok, true);
  assert.equal(first.dailyRemaining, 0);
  assert.equal(new Set(first.keys).size, 4);
  const before = [...kv.entries()];
  assert.deepEqual([...kv.values()], [1, 1, 1, 1]);
  for (const [name, code, retryAfterSeconds] of [
    ['perIpMinute', 'rate_limited', 48],
    ['perIpDaily', 'daily_limit', 86_388],
    ['globalMinute', 'service_busy', 48],
    ['globalDaily', 'service_daily_limit', 86_388],
  ]) {
    assert.deepEqual(reserve(), { ok: false, code, retryAfterSeconds });
    assert.deepEqual([...kv.entries()], before);
    limits[name]++;
  }
});

test('clients have independent counters and share the global counters', () => {
  const kv = new KV();
  const limits = { ...ones, globalMinute: 2, globalDaily: 2 };
  const reserve = clientKey => reserveUsage(kv, { clientKey, nowMs, limits });
  const first = reserve('first');
  const second = reserve('second');
  assert.ok(first.ok && second.ok);
  assert.deepEqual(first.keys.filter(key => second.keys.includes(key)), first.keys.slice(2));
  assert.equal(reserve('first').code, 'rate_limited');
  assert.equal(reserve('third').code, 'service_busy');
  assert.deepEqual([...kv.values()].sort(), [1, 1, 1, 1, 2, 2]);
  releaseUsage(kv, first.keys);
  assert.deepEqual([...kv.values()], [1, 1, 1, 1]);
  releaseUsage(kv, second.keys);
  releaseUsage(kv, second.keys);
  assert.equal(kv.size, 0);
});

test('fixed minute slots change at :00 and Pacific daily slots change at local midnight', () => {
  const kv = new KV();
  const limits = { ...ones, perIpDaily: 10, globalDaily: 10 };
  const before = Date.parse('2026-07-01T07:00:59.999Z');
  const first = reserveUsage(kv, { clientKey, nowMs: before, limits });
  assert.deepEqual(reserveUsage(kv, { clientKey, nowMs: before, limits }), {
    ok: false, code: 'rate_limited', retryAfterSeconds: 1,
  });
  const second = reserveUsage(kv, { clientKey, nowMs: before + 1, limits });
  assert.ok(second.ok);
  assert.equal(second.dailyRemaining, 8);
  releaseUsage(kv, first.keys.slice(0, 1));
  assert.equal(kv.get(second.keys[0]), 1);

  const daily = new KV();
  const midnight = Date.parse('2026-07-01T07:00:00Z');
  const dailyLimits = { ...ones, perIpMinute: 5 };
  const reserveDay = nowMs => reserveUsage(daily, { clientKey, nowMs, limits: dailyLimits });
  assert.equal(reserveDay(midnight - 1).dailyRemaining, 0);
  assert.deepEqual(reserveDay(midnight - 1), { ok: false, code: 'daily_limit', retryAfterSeconds: 1 });
  assert.equal(reserveDay(midnight).dailyRemaining, 0);
  const beforeMismatch = [...daily];
  const crossed = reserveUsage(daily, { clientKey, nowMs: midnight, limits: { ...dailyLimits, clientDate: '2026-06-30' } });
  assert.deepEqual(crossed, { ok: false, code: 'limiter_unavailable' });
  assert.deepEqual([...daily], beforeMismatch);
});

test('Pacific dates and retry durations follow the spring and fall DST transitions', () => {
  for (const [instant, date, seconds] of [
    ['2026-03-08T07:59:59.999Z', '2026-03-07', 1],
    ['2026-03-08T08:00:00Z', '2026-03-08', 23 * 3600],
    ['2026-03-09T06:59:59Z', '2026-03-08', 1],
    ['2026-03-09T07:00:00Z', '2026-03-09', 24 * 3600],
    ['2026-11-01T06:59:59Z', '2026-10-31', 1],
    ['2026-11-01T07:00:00Z', '2026-11-01', 25 * 3600],
    ['2026-11-02T07:59:59.250Z', '2026-11-01', 1],
    ['2026-11-02T08:00:00Z', '2026-11-02', 24 * 3600],
  ]) {
    const timestamp = Date.parse(instant);
    assert.equal(pacificDate(timestamp), date, instant);
    assert.equal(secondsToPacificMidnight(timestamp), seconds, instant);
  }
});

test('cleanup ranges delete at most 100 stale keys on each reservation', () => {
  const kv = new KV();
  const minute = Math.floor(nowMs / 60_000);
  const stale = [
    ...Array.from({ length: 60 }, (_, index) => `im:${String(minute - 1).padStart(12, '0')}:${index}`),
    ...Array.from({ length: 65 }, (_, index) => `id:2026-06-30:${index}`),
    `gm:${String(minute - 1).padStart(12, '0')}`,
    'gd:2026-06-30',
  ];
  const live = [`im:${String(minute).padStart(12, '0')}:other`, 'id:2026-07-01:other', 'gd:2026-07-02'];
  for (const key of [...stale, ...live]) kv.put(key, 1);
  assert.ok(reserveUsage(kv, { clientKey, nowMs, limits: ones }).ok);
  assert.equal(stale.filter(key => kv.has(key)).length, 27);
  assert.equal(reserveUsage(kv, { clientKey, nowMs, limits: ones }).code, 'rate_limited');
  assert.ok(live.every(key => kv.has(key)));
  assert.ok(stale.every(key => !kv.has(key)));
});

test('client keys use a daily SHA-256 prefix and use only the IPv6 /64', async () => {
  const ip = '192.0.2.15';
  const ipv4 = await clientKeyFromIp(ip, nowMs);
  assert.equal(ipv4, createHash('sha256').update(`2026-07-01:${ip}`).digest('hex').slice(0, 16));
  assert.notEqual(ipv4, await clientKeyFromIp(ip, nowMs - 60_000));
  const ipv6 = await clientKeyFromIp('2001:0DB8:0000:00ab:0000:0000:0000:0001', nowMs);
  assert.equal(ipv6, await clientKeyFromIp('2001:db8:0:ab:ffff::1', nowMs));
  assert.equal(await clientKeyFromIp('2001:db8::1', nowMs), await clientKeyFromIp('2001:0db8:0:0:11::2', nowMs));
  assert.notEqual(ipv6, await clientKeyFromIp('2001:db8:0:ac::1', nowMs));
  assert.match(ipv6, /^[a-f0-9]{16}$/);
  const missing = await clientKeyFromIp(null, nowMs);
  assert.match(missing, /^[a-f0-9]{16}$/);
  assert.equal(missing, await clientKeyFromIp('', nowMs));
  const result = reserveUsage(new KV(), { clientKey: ipv4, nowMs, limits: ones });
  assert.ok(result.keys.every(key => !key.includes(ip)));
});
