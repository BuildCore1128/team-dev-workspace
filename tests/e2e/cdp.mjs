// PM-owned e2e harness (Chrome DevTools Protocol over Node's built-in WebSocket). DO NOT EDIT.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export function findBrowser() {
  const fromEnv = process.env.E2E_BROWSER;
  if (fromEnv) {
    if (!fs.existsSync(fromEnv)) throw new Error(`E2E_BROWSER does not exist: ${fromEnv}`);
    return fromEnv;
  }
  const candidates = [];
  if (process.platform === 'win32') {
    for (const base of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]) {
      if (!base) continue;
      candidates.push(
        path.join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      );
    }
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else {
    for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']) {
      const r = spawnSync('which', [name], { encoding: 'utf8' });
      if (r.status === 0 && r.stdout.trim()) candidates.push(r.stdout.trim());
    }
  }
  const found = candidates.find((c) => fs.existsSync(c));
  if (!found) {
    throw new Error('No Chrome/Edge found. Install one or set E2E_BROWSER=<path to chrome/msedge executable>.');
  }
  return found;
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Set();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
        else p.resolve(msg.result);
      } else {
        for (const l of [...this.listeners]) l(msg);
      }
    });
    ws.addEventListener('close', () => {
      for (const p of this.pending.values()) p.reject(new Error(`connection closed during ${p.method}`));
      this.pending.clear();
    });
  }

  send(method, params = {}, sessionId) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

export class Browser {
  static async launch() {
    const exe = findBrowser();
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recipe-e2e-'));
    const proc = spawn(exe, [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-sync',
      '--disable-background-networking',
      '--mute-audio',
      '--hide-scrollbars',
      `--user-data-dir=${userDataDir}`,
      '--remote-debugging-port=0',
      'about:blank',
    ], { stdio: 'ignore', windowsHide: true });
    let exited = null;
    proc.on('exit', (code) => { exited = code; });

    const portFile = path.join(userDataDir, 'DevToolsActivePort');
    const deadline = Date.now() + 20000;
    let info = null;
    while (Date.now() < deadline) {
      if (exited !== null) throw new Error(`browser exited early (code ${exited}): ${exe}`);
      if (fs.existsSync(portFile)) {
        const lines = fs.readFileSync(portFile, 'utf8').split(/\r?\n/);
        if (lines[0] && lines[1]) { info = { port: Number(lines[0]), wsPath: lines[1] }; break; }
      }
      await sleep(100);
    }
    if (!info) { proc.kill(); throw new Error('timed out waiting for the browser DevTools port'); }

    const ws = new WebSocket(`ws://127.0.0.1:${info.port}${info.wsPath}`);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('could not connect to DevTools')), { once: true });
    });
    const b = new Browser(exe, proc, userDataDir, new Cdp(ws));
    b.version = (await b.cdp.send('Browser.getVersion')).product;
    return b;
  }

  constructor(exe, proc, userDataDir, cdp) {
    this.exe = exe;
    this.proc = proc;
    this.userDataDir = userDataDir;
    this.cdp = cdp;
  }

  async newPage(opts = {}) {
    const { browserContextId } = await this.cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
    const { targetId } = await this.cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await this.cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const page = new Page(this, sessionId, browserContextId, targetId, opts);
    await page.init();
    return page;
  }

  async close() {
    try { await Promise.race([this.cdp.send('Browser.close'), sleep(3000)]); } catch { /* ignore */ }
    try { this.cdp.ws.close(); } catch { /* ignore */ }
    await sleep(300);
    try { this.proc.kill(); } catch { /* ignore */ }
    for (let i = 0; i < 10; i += 1) {
      try { fs.rmSync(this.userDataDir, { recursive: true, force: true }); break; } catch { await sleep(300); }
    }
  }
}

const HELPERS = String.raw`
window.__e2e = (() => {
  const sel = (id) => '[data-testid="' + id + '"]';
  const all = (id) => Array.from(document.querySelectorAll(sel(id)));
  const vis = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const shown = (id) => all(id).filter(vis);
  const pick = (id, i) => {
    const el = shown(id)[i || 0];
    if (!el) throw new Error('no visible element with data-testid="' + id + '" (index ' + (i || 0) + ')');
    return el;
  };
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (css) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000';
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
  const over = (top, bottom) => {
    const a = top[3];
    return [0, 1, 2].map((i) => top[i] * a + bottom[i] * (1 - a)).concat([1]);
  };
  const effectiveBg = (el) => {
    const stack = [];
    for (let n = el; n; n = n.parentElement) stack.push(rgba(getComputedStyle(n).backgroundColor));
    let out = [255, 255, 255, 1];
    for (let i = stack.length - 1; i >= 0; i -= 1) out = over(stack[i], out);
    return out;
  };
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  };
  return {
    exists: (id) => all(id).length,
    count: (id) => shown(id).length,
    vis: (id) => shown(id).length > 0,
    raw: (id, i) => pick(id, i).textContent.trim(),
    text: (id, i) => pick(id, i).textContent.replace(/\s+/g, ' ').trim(),
    texts: (id) => shown(id).map((e) => e.textContent.replace(/\s+/g, ' ').trim()),
    raws: (id) => shown(id).map((e) => e.textContent.trim()),
    attr: (id, name, i) => pick(id, i).getAttribute(name),
    attrs: (id, name) => shown(id).map((e) => e.getAttribute(name)),
    tag: (id, i) => pick(id, i).tagName.toLowerCase(),
    click: (id, i) => { pick(id, i).click(); return true; },
    clickCard: (recipeId) => {
      const el = shown('recipe-card').find((e) => e.getAttribute('data-recipe-id') === recipeId);
      if (!el) throw new Error('no visible recipe-card ' + recipeId);
      el.click();
      return true;
    },
    focus: (id, i) => { pick(id, i).focus(); return document.activeElement === pick(id, i); },
    setValue: (id, v) => {
      const el = pick(id);
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    },
    value: (id) => pick(id).value,
    checked: (id) => all(id).filter((e) => e.checked).map((e) => e.value),
    values: (id) => all(id).map((e) => e.value),
    labelsOf: (id) => all(id).map((e) => (e.labels && e.labels[0] ? e.labels[0].textContent.replace(/\s+/g, ' ').trim() : null)),
    setChecks: (id, values) => {
      for (const el of all(id)) {
        const want = values.includes(el.value);
        if (el.checked !== want) el.click();
      }
      return all(id).filter((e) => e.checked).map((e) => e.value);
    },
    cardsInfo: () => shown('recipe-card').map((c) => ({
      id: c.getAttribute('data-recipe-id'),
      tag: c.tagName.toLowerCase(),
      text: c.textContent.replace(/\s+/g, ' ').trim(),
      badge: Array.from(c.querySelectorAll(sel('preferred-badge'))).filter(vis).map((b) => b.textContent.trim()),
    })),
    stray: (id) => {
      const cards = shown('recipe-card');
      return shown(id).filter((b) => !cards.some((c) => c.contains(b))).length;
    },
    active: () => {
      const el = document.activeElement;
      if (!el) return null;
      return {
        testid: el.getAttribute('data-testid'),
        tag: el.tagName.toLowerCase(),
        recipeId: el.getAttribute('data-recipe-id'),
        tabindex: el.getAttribute('tabindex'),
        inSetup: !!el.closest(sel('setup-view')),
        isHeading: /^h[1-6]$/i.test(el.tagName),
        id: el.id || null,
      };
    },
    // NOTE: on an emulated mobile viewport, overflowing content widens window.innerWidth (layout viewport),
    // so overflow must be judged against clientWidth (the real device width), never innerWidth.
    metrics: () => ({
      innerWidth: window.innerWidth,
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
    }),
    heights: () => {
      const out = [];
      const targets = Array.from(document.querySelectorAll('button, input[type="text"], input[type="search"], textarea, [data-testid="recipe-card"]')).filter(vis);
      for (const el of targets) {
        const r = el.getBoundingClientRect();
        out.push({ testid: el.getAttribute('data-testid'), tag: el.tagName.toLowerCase(), text: (el.textContent || el.value || '').trim().slice(0, 20), h: Math.round(r.height * 10) / 10 });
      }
      return out;
    },
    typography: () => {
      const cs = getComputedStyle(document.body);
      const fs = parseFloat(cs.fontSize);
      const lh = cs.lineHeight === 'normal' ? NaN : parseFloat(cs.lineHeight);
      const texts = Array.from(document.querySelectorAll('p, li, label, button, h1, h2, h3, input[type="text"], textarea')).filter(vis).map((el) => {
        const c = getComputedStyle(el);
        return { tag: el.tagName.toLowerCase(), testid: el.getAttribute('data-testid'), size: parseFloat(c.fontSize) };
      });
      return { bodyFont: fs, bodyLineHeight: lh, ratio: lh / fs, small: texts.filter((t) => t.size < 16) };
    },
    contrast: () => {
      const out = [];
      const els = Array.from(document.querySelectorAll('body, p, li, label, button, h1, h2, h3, span, [data-testid="recipe-card"]')).filter(vis);
      for (const el of els) {
        if (!el.textContent.trim()) continue;
        const fg = over(rgba(getComputedStyle(el).color), effectiveBg(el));
        const bg = effectiveBg(el);
        const a = lum(fg); const b = lum(bg);
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        out.push({ tag: el.tagName.toLowerCase(), testid: el.getAttribute('data-testid'), text: el.textContent.trim().slice(0, 16), ratio: Math.round(ratio * 100) / 100 });
      }
      return out;
    },
    a11y: () => {
      const issues = [];
      for (const el of Array.from(document.querySelectorAll('input, textarea, select')).filter(vis)) {
        const labelled = (el.labels && el.labels.length > 0) || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby');
        if (!labelled) issues.push('control without label: ' + (el.getAttribute('data-testid') || el.outerHTML.slice(0, 40)));
      }
      for (const el of Array.from(document.querySelectorAll('button')).filter(vis)) {
        const name = (el.textContent || '').trim() || el.getAttribute('aria-label');
        if (!name) issues.push('button without name');
      }
      const h1 = Array.from(document.querySelectorAll('h1')).filter(vis);
      if (h1.length !== 1) issues.push('visible h1 count = ' + h1.length);
      if (document.documentElement.lang !== 'ja') issues.push('html lang is not ja');
      return issues;
    },
  };
})();
`;

export class Page {
  constructor(browser, sessionId, contextId, targetId, opts) {
    this.browser = browser;
    this.cdp = browser.cdp;
    this.sessionId = sessionId;
    this.contextId = contextId;
    this.targetId = targetId;
    this.opts = opts;
    this.problems = [];
    this.requests = [];
    this.waiters = [];
    this.off = this.cdp.on((m) => this.#onEvent(m));
  }

  #onEvent(m) {
    if (m.sessionId !== this.sessionId) return;
    const p = m.params || {};
    switch (m.method) {
      case 'Runtime.exceptionThrown':
        this.problems.push(`exception: ${p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text}`);
        break;
      case 'Runtime.consoleAPICalled':
        if (['error', 'warning', 'assert'].includes(p.type)) {
          this.problems.push(`console.${p.type}: ${(p.args || []).map((a) => a.value ?? a.description ?? '').join(' ')}`);
        }
        break;
      case 'Log.entryAdded':
        if (['error', 'warning'].includes(p.entry.level)) this.problems.push(`log.${p.entry.level}(${p.entry.source}): ${p.entry.text} ${p.entry.url ?? ''}`);
        break;
      case 'Network.requestWillBeSent': {
        const url = p.request.url;
        this.requests.push(url);
        const ok = url.startsWith('data:') || url.startsWith('about:') || (this.opts.origin && url.startsWith(this.opts.origin)) || (this.opts.allowFile && url.startsWith('file:'));
        if (!ok) this.problems.push(`unexpected request: ${url}`);
        break;
      }
      case 'Network.responseReceived':
        if (p.response.status >= 400) this.problems.push(`HTTP ${p.response.status}: ${p.response.url}`);
        break;
      case 'Network.loadingFailed':
        if (!p.canceled) this.problems.push(`request failed: ${p.errorText} ${p.requestId}`);
        break;
      default:
        break;
    }
    for (const w of [...this.waiters]) if (w.method === m.method) { this.waiters.splice(this.waiters.indexOf(w), 1); w.resolve(p); }
  }

  send(method, params) { return this.cdp.send(method, params, this.sessionId); }

  async init() {
    await Promise.all([
      this.send('Page.enable'), this.send('Runtime.enable'), this.send('Log.enable'), this.send('Network.enable'),
    ]);
    const vp = this.opts.viewport || { width: 1000, height: 800, mobile: false };
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: vp.width, height: vp.height, deviceScaleFactor: vp.mobile ? 2 : 1, mobile: !!vp.mobile,
    });
    await this.send('Page.addScriptToEvaluateOnNewDocument', { source: HELPERS });
    if (this.opts.initScript) await this.send('Page.addScriptToEvaluateOnNewDocument', { source: this.opts.initScript });
  }

  waitEvent(method, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const w = { method, resolve };
      this.waiters.push(w);
      setTimeout(() => {
        const i = this.waiters.indexOf(w);
        if (i >= 0) { this.waiters.splice(i, 1); reject(new Error(`timeout waiting for ${method}`)); }
      }, timeout).unref();
    });
  }

  async goto(url) {
    const loaded = this.waitEvent('Page.loadEventFired');
    const r = await this.send('Page.navigate', { url });
    if (r.errorText) throw new Error(`navigation failed: ${r.errorText} (${url})`);
    await loaded;
  }

  async reload() {
    const loaded = this.waitEvent('Page.loadEventFired');
    await this.send('Page.reload');
    await loaded;
  }

  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails.exception?.description ?? r.exceptionDetails.text;
      throw new Error(`eval failed: ${expression}\n  -> ${d}`);
    }
    return r.result.value;
  }

  async waitFor(expression, { timeout = 5000, message } = {}) {
    const end = Date.now() + timeout;
    let last;
    while (Date.now() < end) {
      try {
        last = await this.eval(expression);
        if (last) return last;
      } catch (e) { last = e.message; }
      await sleep(40);
    }
    throw new Error(`timed out waiting for: ${message || expression}${last !== undefined ? ` (last: ${JSON.stringify(last)})` : ''}`);
  }

  async type(text) { await this.send('Input.insertText', { text }); }

  async key(name) {
    const map = {
      Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
      Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
      Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
    };
    const k = map[name];
    if (!k) throw new Error(`unknown key ${name}`);
    await this.send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...k });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k.key, code: k.code, windowsVirtualKeyCode: k.windowsVirtualKeyCode });
  }

  async screenshot(file) {
    const r = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  }

  async close() {
    this.off();
    try { await this.cdp.send('Target.closeTarget', { targetId: this.targetId }); } catch { /* ignore */ }
    try { await this.cdp.send('Target.disposeBrowserContext', { browserContextId: this.contextId }); } catch { /* ignore */ }
  }
}
