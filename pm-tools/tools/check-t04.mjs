// PM tool (outside the repo): real-browser checks for T04 items A (focus ring by input modality) and B (text zoom).
// Uses real mouse / keyboard events through CDP (not element.click()), because :focus-visible depends on the input modality.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = process.argv[2];
if (!repo) throw new Error('usage: node check-t04.mjs <repoRoot>');
const { Browser } = await import(pathToFileURL(path.join(repo, 'tests/e2e/cdp.mjs')).href);

const results = [];
const check = (name, pass, detail = '') => { results.push(pass); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

const ring = (page, expr) => page.eval(`(() => {
  const el = ${expr};
  if (!el) return null;
  const cs = getComputedStyle(el);
  const w = parseFloat(cs.outlineWidth);
  const c = cs.outlineColor;
  const transparent = /rgba?\\(\\s*\\d+,\\s*\\d+,\\s*\\d+,\\s*0\\s*\\)/.test(c) || c === 'transparent';
  return { visible: cs.outlineStyle !== 'none' && w > 0 && !transparent, style: cs.outlineStyle, width: cs.outlineWidth, color: c,
           focusVisible: el.matches(':focus-visible'), active: document.activeElement === el };
})()`);

async function mouseClick(page, selector) {
  const r = await page.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({block:'center'}); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await page.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
  }
}
const sel = (id) => `[data-testid="${id}"]`;
const open = async (browser, url, viewport) => {
  const page = await browser.newPage({ origin: new URL(url).origin, allowFile: url.startsWith('file:'), viewport });
  await page.goto(url);
  await page.waitFor(`!!window.RecipeApp && document.readyState === 'complete'`);
  return page;
};

const browser = await Browser.launch();
const url = pathToFileURL(path.join(repo, 'index.html')).href;
try {
  // ---------- A: mouse ----------
  {
    const page = await open(browser, url);
    await page.eval(`__e2e.setChecks('seasoning-checkbox', ['salt','oil']); true`);
    await mouseClick(page, sel('setup-save'));
    await page.waitFor(`__e2e.vis('search-view')`);
    await page.eval(`document.querySelector('[data-testid="ingredient-input"]').value = '卵、ご飯、玉ねぎ'; true`);
    await mouseClick(page, sel('search-button'));
    await page.waitFor(`__e2e.count('recipe-card') > 0`);
    const r = await ring(page, `document.querySelector('[data-testid="results"]')`);
    check('A mouse: after clicking the search button, focus moved to results but NO ring is drawn', r && r.active && !r.visible, JSON.stringify(r));
    await mouseClick(page, sel('recipe-card'));
    await page.waitFor(`__e2e.vis('recipe-detail')`);
    const t = await ring(page, `document.querySelector('[data-testid="detail-title"]')`);
    check('A mouse: after clicking a card, detail title is focused but NO ring is drawn', t && t.active && !t.visible, JSON.stringify(t));
    await page.close();
  }
  // ---------- A: keyboard ----------
  {
    const page = await open(browser, url);
    await page.eval(`__e2e.setChecks('seasoning-checkbox', ['salt','oil']); document.querySelector('[data-testid="setup-save"]').focus(); true`);
    await page.key('Enter');
    await page.waitFor(`__e2e.vis('search-view')`);
    const inp = await ring(page, `document.querySelector('[data-testid="ingredient-input"]')`);
    check('A keyboard: ingredient input shows a ring', inp && inp.active && inp.visible, JSON.stringify(inp));
    await page.type('卵、ご飯、玉ねぎ');
    await page.key('Enter');
    await page.waitFor(`__e2e.count('recipe-card') > 0`);
    const r = await ring(page, `document.querySelector('[data-testid="results"]')`);
    check('A keyboard: after Enter in the input, results region shows a ring', r && r.active && r.visible, JSON.stringify(r));
    await page.key('Tab');
    const card = await ring(page, `document.activeElement`);
    check('A keyboard: Tab onto a card shows a ring', card && card.visible && /recipe-card/.test(await page.eval(`document.activeElement.className`)), JSON.stringify(card));
    await page.key('Enter');
    await page.waitFor(`__e2e.vis('recipe-detail')`);
    const t = await ring(page, `document.querySelector('[data-testid="detail-title"]')`);
    check('A keyboard: Enter on a card -> detail title shows a ring', t && t.active && t.visible, JSON.stringify(t));
    for (const id of ['detail-back']) {
      await page.eval(`document.querySelector('[data-testid="${id}"]').focus(); true`);
      await page.key('Tab'); await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: 8 });
      const b = await ring(page, `document.activeElement`);
      check(`A keyboard: Shift+Tab lands on an element with a visible ring (${id} neighbour)`, b && b.visible, JSON.stringify(b));
    }
    // every kind of interactive element, focused via keyboard modality
    await page.eval(`document.querySelector('[data-testid="detail-back"]').click(); true`);
    await page.waitFor(`__e2e.vis('search-view')`);
    const kinds = await page.eval(`(async () => {
      const out = [];
      for (const sel of ['[data-testid="open-settings"]', '[data-testid="search-button"]', '[data-testid="recipe-card"]']) {
        const el = document.querySelector(sel); el.focus();
        out.push(sel);
      }
      return out;
    })()`);
    check('A keyboard: (info) focusable kinds exercised', kinds.length === 3, kinds.join(' '));
    await page.close();
  }
  // ---------- B: text zoom ----------
  for (const [label, zoom] of [['200%', '200%'], ['150%', '150%']]) {
    const page = await open(browser, url, { width: 360, height: 740, mobile: true });
    const states = [];
    await page.eval(`document.documentElement.style.fontSize = '${zoom}'; true`);
    const m0 = await page.eval(`({ body: parseFloat(getComputedStyle(document.body).fontSize), cw: document.documentElement.clientWidth, sw: document.documentElement.scrollWidth })`);
    states.push(['setup', m0]);
    await page.eval(`__e2e.setChecks('genre-checkbox', ['korean','japanese']); __e2e.setChecks('seasoning-checkbox', ['salt','oil','soy-sauce','miso','ketchup','sugar','pepper','mirin','sesame-oil','chicken-stock','dashi']); document.querySelector('[data-testid="setup-save"]').click(); true`);
    await page.waitFor(`__e2e.vis('search-view')`);
    await page.eval(`document.querySelector('[data-testid="ingredient-input"]').value = '卵、ご飯、玉ねぎ、鶏肉、豚肉、キムチ、ねぎ、トマト、豆腐、わかめ、スパゲッティ、ソーセージ、チーズ'; document.querySelector('[data-testid="search-button"]').click(); true`);
    await page.waitFor(`__e2e.count('recipe-card') > 0`);
    states.push(['results', await page.eval(`({ body: parseFloat(getComputedStyle(document.body).fontSize), cw: document.documentElement.clientWidth, sw: document.documentElement.scrollWidth, cards: __e2e.count('recipe-card') })`)]);
    await page.eval(`document.querySelector('[data-recipe-id="jp-oyakodon"]').click(); true`);
    await page.waitFor(`__e2e.vis('recipe-detail')`);
    states.push(['detail', await page.eval(`({ body: parseFloat(getComputedStyle(document.body).fontSize), cw: document.documentElement.clientWidth, sw: document.documentElement.scrollWidth })`)]);
    // clipped text: any visible element whose content is wider than its box while overflow is hidden/clip
    const clipped = await page.eval(`Array.from(document.querySelectorAll('body *')).filter((e) => e.getClientRects().length && /hidden|clip/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1).map((e) => e.tagName + '.' + e.className)`);
    for (const [name, m] of states) {
      check(`B ${label} zoom: ${name} — body ${m.body}px, no horizontal scroll`, m.body === (zoom === '200%' ? 32 : 24) && m.sw <= m.cw, JSON.stringify(m));
    }
    check(`B ${label} zoom: no clipped (overflow-hidden) text`, clipped.length === 0, JSON.stringify(clipped));
    await page.screenshot(path.join(repo, '.tmp', `pm-zoom-${zoom.replace('%', '')}-detail.png`));
    await page.close();
  }
} finally {
  await browser.close();
}
const bad = results.filter((p) => !p).length;
console.log(`\nT04 real-browser checks: ${results.length - bad}/${results.length} passed`);
process.exit(bad ? 1 : 0);
