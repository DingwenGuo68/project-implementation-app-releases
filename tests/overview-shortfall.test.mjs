import test from 'node:test';
import assert from 'node:assert/strict';
import { shortfallBands } from '../src/overview-work.mjs';

const p = (planned, completed) => ({ planned, completed });

test('no band while actual keeps up with plan', () => {
  assert.deepEqual(shortfallBands([p(90, 90), p(117, 118), p(120, 120)]), []);
});

test('band covers each behind segment', () => {
  const bands = shortfallBands([p(140, 121), p(174, 121)]);
  assert.deepEqual(bands, [[[0, 140], [1, 174], [1, 121], [0, 121]]]);
});

test('segment crossing into shortfall starts at the crossing point', () => {
  const [band] = shortfallBands([p(118, 120), p(140, 121)]);
  assert.equal(band.length, 3);
  assert.ok(band[0][0] > 0 && band[0][0] < 1);
  assert.deepEqual(band.slice(1), [[1, 140], [1, 121]]);
});
