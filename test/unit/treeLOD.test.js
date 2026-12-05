// Unit tests for the tree LOD hysteresis (pure; the BatchedMesh itself is exercised by the smoke test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { treeLODFar } from '../../src/world/props.js';

const NEAR = 55,
  FAR = 70; // must match LOD_NEAR / LOD_FAR in props.js

test('a tree far outside the band uses the impostor', () => {
  assert.equal(treeLODFar(FAR + 0.01, false), true);
  assert.equal(treeLODFar(120, undefined), true);
});

test('a tree well inside the band uses full geometry', () => {
  assert.equal(treeLODFar(NEAR - 0.01, true), false);
  assert.equal(treeLODFar(5, undefined), false);
});

test('inside the band the previous state is kept, so one threshold cannot flap', () => {
  for (const d of [NEAR + 0.01, 60, FAR - 0.01]) {
    assert.equal(treeLODFar(d, true), true, `d=${d} keeps far`);
    assert.equal(treeLODFar(d, false), false, `d=${d} keeps near`);
  }
  const d = (NEAR + FAR) / 2;
  assert.notEqual(treeLODFar(d, true), treeLODFar(d, false));
});
