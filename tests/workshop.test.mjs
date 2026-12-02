import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectedComponents } from '../js/vectorizer.js';
import { groupComponents, mergeMarked } from '../js/division.js';
import { dimensionSummary } from '../js/measurement.js';

test('les composantes diagonales sont réunies et les petits parasites exclus', () => {
  const mask = Uint8Array.from([
    1, 0, 0, 0, 1,
    0, 1, 0, 0, 0,
    0, 0, 1, 0, 0
  ]);
  const result = connectedComponents(mask, 5, 3, 2);
  assert.equal(result.components.length, 1);
  assert.equal(result.components[0].area, 3);
  assert.equal(result.labels[4], -1);
});

test('la fusion par proximité conserve tous les îlots et fusionne les plus proches', () => {
  const components = [
    { id: 1, minX: 0, minY: 0, maxX: 2, maxY: 2 },
    { id: 2, minX: 5, minY: 0, maxX: 7, maxY: 2 },
    { id: 3, minX: 40, minY: 0, maxX: 42, maxY: 2 }
  ];
  const groups = groupComponents(components, 2);
  assert.deepEqual(groups.map(group => group.ids), [[1, 2], [3]]);
  groups.forEach(group => { group.marked = true; });
  assert.deepEqual(mergeMarked(groups)[0].ids, [1, 2, 3]);
  assert.throws(() => mergeMarked([groups[0]]), /au moins deux/);
});

test('les dimensions des cinq échelles utilisent les centimètres réels', () => {
  const summary = dimensionSummary(100, 200);
  assert.match(summary, /1:20 : 50 × 100 mm/);
  assert.match(summary, /1:50 : 20 × 40 mm/);
  assert.match(summary, /1:100 : 10 × 20 mm/);
  assert.match(summary, /1:200 : 5 × 10 mm/);
  assert.match(summary, /1:500 : 2 × 4 mm/);
});
