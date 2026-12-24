import test from 'node:test';
import assert from 'node:assert/strict';
import { runDuel } from '../game/src/sealed-bid-duel-engine.js';
import { BOTS } from '../game/src/reference-bots.js';
import { logToJson, parseLogText, verifyReplay } from '../game/src/replay-log-export-import.js';
import { runCustomBot } from '../game/src/bot-runtime.js';

const registry = Object.fromEntries(BOTS.map((bot) => [bot.id, bot]));
const seed = 'replay-seed';

test('re-running from the seed reproduces every order and the hash', async () => {
  const log = await runDuel(BOTS[0], BOTS[1], seed);
  const again = await runDuel(BOTS[0], BOTS[1], seed);
  assert.equal(log.hash, again.hash);
  assert.deepEqual(log.playings, again.playings);
  assert.deepEqual(log.orders, again.orders);
  assert.deepEqual(log.totalsByBot, again.totalsByBot);
});

test('export, import, and replay verification accept an intact log', async () => {
  const log = await runDuel(BOTS[2], BOTS[4], seed);
  const parsed = parseLogText(logToJson(log));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.log.hash, log.hash);
  const verification = await verifyReplay(parsed.log, registry);
  assert.equal(verification.ok, true);
  assert.equal(verification.replayHash, log.hash);
});

test('a tampered log fails hash verification and is rejected', async () => {
  const log = await runDuel(BOTS[1], BOTS[6], seed);
  const tampered = JSON.parse(logToJson(log));
  tampered.orders[0].size += 1;
  const parsed = parseLogText(logToJson(tampered));
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /hash mismatch/i);
  const verification = await verifyReplay(tampered, registry);
  assert.equal(verification.ok, false);
});

test('a saved custom bot code can be replayed from its log', async () => {
  const code = `function bot(state) {
  const cost = state.size * 3;
  if (state.capacity < state.size || state.ceiling <= cost) return null;
  return cost + 1;
}`;
  const custom = {
    id: 'custom-replay',
    name: 'Custom Replay',
    personality: 'Custom Replay',
    code,
    bot: async (state) => {
      const result = await runCustomBot(code, state);
      if (!result.ok) throw new Error(result.error);
      return result.value;
    },
  };
  const log = await runDuel(custom, BOTS[0], seed);
  assert.equal(log.bots[0].code, code);
  const verification = await verifyReplay(log, registry);
  assert.equal(verification.ok, true);
  assert.equal(verification.replayHash, log.hash);
});