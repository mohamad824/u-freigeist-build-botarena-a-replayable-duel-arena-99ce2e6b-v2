import test from 'node:test';
import assert from 'node:assert/strict';
import { runLeague, compareVersions, updateElo, expectedScore, LEAGUE_SEEDS } from '../game/src/league-and-version-compare.js';
import { BOTS, DEFAULT_COMPARISON } from '../game/src/reference-bots.js';

test('league has 112 duels, 8 standings, 28 duels per bot, and 3/1/0 points', async () => {
  const league = await runLeague();
  assert.equal(league.meta.duelCount, 112);
  assert.equal(league.meta.botCount, 8);
  assert.equal(league.meta.pairCount, 28);
  assert.deepEqual(league.meta.seeds, LEAGUE_SEEDS.map(String));
  assert.equal(league.meta.seatOrders, 2);
  assert.equal(league.standings.length, 8);

  const pointsSum = league.standings.reduce((sum, row) => sum + row.leaguePoints, 0);
  const expectedPointsSum = league.duels.reduce((sum, duel) => sum + duel.points[duel.botA] + duel.points[duel.botB], 0);
  assert.equal(pointsSum, expectedPointsSum);

  for (const row of league.standings) {
    assert.equal(row.duels, 28);
    assert.equal(row.wins + row.draws + row.losses, 28);
    assert.equal(row.leaguePoints, 3 * row.wins + row.draws);
    assert.equal(row.averageScore, row.totalScore / row.duels);
  }
});

test('Elo updates sequentially and standings carry each bot final rating', async () => {
  const league = await runLeague();
  const lastElo = new Map();
  for (const duel of league.duels) {
    lastElo.set(duel.botA, duel.eloAfter[duel.botA]);
    lastElo.set(duel.botB, duel.eloAfter[duel.botB]);
  }
  for (const row of league.standings) {
    assert.equal(row.elo, lastElo.get(row.id));
    assert.ok(Number.isFinite(row.elo));
  }
  assert.notEqual(league.standings[0].elo, 1500);

  const updated = updateElo(1500, 1500, 1);
  assert.equal(updated.ratingA, 1516);
  assert.equal(updated.ratingB, 1484);
  const drawn = updateElo(1500, 1600, 0.5);
  assert.ok(Math.abs(drawn.ratingA - (1500 + 32 * (0.5 - expectedScore(1500, 1600)))) < 1e-9);
  assert.ok(Math.abs(drawn.ratingB - (1600 + 32 * (0.5 - expectedScore(1600, 1500)))) < 1e-9);
});

test('version comparison uses the same opponents and seeds and reports changed orders', async () => {
  const result = await compareVersions(
    'margin-bot-v1',
    'margin-bot-v2',
    DEFAULT_COMPARISON.opponents,
    DEFAULT_COMPARISON.seeds,
  );
  assert.equal(result.matches.length, DEFAULT_COMPARISON.opponents.length * DEFAULT_COMPARISON.seeds.length);
  assert.equal(result.scoreDifference, result.versionAScore - result.versionBScore);
  assert.ok(result.changedOrderCount > 0);
  assert.equal(result.changedOrders.length, result.changedOrderCount);
  for (const item of result.changedOrders) {
    assert.equal(item.why === 'winner changed' || item.why === 'profit changed', true);
    assert.ok(
      item.resultA.profit.A !== item.resultB.profit.A
      || item.resultA.profit.B !== item.resultB.profit.B
      || item.resultA.winner !== item.resultB.winner,
    );
  }
  for (const match of result.matches) {
    assert.equal(DEFAULT_COMPARISON.seeds.map(String).includes(match.seed), true);
    assert.ok(DEFAULT_COMPARISON.opponents.includes(match.opponent));
  }
});