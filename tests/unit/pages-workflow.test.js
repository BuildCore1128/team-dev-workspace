'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, statSync } = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const read = file => readFileSync(path.join(root, file), 'utf8');
const workflow = read('.github/workflows/pages.yml').replace(/\r\n/g, '\n');
const publicFiles = ['index.html', 'styles.css', 'chat.html'];
const publicDirectories = ['src', 'chat', 'recommend', 'pantry', 'photo', 'profile', 'plan', 'nutrition', 'substitute', 'detail', 'shopping', 'i18n'];

test('Pages deploys only on main pushes and manual dispatch', () => {
  const triggers = workflow.match(/^on:\n([\s\S]*?)(?=^\S)/m)?.[1].trimEnd();
  assert.equal(triggers, '  push:\n    branches: [main]\n  workflow_dispatch:');
  assert.doesNotMatch(workflow, /^[ \t]*pull_request(?:_target)?[ \t]*:/m);
});

test('Pages grants only the three deployment permissions', () => {
  const permissions = workflow.match(/^permissions:\n([\s\S]*?)(?=^\S)/m)?.[1].trimEnd();
  assert.equal(permissions, '  contents: read\n  pages: write\n  id-token: write');
  assert.equal([...workflow.matchAll(/^[ \t]*permissions[ \t]*:/gm)].length, 1);
});

test('every Pages action is pinned to a 40-character SHA', () => {
  const actions = [...workflow.matchAll(/^[ \t]*(?:-[ \t]+)?uses:[ \t]*(\S+)/gm)];
  assert.ok(actions.length > 0);
  for (const [, action] of actions) assert.match(action, /^[^@]+@[a-f0-9]{40}$/i);
});

test('Pages uses the github-pages environment without referencing secrets', () => {
  assert.match(workflow, /^    environment:\n      name: github-pages$/m);
  assert.doesNotMatch(workflow, /\bsecrets\s*(?:\.|\[)/i);
});

test('Pages copies only the public files and directories', () => {
  const copies = [...workflow.matchAll(/^[ \t]*(cp[ \t]+.+)$/gm)].map(([, command]) => command);
  assert.deepEqual(copies, [
    `cp ${publicFiles.join(' ')} _site/`,
    `cp -R ${publicDirectories.join(' ')} _site/`,
  ]);
});

test('each local HTML reference resolves to a published file', () => {
  for (const html of ['index.html', 'chat.html']) {
    for (const [, doubleQuoted, singleQuoted] of read(html).matchAll(/\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
      const url = doubleQuoted ?? singleQuoted;
      if (/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(url)) continue;
      const [pathname] = url.split(/[?#]/, 1);
      if (!pathname) continue;
      const file = path.posix.normalize(decodeURIComponent(pathname));
      assert.ok(publicFiles.includes(file) || publicDirectories.includes(file.split('/')[0]), `${html}: ${url} is not published`);
      assert.ok(statSync(path.join(root, file), { throwIfNoEntry: false })?.isFile(), `${html}: ${url} is not a file`);
    }
  }
});
