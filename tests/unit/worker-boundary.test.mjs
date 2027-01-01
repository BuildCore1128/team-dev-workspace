import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { readConfig } from '../../worker/src/config.mjs';
import { SYSTEM_INSTRUCTION } from '../../worker/src/prompt.mjs';

const worker = new URL('../../worker/', import.meta.url);

async function sources(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'tests') {
      files.push(...await sources(new URL(entry.name + '/', directory)));
    } else if (entry.isFile() && /(?:\.[cm]?js|\.jsonc|^\.env\.example)$/.test(entry.name)
      && !/\.test\./.test(entry.name)) {
      files.push(new URL(entry.name, directory));
    }
  }
  return files;
}

test('Worker sources only use Gemini and have only approved literal destination hosts', async () => {
  const allowed = new Set(['generativelanguage.googleapis.com', '127.0.0.1', 'localhost']);
  for (const file of await sources(worker)) {
    const source = await readFile(file, 'utf8');
    assert.equal(/openai|anthropic|claude|codex|chatgpt|gpt-/i.test(source), false, file.pathname.split('/').at(-1));
    if (file.pathname.includes('/worker/src/')) {
      for (const [, host] of source.matchAll(/https?:\/\/([a-z0-9.\-]+)/gi)) assert.ok(allowed.has(host), host);
      assert.equal(source.includes('cloudflare:workers'), file.pathname.endsWith('/limiter.mjs'));
    }
  }
});

test('Wrangler has observability off, SQLite migration, a required secret and matching public vars', async () => {
  const config = JSON.parse(await readFile(new URL('wrangler.jsonc', worker), 'utf8'));
  assert.deepEqual(config.observability, { enabled: false });
  assert.deepEqual(config.migrations, [{ tag: 'v1', new_sqlite_classes: ['UsageLimiter'] }]);
  assert.deepEqual(config.durable_objects.bindings, [{ name: 'USAGE_LIMITER', class_name: 'UsageLimiter' }]);
  assert.deepEqual(config.secrets.required, ['GEMINI_API_KEY']);
  assert.deepEqual(Object.keys(config.vars).sort(), [
    'AI_ENABLED', 'ALLOWED_ORIGINS', 'BLOCKED_COUNTRIES', 'GEMINI_MODEL', 'GLOBAL_DAILY_LIMIT',
    'GLOBAL_MINUTE_LIMIT', 'MAX_MESSAGE_CHARS', 'PER_IP_DAILY_LIMIT', 'PER_IP_MINUTE_LIMIT',
  ]);
  assert.deepEqual(readConfig(config.vars), readConfig({}));
  const example = await readFile(new URL('.env.example', worker), 'utf8');
  assert.ok(example.split(/\r?\n/).includes('GEMINI_API_KEY='));
});

test('system instruction matches the specification verbatim', async () => {
  const doc = (await readFile(new URL('../../docs/AI_CHAT.md', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const gemini = doc.split('## 3. Gemini の呼び出し\n')[1].split('\n## 4.')[0];
  assert.equal(SYSTEM_INSTRUCTION, gemini.split('```text\n')[1].split('\n```')[0]);
});
