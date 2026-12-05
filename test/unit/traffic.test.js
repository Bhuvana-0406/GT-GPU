// Unit tests for the lane-AI vehicle profiles. The long-vehicle constants only apply to the bus and fire
// truck; every other kind must keep the car numbers so traffic behaviour (and its smoke checks) is unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LaneAI } from '../../src/systems/traffic.js';

const p = {};

test('a 12 m bus takes the long-vehicle profile', () => {
  const ai = new LaneAI(p, null, 1, 0, 0, 'bus', 12);
  assert.equal(ai.long, true);
  assert.equal(ai.half, 6);
  assert.ok(ai.cruise >= 4.8 && ai.cruise <= 6.2, `bus cruise ${ai.cruise} should be trolley pace`);
  assert.ok(ai.turnR > 7, `bus turn radius ${ai.turnR} should be wider than TURN_R`);
});

test('the 9.5 m fire truck shares the long-vehicle profile', () => {
  const ai = new LaneAI(p, null, 1, 0, 0, 'fire', 9.5);
  assert.equal(ai.long, true);
  assert.equal(ai.half, 4.75);
  assert.ok(ai.turnR > 7);
});

test('cars keep the existing car profile', () => {
  for (const kind of ['taxi', 'suv', 'van', 'muscle']) {
    const ai = new LaneAI(p, null, 1, 0, 0, kind, 4.8);
    assert.equal(ai.long, false, kind);
    assert.ok(ai.cruise >= 9 && ai.cruise < 12, `${kind} cruise ${ai.cruise}`);
    assert.equal(ai.turnR, undefined, `${kind} uses TURN_R`);
  }
});
