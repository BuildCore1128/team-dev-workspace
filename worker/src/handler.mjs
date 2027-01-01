import { readConfig } from './config.mjs';
import { clientKeyFromIp, pacificDate } from './counters.mjs';
import { ERRORS } from './errors.mjs';
import { askGemini } from './gemini.mjs';
import { validateBody } from './validate.mjs';

const MAX_BODY_BYTES = 16 * 1024;
const SHARED_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  Vary: 'Origin',
};
const getGlobalLimiter = env => env.USAGE_LIMITER.getByName('global');

async function readBody(request) {
  if (Number(request.headers.get('Content-Length')) > MAX_BODY_BYTES) return null;
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_BODY_BYTES);
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return bytes.subarray(0, length);
      if (length + value.byteLength > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => {});
        return null;
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}

export async function handle(request, env, deps = {}) {
  const headers = new Headers(SHARED_HEADERS);
  let limiter;
  let reservedKeys;

  function fail(code, retryAfterSeconds) {
    const [status, message] = ERRORS[code];
    const error = { code, message };
    if (retryAfterSeconds !== undefined) {
      error.retryAfterSeconds = retryAfterSeconds;
      headers.set('Retry-After', String(retryAfterSeconds));
    }
    return Response.json({ error }, { status, headers });
  }

  async function refund() {
    if (!reservedKeys) return;
    const keys = reservedKeys;
    reservedKeys = undefined;
    try {
      await limiter.release(keys);
    } catch {
      // 予約の戻しに失敗しても、元のエラーを返す。
    }
  }

  try {
    const config = readConfig(env);
    const origin = request.headers.get('Origin');
    const allowedOrigin = config.allowedOrigins.has(origin);
    if (allowedOrigin) headers.set('Access-Control-Allow-Origin', origin);

    const path = new URL(request.url).pathname;
    const method = request.method;
    if (method === 'OPTIONS' && (path === '/api/health' || path === '/api/chat')) {
      if (!allowedOrigin) return fail('origin_not_allowed');
      headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      headers.set('Access-Control-Allow-Headers', 'Content-Type');
      headers.set('Access-Control-Max-Age', '600');
      return new Response(null, { status: 204, headers });
    }
    if (path !== '/api/chat' && path !== '/api/health') return fail('not_found');
    const allowedMethod = path === '/api/health' ? 'GET' : 'POST';
    if (method !== allowedMethod) {
      headers.set('Allow', `${allowedMethod}, OPTIONS`);
      return fail('method_not_allowed');
    }
    if (path === '/api/health') return Response.json({ ok: true, aiEnabled: config.aiEnabled }, { headers });
    if (!allowedOrigin) return fail('origin_not_allowed');
    const country = request.cf?.country?.toUpperCase();
    if (country && country !== 'XX' && country !== 'T1' && config.blockedCountries.has(country)) {
      return fail('region_not_supported');
    }
    if (!config.aiEnabled) return fail('ai_disabled');
    if (!config.apiKey) return fail('ai_not_configured');

    const mediaType = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
    if (mediaType !== 'application/json') return fail('unsupported_media_type');
    const bytes = await readBody(request);
    if (!bytes) return fail('payload_too_large');
    let body;
    try {
      body = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return fail('invalid_request');
    }
    const input = validateBody(body, config.maxMessageChars);
    if (!input.ok) return fail('invalid_request');

    const nowMs = (deps.now ?? Date.now)();
    const clientKey = await clientKeyFromIp(request.headers.get('CF-Connecting-IP'), nowMs);
    const limits = { ...config.limits, clientDate: pacificDate(nowMs) };
    let reservation;
    try {
      limiter = (deps.getLimiter ?? getGlobalLimiter)(env);
      reservation = await limiter.reserve(clientKey, limits);
    } catch {
      return fail('limiter_unavailable');
    }
    if (!reservation.ok) return fail(reservation.code, reservation.retryAfterSeconds);
    reservedKeys = reservation.keys;

    const result = await askGemini(config, input, deps.fetch ?? globalThis.fetch);
    if (result.code) {
      if (result.code !== 'ai_no_answer') await refund();
      return fail(result.code);
    }
    const usage = { dailyLimit: limits.perIpDaily, dailyRemaining: reservation.dailyRemaining };
    return Response.json({ reply: result.reply, usage }, { headers });
  } catch {
    await refund();
    return fail('internal_error');
  }
}
