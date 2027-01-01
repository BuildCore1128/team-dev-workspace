// e2e 用ブラウザの有無の確認（tests/e2e/cdp.mjs の findBrowser と同じ候補）。
import fs from 'node:fs';
import path from 'node:path';
import { resolveExe } from './proc.mjs';

export function findBrowserForDoctor() {
  if (process.env.E2E_BROWSER) return fs.existsSync(process.env.E2E_BROWSER) ? process.env.E2E_BROWSER : null;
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
      const file = resolveExe(name);
      if (file) return file;
    }
  }
  return candidates.find((file) => fs.existsSync(file)) || null;
}
