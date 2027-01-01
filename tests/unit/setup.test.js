'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { meetsNodeVersion, buildReport, formatReport } = require('../../scripts/setup.js');

const environment = {
  nodeVersion: '24.18.0',
  npmAvailable: true,
  gitAvailable: false,
  browser: null,
  platform: 'win32',
  arch: 'x64',
};

for (const [version, supported] of [['22.8.0', false], ['22.9.0', true], ['22.10.0', true], ['24.18.0', true]]) {
  test(`Node.js ${version} ${supported ? 'meets' : 'does not meet'} engines.node`, () => {
    assert.equal(meetsNodeVersion(version), supported);
  });
}

test('an old Node.js version is the only NG', () => {
  const { checks, exitCode } = buildReport({ ...environment, nodeVersion: '22.8.0', npmAvailable: false });
  assert.equal(exitCode, 1);
  const failures = checks.filter((check) => check.status === 'NG');
  assert.deepEqual(failures.map((check) => check.name), ['Node.js']);
  assert.match(failures[0].hint, /winget install OpenJS\.NodeJS\.LTS/);
  assert.match(failures[0].hint, /brew install node/);
  assert.match(failures[0].hint, /nvm/);
});

test('--json reports the same checks and next steps as the text output', () => {
  const report = buildReport(environment);
  assert.equal(report.exitCode, 0);
  assert.deepEqual(report.checks.map((check) => check.status), ['OK', 'INFO', 'INFO', 'INFO', 'INFO']);
  assert.match(report.checks[3].message, /E2E_BROWSER/);
  assert.equal(report.checks[4].message, 'win32 / x64');
  assert.deepEqual(JSON.parse(formatReport(report, ['--json'])), report);
  const text = formatReport(report, []);
  assert.match(text, /次にやること/);
  for (const step of report.nextSteps) assert.ok(text.includes(step));
  for (const name of ['npm test', 'npm run e2e', 'npm start', 'index.html']) {
    assert.ok(report.nextSteps.some((step) => step.includes(name)));
  }
});
