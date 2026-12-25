import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMultiSportReport } from './multi-sport-report.mjs';

const catalogue = [
  { id: 'shared', scope: 'shared', module: 'Registration', sports: ['football'], defects: ['REG-013'] },
  { id: 'rules', scope: 'sport', module: 'Competition', sport: 'football' },
  { id: 'isolation', scope: 'cross-sport', module: 'Competition', sports: ['football'] },
];
const sports = [
  { id: 'football', supported: true, releaseApproved: true },
  { id: 'golf', supported: false },
];

test('readiness requires all applicable scopes and preserves missing results and defects', () => {
  const report = buildMultiSportReport({
    catalogue, sports, results: [{ id: 'rules', status: 'passed' }, { id: 'isolation', status: 'blocked' }],
  });
  assert.equal(report.readiness, 'blocked');
  assert.equal(report.sports[0].readiness, 'blocked');
  assert.equal(report.sports[1].readiness, 'unsupported');
  assert.equal(report.modules.Registration.counts.unexecuted, 1);
  assert.equal(report.crossSport.counts.blocked, 1);
  assert.deepEqual(report.checks[0].defects, ['REG-013']);
});

test('passing checks require explicit approval to mark a sport ready', () => {
  const results = catalogue.map(({ id }) => ({ id, status: 'passed' }));
  assert.equal(buildMultiSportReport({ catalogue, sports, results }).readiness, 'ready');
  assert.equal(buildMultiSportReport({
    catalogue, sports: [{ ...sports[0], releaseApproved: false }], results,
  }).readiness, 'blocked');
  assert.throws(() => buildMultiSportReport({
    catalogue, sports, results: [...results, results[0]],
  }), /duplicate scenario result/);
});
