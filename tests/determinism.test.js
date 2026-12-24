import test from 'node:test';
import assert from 'node:assert/strict';
import { runDuel, ORDER_COUNT, START_CAPACITY, hashLog } from '../game/src/sealed-bid-duel-engine.js';
import { BOTS } from '../game/src/reference-bots.js';

const seed = '20261213';

test('same seed and same bots produce identical logs and hashes', async () => {
  const first = await runDuel(BOTS[0], BOTS[1], seed);
  const second = await runDuel(BOTS[0], BOTS[1], seed);
  assert.deepEqual(first, second);
  assert.equal(first.hash, second.hash);
  assert.match(first.hash, /^[0-9a-f]{12}$/);
});

test('different seeds produce different order sequences and hashes', async () => {
  const a = await runDuel(BOTS[0], BOTS[1], 'seed-a');
  const b = await runDuel(BOTS[0], BOTS[1], 'seed-b');
  assert.notEqual(a.hash, b.hash);
  assert.notEqual(JSON.stringify(a.orders), JSON.stringify(b.orders));
});

test('a duel has 30 orders, two swapped playings, and consistent totals', async () => {
  const log = await runDuel(BOTS[2], BOTS[5], seed);
  assert.equal(log.orders.length, ORDER_COUNT);
  assert.equal(log.playings.length, 2);
  for (const playing of log.playings) {
    assert.equal(playing.orders.length, ORDER_COUNT);
    assert.equal(playing.orders[0].capacityBefore.A, START_CAPACITY);
    assert.equal(playing.orders[0].capacityBefore.B, START_CAPACITY);
    assert.deepEqual(
      playing.orders.map((entry) => [entry.size, entry.ceiling]),
      log.orders.map((order) => [order.size, order.ceiling]),
    );
  }
  assert.deepEqual(log.playings[0].seats, { A: BOTS[2].id, B: BOTS[5].id });
  assert.deepEqual(log.playings[1].seats, { A: BOTS[5].id, B: BOTS[2].id });

  const sums = { [BOTS[2].id]: 0, [BOTS[5].id]: 0 };
  for (const playing of log.playings) {
    for (const entry of playing.orders) {
      if (entry.winner === 'A') sums[playing.seats.A] += entry.profit.A;
      if (entry.winner === 'B') sums[playing.seats.B] += entry.profit.B;
    }
  }
  assert.deepEqual(sums, log.totalsByBot);
  assert.equal(log.margin, Math.abs(sums[BOTS[2].id] - sums[BOTS[5].id]));
  const expectedResult = sums[BOTS[2].id] > sums[BOTS[5].id]
    ? BOTS[2].id
    : sums[BOTS[5].id] > sums[BOTS[2].id]
      ? BOTS[5].id
      : 'draw';
  assert.equal(log.result, expectedResult);
  if (log.turningPoint && log.result !== 'draw') {
    assert.equal(log.turningPoint.combinedLeader, log.result);
  }
});

test('hashing is stable across repeated calls and excludes the stored hash', async () => {
  const log = await runDuel(BOTS[1], BOTS[3], seed);
  const withoutHash = hashLog(log);
  const copy = { ...log };
  delete copy.hash;
  assert.equal(withoutHash, hashLog(copy));
  assert.equal(hashLog(log), log.hash);
});