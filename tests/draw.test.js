import test from 'node:test';
import assert from 'node:assert/strict';
import { runDuel } from '../game/src/sealed-bid-duel-engine.js';

function mirroredBot(id) {
  return {
    id,
    name: id,
    personality: 'Identical mirror bot',
    bot: (state) => (state.capacity >= state.size ? state.size * 3 + 1 : null),
  };
}

test('a full duel can end in a draw when both bots mirror each other', async () => {
  const log = await runDuel(mirroredBot('mirror-a'), mirroredBot('mirror-b'), 'draw-seed');
  assert.equal(log.result, 'draw');
  assert.equal(log.winner, null);
  assert.equal(log.margin, 0);
  assert.equal(log.totalsByBot['mirror-a'], log.totalsByBot['mirror-b']);
  assert.equal(log.playings.length, 2);
  assert.equal(log.playings[0].seats.A, 'mirror-a');
  assert.equal(log.playings[1].seats.A, 'mirror-b');
});