import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { after, test } from 'node:test';
import { Browser } from './cdp.mjs';

const path = '/team-dev-workspace/';
const mime = { html: 'text/html', css: 'text/css', js: 'text/javascript' };
const assets = new Map([
  'index.html', 'chat.html', 'styles.css',
  'src/catalog.js', 'src/segment.js', 'src/search.js', 'src/planner.js', 'src/storage.js', 'src/app.js',
  'i18n/i18n-core.js', 'i18n/m-static.js', 'i18n/m-app.js', 'i18n/m-ai.js', 'i18n/m-pantry.js',
  'i18n/m-plan.js', 'i18n/m-health.js', 'i18n/m-data.js', 'i18n/i18n.js', 'i18n/i18n.css',
  'chat/config.js', 'chat/chat-core.js', 'chat/chat.js', 'chat/chat.css',
  'recommend/config.js', 'recommend/recommend-core.js', 'recommend/recommend.js', 'recommend/recommend.css',
  'pantry/pantry-core.js', 'pantry/pantry.js', 'pantry/pantry.css',
  'photo/photo-core.js', 'photo/photo.js', 'photo/photo.css',
  'profile/profile-core.js', 'profile/profile-ui-core.js', 'profile/profile.js', 'profile/profile.css',
  'plan/plan-core.js', 'plan/plan-ui-core.js', 'plan/plan.js', 'plan/plan.css',
  'shopping/shopping-core.js', 'shopping/shopping.js', 'shopping/shopping.css',
  'nutrition/nutrition-core.js', 'substitute/substitute-core.js',
  'detail/detail-health-core.js', 'detail/detail-health.js', 'detail/detail-health.css',
].map((name) => [path + name, {
  type: mime[name.split('.').at(-1)], body: readFileSync(new URL('../../' + name, import.meta.url)),
}]));

const browser = await Browser.launch();
after(() => browser.close());
const server = http.createServer((req, res) => {
  const asset = assets.get(req.url);
  if (req.method !== 'GET' || !asset) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': asset.type + '; charset=utf-8', 'cache-control': 'no-store' });
  res.end(asset.body);
});
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
after(() => new Promise((resolve) => server.close(resolve)));
const origin = 'http://127.0.0.1:' + server.address().port;
const url = (page) => origin + path + page;

async function open(t, { storageBlocked = false } = {}) {
  const initScript = [
    'window.__RECOMMEND_AI_DISABLED__ = true;',
    "Object.defineProperty(Navigator.prototype, 'language', { get: () => 'en-US' });",
    "Object.defineProperty(Navigator.prototype, 'languages', { get: () => ['en-US'] });",
    storageBlocked ? "Storage.prototype.setItem = () => { throw new Error('storage disabled'); };" : '',
  ].join('\n');
  const page = await browser.newPage({ origin, viewport: { width: 360, height: 800, mobile: true }, initScript });
  t.after(async () => {
    try {
      assert.deepEqual(page.problems, []);
      assert.ok(page.requests.every((request) => request === 'data:,' ||
        (request.startsWith(origin) && assets.has(request.slice(origin.length)))));
    } finally {
      await page.close();
    }
  });
  await page.goto(url('index.html'));
  return page;
}

const browserState = (page) => page.eval(`(() => ({
  language: document.documentElement.lang,
  selected: document.querySelector('#ui-lang').value,
  title: document.title,
  description: document.querySelector('meta[name="description"]').content,
}))()`);

async function selectLanguage(page, code) {
  await page.eval('(() => { const s = document.getElementById("ui-lang"); s.focus(); s.value = ' +
    JSON.stringify(code) + '; s.dispatchEvent(new Event("change", { bubbles: true })); })()');
  assert.equal(await page.eval('document.activeElement.id'), 'ui-lang');
}

async function auditMobile(page) {
  const dimensions = await page.eval(`(() => {
    const select = document.getElementById('ui-lang');
    const rect = select.getBoundingClientRect();
    return {
      width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth,
      font: parseFloat(getComputedStyle(select).fontSize), height: rect.height, left: rect.left, right: rect.right,
    };
  })()`);
  assert.equal(dimensions.width, 360);
  assert.equal(dimensions.scroll, dimensions.width);
  assert.ok(dimensions.font >= 16 && dimensions.height >= 44);
  assert.ok(dimensions.left >= 0 && dimensions.right <= dimensions.width);
}

test('S1: starts in Japanese with the original text at 360px regardless of browser locale', async (t) => {
  const page = await open(t);
  assert.deepEqual(await browserState(page), {
    language: 'ja', selected: 'ja', title: '冷蔵庫にあるもので、何作る？',
    description: '家にある食材と調味料から、今日作れる料理を探すWebアプリです。',
  });
  assert.equal(await page.eval('document.querySelector("h1").textContent'), '冷蔵庫にあるもので、何作る？');
  assert.equal(await page.eval('__e2e.raw("setup-save")'), '設定を保存する');
  assert.equal(await page.eval('document.querySelector(\'label[for="ui-lang"]\').textContent'), '言語 / Language');
  await auditMobile(page);
});

test('S3: language persists through reload, chat and back to search', async (t) => {
  const page = await open(t);
  await selectLanguage(page, 'en');
  const english = {
    language: 'en', selected: 'en', title: "What can I cook with what's in my fridge?",
    description: 'Find recipes you can make today with the ingredients and seasonings you have at home.',
  };
  assert.deepEqual(await browserState(page), english);
  assert.equal(await page.eval('__e2e.raw("setup-save")'), 'Save settings');
  await auditMobile(page);
  await page.reload();
  assert.deepEqual(await browserState(page), english);
  await page.goto(url('chat.html'));
  assert.deepEqual(await browserState(page), {
    language: 'en', selected: 'en', title: "Ask AI — What can I cook with what's in my fridge?",
    description: 'AI provides the answers. It can make mistakes, so use them as a reference.',
  });
  assert.equal(await page.eval('__e2e.raw("back-to-search")'), 'Back to recipe search');
  await selectLanguage(page, 'zh');
  await auditMobile(page);
  await page.goto(url('index.html'));
  assert.deepEqual(await browserState(page), {
    language: 'zh-Hans', selected: 'zh', title: '冰箱里的食材能做什么菜？',
    description: '用家中现有的食材和调味料查找今天能做的菜。',
  });
});

test('S3: a storage write failure still changes the current page', async (t) => {
  const page = await open(t, { storageBlocked: true });
  await selectLanguage(page, 'ko');
  assert.equal((await browserState(page)).language, 'ko');
  assert.equal(await page.eval('__e2e.raw("setup-save")'), '설정 저장');
  assert.equal(await page.eval('localStorage.getItem("recipe-app:lang:v1")'), null);
  await auditMobile(page);
  await page.reload();
  assert.equal((await browserState(page)).selected, 'ja');
});
