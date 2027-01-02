// Jest's order of the test files in a part of PR CI (scripts/checks/jest-part.mjs, --testSequencer): the heaviest first
// (test-weight.js), so no slow file starts last and runs alone at the end.
const Sequencer = require('@jest/test-sequencer').default;
const { weightOf } = require('./test-weight');

module.exports = class SlowestFirst extends Sequencer {
  sort(tests) {
    return [...tests].sort((a, b) => weightOf(b.path) - weightOf(a.path) || (a.path < b.path ? -1 : 1));
  }
};
