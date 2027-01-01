// 共通部品: エラー型、原子的な JSON 書き込み、JSONL 追記、秘密情報のマスク。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export class HarnessError extends Error {
  /** @param {string} kind 'locked' | 'model-unavailable' | 'budget' | 'access' | 'timeout' | 'agent-output' | 'git' | 'bad-transition' | 'state-corrupt' | 'secret' | 'spec-invalid' | 'unknown' */
  constructor(kind, message, extra = {}) {
    super(message);
    this.name = 'HarnessError';
    this.kind = kind;
    Object.assign(this, extra);
  }
}

export const nowIso = () => new Date().toISOString();
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const ensureDir = (dir) => { fs.mkdirSync(dir, { recursive: true }); return dir; };
export const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

export function localDay(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

function blockingSleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Windows では、ウイルス対策ソフトや読み取り側が掴んでいる間、rename が EPERM/EBUSY になることがある。
function renameWithRetry(from, to) {
  let last;
  for (let i = 0; i < 8; i += 1) {
    try { fs.renameSync(from, to); return; } catch (e) {
      last = e;
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      blockingSleep(40 * (i + 1));
    }
  }
  throw last;
}

/** 一時ファイルに書いて fsync し、rename で置き換える。途中で落ちても、元のファイルは壊れない。 */
export function atomicWriteFile(file, text) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  renameWithRetry(tmp, file);
}

/** 書き換える前の版を `.bak` に残す。 */
export function atomicWriteJson(file, data) {
  if (fs.existsSync(file)) {
    try { fs.copyFileSync(file, `${file}.bak`); } catch { /* バックアップ失敗は致命的ではない */ }
  }
  atomicWriteFile(file, `${JSON.stringify(data, null, 2)}\n`);
}

/** 本体が読めなければ `.bak` を読む。どちらも無ければ fallback（未指定なら例外）。 */
export function readJson(file, fallback) {
  let corrupt = false;
  for (const f of [file, `${file}.bak`]) {
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    try { return JSON.parse(text); } catch { corrupt = true; }
  }
  if (corrupt) throw new HarnessError('state-corrupt', `${file} も ${file}.bak も JSON として読めません`);
  if (fallback !== undefined) return fallback;
  throw new HarnessError('state-corrupt', `${file} がありません`);
}

export function appendJsonl(file, obj) {
  ensureDir(path.dirname(file));
  fs.appendFileSync(file, `${JSON.stringify(obj)}\n`);
}

export function readJsonl(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { /* 途中で切れた最終行は読み飛ばす */ }
  }
  return rows;
}

// ---------- 秘密情報の検出とマスク ----------
export const SECRET_PATTERNS = [
  ['anthropic/openai 形式のキー', /\bsk-[A-Za-z0-9_-]{16,}/],
  ['GitHub トークン', /\bgh[pousr]_[A-Za-z0-9]{20,}/],
  ['GitHub fine-grained トークン', /\bgithub_pat_[A-Za-z0-9_]{20,}/],
  ['AWS アクセスキー', /\bAKIA[0-9A-Z]{16}\b/],
  ['Google API キー', /\bAIza[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/],
  ['Google API キー（新形式）', /\bAQ\.[A-Za-z0-9_-]{30,}/],
  ['Google OAuth アクセストークン', /\bya29\.[A-Za-z0-9_.-]{20,}/],
  ['Google OAuth クライアントシークレット', /\bGOCSPX-[A-Za-z0-9_-]{20,}/],
  ['秘密鍵', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Bearer トークン', /\bBearer\s+[A-Za-z0-9._~+/-]{24,}/],
  ['キー代入', /\b(?:API[_-]?KEY|SECRET|TOKEN|PASSWORD)\s*[:=]\s*['"]?[A-Za-z0-9_\-./+]{16,}/i],
];
// 公開リポジトリに入れてはいけない個人情報（PC 内のパス、メールアドレス）
export const PII_PATTERNS = [
  ['Windows のユーザーパス', /[A-Za-z]:[\\/]+Users[\\/]+[A-Za-z0-9._~-]+/i],
];
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// 公開してよいアドレス: noreply 系（commit のトレーラー）、GitHub の noreply、例示用ドメイン
const EMAIL_ALLOWED = [/^noreply@/i, /@users\.noreply\.github\.com$/i, /@example\.(?:com|org|net|invalid)$/i];
const emailLeaks = (text) => [...String(text).matchAll(EMAIL_RE)].map((m) => m[0]).filter((e) => !EMAIL_ALLOWED.some((re) => re.test(e)));

/** 文字列中の秘密情報らしきものと、環境変数の秘密値を伏せ字にする（ログ用）。 */
export function redact(text, env = process.env) {
  let out = String(text ?? '');
  for (const [name, value] of Object.entries(env)) {
    if (/(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i.test(name) && typeof value === 'string' && value.length >= 8) {
      out = out.split(value).join('[REDACTED]');
    }
  }
  for (const [, re] of SECRET_PATTERNS) out = out.replace(new RegExp(re.source, `${re.flags.replace('g', '')}g`), '[REDACTED]');
  return out;
}

export function findLeaks(text) {
  const hits = [];
  const mails = emailLeaks(text);
  if (mails.length) hits.push({ name: 'メールアドレス', sample: `${mails[0].slice(0, 6)}…（${mails[0].length} 文字）` });
  for (const [name, re] of [...SECRET_PATTERNS, ...PII_PATTERNS]) {
    const m = String(text).match(re);
    if (m) hits.push({ name, sample: `${m[0].slice(0, 6)}…（${m[0].length} 文字）` });
  }
  return hits;
}

/** `{{key}}` を置き換える。足りないキーは例外にして、指示書の誤りを早く見つける。 */
export function fillTemplate(template, values) {
  return template.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (_, key) => {
    if (!(key in values)) throw new HarnessError('unknown', `テンプレートのキー ${key} が渡されていません`);
    return String(values[key]);
  });
}

/** `**`、`*`、`?` だけを扱う最小の glob。パスは `/` 区切りに正規化して比較する。 */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i += 1;
        if (glob[i + 1] === '/') { i += 1; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

export const toPosix = (p) => String(p).replace(/\\/g, '/').replace(/^\.\//, '');

/**
 * Windows の 8.3 短縮名（例: C:\Users\ALICE~1\...）を含まない、正規の（長い）絶対パスにする。
 * 実測: 短縮名の作業ディレクトリでは、claude の Read/Write が「疑わしいパス」として拒否される（承認する人がいないので失敗する）。
 * まだ存在しないパスは、存在する一番近い親を正規化して、残りをつなぐ。シンボリックリンクも解決する。
 */
export function longPath(p) {
  if (!p) return p;
  const abs = path.resolve(String(p));
  let head = abs; const rest = [];
  while (!fs.existsSync(head)) {
    const up = path.dirname(head);
    if (up === head) return abs;
    rest.unshift(path.basename(head)); head = up;
  }
  let real;
  try { real = fs.realpathSync.native(head); } catch { return abs; }
  return rest.length ? path.join(real, ...rest) : real;
}

/** child が parent の中（同じ場所を含む）にあるか。短縮名と長い名前の違いは吸収する。 */
export function isInside(parent, child) {
  const rel = path.relative(longPath(parent).toLowerCase(), longPath(child).toLowerCase());
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export const matchesAny = (file, globs) => globs.some((g) => globToRegExp(g).test(toPosix(file)));

/** 2 つのパス（または glob）が、同じファイルを指しうるか。衝突の検出に使う（広めに判定する）。 */
export function overlapsGlob(a, b) {
  const x = toPosix(a); const y = toPosix(b);
  return x === y || globToRegExp(x).test(y) || globToRegExp(y).test(x);
}
