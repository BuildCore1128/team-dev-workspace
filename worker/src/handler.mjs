import { readConfig } from './config.mjs';
import { clientKeyFromIp, pacificDate } from './counters.mjs';
import { ERRORS } from './errors.mjs';
import { askGemini } from './gemini.mjs';
import { createProvider } from './providers/index.mjs';
import { RECOMMEND_SYSTEM_INSTRUCTION } from './recommend/prompt.mjs';
import { validateRecommendBody } from './recommend/request.mjs';
import { RECOMMEND_SCHEMA } from './recommend/schema.mjs';
import { selectedSeasonings } from './recommend/seasonings.mjs';
import { validateRecommendation } from './recommend/semantic.mjs';
import { validateBody } from './validate.mjs';
import { buildVisionPrompt, VISION_SYSTEM_INSTRUCTION } from './vision/prompt.mjs';
import { MAX_VISION_BODY_BYTES, validateVisionBody } from './vision/request.mjs';
import { VISION_SCHEMA } from './vision/schema.mjs';
import { validateVisionResult } from './vision/semantic.mjs';

const MAX_BODY_BYTES = 16 * 1024;
const SHARED_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  Vary: 'Origin',
};
const getGlobalLimiter = env => env.USAGE_LIMITER.getByName('global');

async function readBody(request, maxBytes) {
  if (Number(request.headers.get('Content-Length')) > maxBytes) return null;
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return bytes.subarray(0, length);
      if (length + value.byteLength > maxBytes) {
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

async function recommend(config, { request, seasonings, genres }, fetch) {
  const result = await createProvider(config, fetch).generateStructured({
    system: RECOMMEND_SYSTEM_INSTRUCTION,
    user: JSON.stringify({
      request,
      seasonings: selectedSeasonings(seasonings).map(({ names }, i) => ({ id: 's' + (i + 1), names })),
      genres,
    }),
    schema: RECOMMEND_SCHEMA,
    maxOutputTokens: 3072,
    temperature: 0.4,
  });
  if (!result.ok) return result;

  const checked = validateRecommendation(result.data, request, seasonings);
  if (!checked) return { code: 'ai_no_answer' };
  const { provider, model, usage } = result;
  return { recommendation: { ...checked, meta: { provider, model, ...usage } } };
}

async function recognize(config, { kind, image }, fetch) {
  const result = await createProvider(config, fetch).generateStructured({
    system: VISION_SYSTEM_INSTRUCTION,
    user: buildVisionPrompt(kind),
    schema: VISION_SCHEMA,
    image,
    maxOutputTokens: 8192,
    temperature: 0,
  });
  if (!result.ok) return result;

  const checked = validateVisionResult(result.data);
  if (!checked) return { code: 'ai_no_answer' };
  const { status, candidates, ignored, notices } = checked;
  const { provider, model, usage } = result;
  return { vision: { status, kind, candidates, ignored, notices, meta: { provider, model, ...usage } } };
}

export async function handle(request, env, deps = {}) {
  const headers = new Headers(SHARED_HEADERS);
  let limiter;
  let reservedKeys;

  function fail(code, retryAfterSeconds) {
    const [status, message] = ERRORS[code];
    const error = { code: code === 'invalid_request_image' ? 'invalid_request' : code, message };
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
    const isVision = path === '/api/vision';
    const isRecommend = path === '/api/recommend';
    const knownPath = isVision || isRecommend || path === '/api/chat' || path === '/api/health';
    const method = request.method;
    if (method === 'OPTIONS' && knownPath) {
      if (!allowedOrigin) return fail('origin_not_allowed');
      headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      headers.set('Access-Control-Allow-Headers', 'Content-Type');
      headers.set('Access-Control-Max-Age', '600');
      return new Response(null, { status: 204, headers });
    }
    if (!knownPath) return fail('not_found');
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
    const bytes = await readBody(request, isVision ? MAX_VISION_BODY_BYTES : MAX_BODY_BYTES);
    if (!bytes) return fail('payload_too_large');
    const invalidRequest = isVision ? 'invalid_request_image' : 'invalid_request';
    let body;
    try {
      body = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return fail(invalidRequest);
    }
    const validate = isVision ? validateVisionBody : isRecommend ? validateRecommendBody : validateBody;
    const input = validate(body, config.maxMessageChars);
    if (!input.ok) return fail(isVision && input.code === 'payload_too_large' ? input.code : invalidRequest);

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

    const fetch = deps.fetch ?? globalThis.fetch;
    const generate = isVision ? recognize : isRecommend ? recommend : askGemini;
    let tokens;
    const result = await generate({ ...config, onUsage: usage => { tokens = usage; } }, input, fetch);
    if (tokens) {
      try {
        const route = isVision ? 'vision' : isRecommend ? 'recommend' : 'chat';
        const task = Promise.resolve(limiter.recordTokens(route, tokens)).catch(() => {});
        if (deps.waitUntil) deps.waitUntil(task);
        else await task;
      } catch {
        // 集計の失敗で応答や利用枠を変更しない。
      }
    }
    if (result.code) {
      if (result.code !== 'ai_no_answer') await refund();
      return fail(result.code);
    }
    const usage = { dailyLimit: limits.perIpDaily, dailyRemaining: reservation.dailyRemaining };
    const response = isVision ? result.vision : isRecommend ? result.recommendation : { reply: result.reply };
    return Response.json({ ...response, usage }, { headers });
  } catch {
    await refund();
    return fail('internal_error');
  }
}
