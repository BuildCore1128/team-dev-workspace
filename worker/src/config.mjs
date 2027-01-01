const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com';
const GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_PROVIDER = 'gemini';
const SITE_HOST = 'buildcore1128.github.io';
const ALLOWED_ORIGINS = [`https://${SITE_HOST}`, 'http://127.0.0.1:8080', 'http://localhost:8080'].join(',');
const BLOCKED_COUNTRIES = 'AT,BE,BG,HR,CY,CZ,DK,EE,FI,FR,DE,GR,HU,IE,IT,LV,LT,LU,MT,NL,PL,PT,RO,SK,SI,ES,SE,IS,LI,NO,CH,GB';

function positiveInteger(value, fallback) {
  const number = typeof value === 'string' ? Number(value) : value;
  return Number.isSafeInteger(number) && number >= 1 ? number : fallback;
}

function list(value, fallback, normalize) {
  return new Set((typeof value === 'string' ? value : fallback)
    .split(',').map(item => normalize(item.trim())).filter(Boolean));
}

function apiBase(value) {
  if (typeof value !== 'string') return GEMINI_API_BASE;
  const loopback = /^http:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})$/.exec(value);
  return loopback && Number(loopback[1]) >= 1 && Number(loopback[1]) <= 65535
    ? value : GEMINI_API_BASE;
}

export function readConfig(env) {
  const modelPattern = /^[a-z0-9.\-]+$/;
  const textModel = env.GEMINI_MODEL;
  const visionModel = env.GEMINI_VISION_MODEL;
  const model = typeof textModel === 'string' && modelPattern.test(textModel) ? textModel : GEMINI_MODEL;
  const enabled = env.AI_ENABLED === undefined ? 'true' : env.AI_ENABLED;
  return {
    limits: {
      perIpMinute: positiveInteger(env.PER_IP_MINUTE_LIMIT, 5),
      perIpDaily: positiveInteger(env.PER_IP_DAILY_LIMIT, 20),
      globalMinute: positiveInteger(env.GLOBAL_MINUTE_LIMIT, 10),
      globalDaily: positiveInteger(env.GLOBAL_DAILY_LIMIT, 200),
    },
    maxMessageChars: positiveInteger(env.MAX_MESSAGE_CHARS, 200),
    aiEnabled: typeof enabled === 'string' && enabled.toLowerCase() === 'true',
    allowedOrigins: list(env.ALLOWED_ORIGINS, ALLOWED_ORIGINS, origin => origin.replace(/\/+$/, '')),
    blockedCountries: list(env.BLOCKED_COUNTRIES, BLOCKED_COUNTRIES, country => country.toUpperCase()),
    apiKey: typeof env.GEMINI_API_KEY === 'string' ? env.GEMINI_API_KEY.trim() : '',
    provider: env.AI_PROVIDER === 'gemini' ? env.AI_PROVIDER : DEFAULT_PROVIDER,
    model,
    visionModel: typeof visionModel === 'string' && modelPattern.test(visionModel) ? visionModel : model,
    apiBase: apiBase(env.GEMINI_API_BASE),
    timeoutMs: positiveInteger(env.GEMINI_TIMEOUT_MS, 25000),
  };
}
