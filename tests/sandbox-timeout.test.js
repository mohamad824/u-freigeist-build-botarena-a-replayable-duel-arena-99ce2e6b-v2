import test from 'node:test';
import assert from 'node:assert/strict';
import { runBotWithTimeout, runCustomBot, CUSTOM_BOT_TIMEOUT_MS } from '../game/src/bot-runtime.js';

const state = { size: 2, ceiling: 20, capacity: 24 };

test('a hanging custom bot times out instead of hanging the caller', async () => {
  const hanging = async () => new Promise(() => {});
  const started = Date.now();
  const result = await runBotWithTimeout(hanging, state, 120);
  const elapsed = Date.now() - started;
  assert.equal(result.ok, false);
  assert.match(result.error, /timed out/);
  assert.ok(elapsed < 1000, `timeout took ${elapsed}ms`);
});

test('a normal custom bot returns its integer bid or pass', async () => {
  const ok = await runBotWithTimeout((s) => s.size * 3 + 1, state, 500);
  assert.equal(ok.ok, true);
  assert.equal(ok.value, 7);
  const pass = await runBotWithTimeout(() => null, state, 500);
  assert.equal(pass.ok, true);
  assert.equal(pass.value, null);
});

test('throwing and invalid bot returns become structured errors', async () => {
  const thrown = await runBotWithTimeout(() => { throw new Error('boom'); }, state, 500);
  assert.equal(thrown.ok, false);
  assert.match(thrown.error, /boom/);
  const invalid = await runBotWithTimeout(() => 'not-a-bid', state, 500);
  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /integer bid or pass/);
});

test('runCustomBot uses the same timeout logic when Worker is unavailable in Node', async () => {
  const hangingCode = 'function bot(state) { return new Promise(() => { }); }';
  const result = await runCustomBot(hangingCode, state, 120);
  assert.equal(result.ok, false);
  assert.match(result.error, /timed out/);

  const goodCode = 'function bot(state) { return state.size * 3 + 1; }';
  const good = await runCustomBot(goodCode, state, 500);
  assert.equal(good.ok, true);
  assert.equal(good.value, 7);

  const brokenCode = 'function bot(state] { return 1; }';
  const broken = await runCustomBot(brokenCode, state, 500);
  assert.equal(broken.ok, false);

  assert.equal(CUSTOM_BOT_TIMEOUT_MS, 1200);
});