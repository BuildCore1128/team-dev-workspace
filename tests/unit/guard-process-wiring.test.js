const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const test = require('node:test');

const read = path => readFileSync(resolve(__dirname, '../..', path), 'utf8');

test('registers the guard process npm script', () => {
  assert.equal(JSON.parse(read('package.json')).scripts['test:guard-process'],
    'node scripts/test-guard-process.mjs');
});

test('verify-all runs the guard process tests with the required timeouts', () => {
  assert.match(read('scripts/verify-all.mjs'), /^  \['test:guard-process', 120, 60\],$/m);
});

test('CI runs the guard process tests immediately after npm test in the test job', () => {
  const [, jobs] = read('.github/workflows/ci.yml').split(/^jobs:\r?$/m);
  const [, steps] = jobs?.split(/^  test:\r?$/m) ?? [];
  const testJob = steps?.split(/^  [\w-]+:/m)[0];
  assert.match(testJob ?? '', /^      - run: npm test\r?\n      - run: npm run test:guard-process$/m);
});

test('the launcher opts in and requires six passes and zero skips', () => {
  const launcher = read('scripts/test-guard-process.mjs');
  assert.match(launcher, /GUARD_PROCESS_TESTS:\s*'1'/);
  assert.match(launcher, /\.\.\/tests\/unit\/guard-process\.test\.mjs/);
  assert.match(launcher, /!\/\^# pass 6\$\/m\.test\(output\)/);
  assert.match(launcher, /!\/\^# skipped 0\$\/m\.test\(output\)/);
});

test('the process tests still require explicit opt-in', () => {
  assert.match(read('tests/unit/guard-process.test.mjs'),
    /^const enabled = \{ skip: process\.env\.GUARD_PROCESS_TESTS !== '1' \};$/m);
});
