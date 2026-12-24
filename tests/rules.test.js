import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateBid,
  resolveOrder,
  runDuel,
  ORDER_COUNT,
  COST_PER_UNIT,
  START_CAPACITY,
} from '../game/src/sealed-bid-duel-engine.js';
import { BOTS } from '../game/src/reference-bots.js';

const order = { index: 0, size: 4, ceiling: 20 };
const cost = order.size * COST_PER_UNIT;

test('bids at or below cost are rejected', () => {
  assert.equal(validateBid(cost, order, START_CAPACITY).valid, false);
  assert.equal(validateBid(cost, order, START_CAPACITY).reason, 'not-above-cost');
  assert.equal(validateBid(cost - 1, order, START_CAPACITY).valid, false);
  assert.equal(validateBid(cost - 1, order, START_CAPACITY).reason, 'not-above-cost');
});

test('bids above the ceiling are rejected', () => {
  assert.equal(validateBid(order.ceiling + 1, order, START_CAPACITY).valid, false);
  assert.equal(validateBid(order.ceiling + 1, order, START_CAPACITY).reason, 'above-ceiling');
});

test('bids that need more capacity than remains are rejected', () => {
  assert.equal(validateBid(cost + 1, order, order.size - 1).valid, false);
  assert.equal(validateBid(cost + 1, order, order.size - 1).reason, 'insufficient-capacity');
});

test('valid bids are accepted and passes are explicit', () => {
  assert.equal(validateBid(cost + 1, order, START_CAPACITY).valid, true);
  assert.equal(validateBid(order.ceiling, order, START_CAPACITY).valid, true);
  assert.equal(validateBid(null, order, START_CAPACITY).valid, false);
  assert.equal(validateBid(null, order, START_CAPACITY).reason, 'pass');
  assert.equal(validateBid('pass', order, START_CAPACITY).valid, false);
  assert.equal(validateBid(1.5, order, START_CAPACITY).valid, false);
  assert.equal(validateBid(1.5, order, START_CAPACITY).reason, 'not-integer');
});

test('no valid bid means nobody wins', () => {
  const result = resolveOrder(order, cost, cost, START_CAPACITY, START_CAPACITY);
  assert.equal(result.winner, null);
  assert.equal(result.reason, 'no-valid-bid');
  const bothPass = resolveOrder(order, null, null, START_CAPACITY, START_CAPACITY);
  assert.equal(bothPass.winner, null);
});

test('ties go to seat A by fixed priority', () => {
  const tie = resolveOrder(order, 15, 15, START_CAPACITY, START_CAPACITY);
  assert.equal(tie.winner, 'A');
  assert.equal(tie.tie, true);
  assert.equal(tie.reason, 'seat-a-tie-break');
});

test('the lowest valid bid wins, and a single valid bid wins when the other is invalid', () => {
  const lower = resolveOrder(order, 14, 20, START_CAPACITY, START_CAPACITY);
  assert.equal(lower.winner, 'A');
  assert.equal(lower.tie, false);
  const higher = resolveOrder(order, 20, 14, START_CAPACITY, START_CAPACITY);
  assert.equal(higher.winner, 'B');
  const onlyB = resolveOrder(order, cost, 14, START_CAPACITY, START_CAPACITY);
  assert.equal(onlyB.winner, 'B');
  assert.equal(onlyB.reason, 'seat-b-only-valid-bid');
});

test('a finished log spends capacity and earns bid minus cost for the winner only', async () => {
  const cheap = {
    id: 'cheap',
    name: 'Cheap',
    bot: (state) => (state.capacity >= state.size ? state.size * COST_PER_UNIT + 1 : null),
  };
  const dear = {
    id: 'dear',
    name: 'Dear',
    bot: (state) => (state.capacity >= state.size ? state.size * COST_PER_UNIT + 2 : null),
  };
  const log = await runDuel(cheap, dear, 'capacity-test');
  for (const playing of log.playings) {
    for (const entry of playing.orders) {
      if (entry.winner === 'A') {
        assert.equal(entry.profit.A, entry.bids.A - entry.size * COST_PER_UNIT);
        assert.equal(entry.profit.B, 0);
        assert.equal(entry.capacityAfter.A, entry.capacityBefore.A - entry.size);
        assert.equal(entry.capacityAfter.B, entry.capacityBefore.B);
      } else if (entry.winner === 'B') {
        assert.equal(entry.profit.B, entry.bids.B - entry.size * COST_PER_UNIT);
        assert.equal(entry.profit.A, 0);
        assert.equal(entry.capacityAfter.B, entry.capacityBefore.B - entry.size);
        assert.equal(entry.capacityAfter.A, entry.capacityBefore.A);
      } else {
        assert.equal(entry.profit.A, 0);
        assert.equal(entry.profit.B, 0);
        assert.equal(entry.capacityAfter.A, entry.capacityBefore.A);
        assert.equal(entry.capacityAfter.B, entry.capacityBefore.B);
      }
    }
  }
});

test('the engine exposes the rules constants from the brief', () => {
  assert.equal(ORDER_COUNT, 30);
  assert.equal(START_CAPACITY, 24);
  assert.equal(COST_PER_UNIT, 3);
  assert.equal(BOTS.length, 8);
});