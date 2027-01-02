const pacificFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export function pacificDate(nowMs) {
  const parts = Object.fromEntries(pacificFormatter.formatToParts(nowMs).map(({ type, value }) => [type, value]));
  return `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}`;
}

export function secondsToPacificMidnight(nowMs) {
  const today = pacificDate(nowMs);
  const standardMidnight = Date.parse(`${today}T08:00:00Z`) + DAY_MS;
  // 太平洋時間の 0 時は UTC の 07:00（夏時間）か 08:00（標準時）。
  const midnight = pacificDate(standardMidnight - 1) === today
    ? standardMidnight : standardMidnight - 3_600_000;
  return Math.ceil((midnight - nowMs) / 1000);
}

function normalizeIp(ip) {
  if (!ip?.includes(':')) return ip;
  const url = new URL('http://localhost');
  url.hostname = `[${ip}]`;
  if (!url.hostname.startsWith('[')) return '';
  const [left, right] = url.hostname.slice(1, -1).split('::');
  const groups = left ? left.split(':') : [];
  if (right !== undefined) {
    const tail = right ? right.split(':') : [];
    groups.push(...Array(8 - groups.length - tail.length).fill('0'), ...tail);
  }
  return groups.slice(0, 4).join(':');
}

export async function clientKeyFromIp(ip, nowMs = Date.now()) {
  const normalized = normalizeIp(ip?.trim());
  if (!normalized) return '0000000000000000';
  const bytes = new TextEncoder().encode(`${pacificDate(nowMs)}:${normalized}`);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash.subarray(0, 8), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function reserveUsage(kv, { clientKey, nowMs, limits }) {
  const minute = String(Math.floor(nowMs / MINUTE_MS)).padStart(12, '0');
  const day = pacificDate(nowMs);
  // 日付をまたいだら、前日の端末キーで今日の予約を作らない。
  if (limits.clientDate !== undefined && limits.clientDate !== day) {
    return { ok: false, code: 'limiter_unavailable' };
  }
  const counters = [
    { prefix: 'im:', period: minute, suffix: `:${clientKey}`, max: limits.perIpMinute, code: 'rate_limited' },
    { prefix: 'id:', period: day, suffix: `:${clientKey}`, max: limits.perIpDaily, code: 'daily_limit' },
    { prefix: 'gm:', period: minute, suffix: '', max: limits.globalMinute, code: 'service_busy' },
    { prefix: 'gd:', period: day, suffix: '', max: limits.globalDaily, code: 'service_daily_limit' },
  ];
  const keys = counters.map(({ prefix, period, suffix }) => prefix + period + suffix);
  let remainingCleanup = 100;
  for (const { prefix, period } of counters) {
    if (!remainingCleanup) break;
    const stale = kv.list({ prefix, end: prefix + period, limit: remainingCleanup });
    for (const [key] of stale) {
      kv.delete(key);
      remainingCleanup--;
    }
  }

  const counts = keys.map(key => kv.get(key) ?? 0);
  const blocked = counters.findIndex(({ max }, index) => counts[index] >= max);
  if (blocked !== -1) {
    const period = counters[blocked].period;
    const retryAfterSeconds = period === minute
      ? Math.ceil((MINUTE_MS - nowMs % MINUTE_MS) / 1000)
      : secondsToPacificMidnight(nowMs);
    return { ok: false, code: counters[blocked].code, retryAfterSeconds };
  }
  keys.forEach((key, index) => kv.put(key, counts[index] + 1));
  return { ok: true, keys, dailyRemaining: limits.perIpDaily - counts[1] - 1 };
}

export function releaseUsage(kv, keys) {
  for (const key of keys) {
    const count = kv.get(key) ?? 0;
    if (count > 1) kv.put(key, count - 1);
    else if (count === 1) kv.delete(key);
  }
}

export function recordTokens(kv, route, { inputTokens, outputTokens }, nowMs) {
  if (!['chat', 'recommend', 'vision'].includes(route)) return;
  if (![inputTokens, outputTokens].every(n => Number.isSafeInteger(n) && n >= 0)) return;
  const key = 'tokens:' + pacificDate(nowMs) + ':' + route;
  const previous = kv.get(key) ?? { calls: 0, inputTokens: 0, outputTokens: 0 };
  kv.put(key, {
    calls: previous.calls + 1,
    inputTokens: previous.inputTokens + inputTokens,
    outputTokens: previous.outputTokens + outputTokens,
  });
}
