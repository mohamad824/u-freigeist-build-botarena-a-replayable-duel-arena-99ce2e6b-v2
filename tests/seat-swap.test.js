import test from 'node:test';
import assert from 'node:assert/strict';
import { runDuel } from '../game/src/sealed-bid-duel-engine.js';

const seed = 'seat-swap-seed';

const alpha = {
  id: 'alpha',
  name: 'Alpha',
  bot: (state) => (state.capacity >= state.size ? state.size * 3 + 1 : null),
};

const beta = {
  id: 'beta',
  name: 'Beta',
  bot: (state) => (state.capacity >= state.size ? state.size * 3 + 2 : null),
};

test('the swapped playing mirrors capacities and every bot starts each playing with 24', async () => {
  const log = await runDuel(alpha, beta, seed);
  assert.deepEqual(log.playings[0].seats, { A: 'alpha', B: 'beta' });
  assert.deepEqual(log.playings[1].seats, { A: 'beta', B: 'alpha' });

  for (const playing of log.playings) {
    assert.equal(playing.orders[0].capacityBefore.A, 24);
    assert.equal(playing.orders[0].capacityBefore.B, 24);
  }

  for (let index = 0; index < 30; index += 1) {
    const first = log.playings[0].orders[index];
    const swapped = log.playings[1].orders[index];
    assert.equal(first.capacityAfter.A, swapped.capacityAfter.B);
    assert.equal(first.capacityAfter.B, swapped.capacityAfter.A);
  }
});

test('swapping the bot labels leaves per-bot capacity trajectories unchanged and swaps seats', async () => {
  const first = await runDuel(alpha, beta, seed);
  const second = await runDuel(beta, alpha, seed);
  assert.deepEqual(second.playings[0].seats, { A: 'beta', B: 'alpha' });
  assert.deepEqual(second.playings[1].seats, { A: 'alpha', B: 'beta' });
  for (let playingIndex = 0; playingIndex < 2; playingIndex += 1) {
    for (let index = 0; index < 30; index += 1) {
      assert.equal(second.playings[playingIndex].orders[index].capacityAfter.alpha, first.playings[playingIndex].orders[index].capacityAfter.alpha);
      assert.equal(second.playings[playingIndex].orders[index].capacityAfter.beta, first.playings[playingIndex].orders[index].capacityAfter.beta);
    }
  }
});

test('seat swap uses the same order sequence and keeps each bot at 24 in both playings', async () => {
  const log = await runDuel(alpha, beta, seed);
  for (const playing of log.playings) {
    assert.deepEqual(
      playing.orders.map((entry) => [entry.size, entry.ceiling]),
      log.orders.map((order) => [order.size, order.ceiling]),
    );
    assert.equal(playing.orders[0].capacityBefore.A, 24);
    assert.equal(playing.orders[0].capacityBefore.B, 24);
  }
  assert.equal(log.playings[0].orders[0].capacityAfter.A + log.playings[0].orders[0].capacityAfter.B, 48 - log.playings[0].orders[0].size);
});