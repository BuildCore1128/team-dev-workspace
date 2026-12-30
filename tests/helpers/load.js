'use strict';
// PM-owned test helper. DO NOT EDIT.
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');

function fixture(name) {
  return JSON.parse(fs.readFileSync(path.join(root, 'tests', 'fixtures', name), 'utf8'));
}

function load(name) {
  return require(path.join(root, 'src', name));
}

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

module.exports = { root, fixture, load, read, deepFreeze };
