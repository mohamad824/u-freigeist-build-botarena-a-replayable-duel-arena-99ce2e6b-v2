import { runDuel } from './sealed-bid-duel-engine.js';
import { BOTS, DEFAULT_COMPARISON, getBot, getVersion } from './reference-bots.js';

export const LEAGUE_SEEDS = [12345, 67890];
export const LEAGUE_POINTS = { win: 3, draw: 1, loss: 0 };
export const ELO_START = 1500;
export const ELO_K = 32;

export function expectedScore(ratingA, ratingB) {
  return 1 / (1 + 10 ** ((ratingB - ratingA) / 400));
}

export function updateElo(ratingA, ratingB, scoreA, k = ELO_K) {
  const expectedA = expectedScore(ratingA, ratingB);
  const scoreB = 1 - scoreA;
  const expectedB = 1 - expectedA;
  return {
    ratingA: ratingA + k * (scoreA - expectedA),
    ratingB: ratingB + k * (scoreB - expectedB),
  };
}

function pointsFor(winner, botAId, botBId) {
  if (winner === 'draw') return { [botAId]: 1, [botBId]: 1 };
  if (winner === botAId) return { [botAId]: 3, [botBId]: 0 };
  return { [botAId]: 0, [botBId]: 3 };
}

function botTotals(log, botId) {
  return log.totalsByBot[botId] ?? 0;
}

export async function runLeague(bots = BOTS, seeds = LEAGUE_SEEDS) {
  const stats = new Map(bots.map((bot) => [bot.id, {
    bot,
    duels: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    leaguePoints: 0,
    totalScore: 0,
    elo: ELO_START,
  }]));
  const duels = [];
  let index = 0;
  for (let left = 0; left < bots.length; left += 1) {
    for (let right = left + 1; right < bots.length; right += 1) {
      const a = bots[left];
      const b = bots[right];
      for (const seed of seeds) {
        for (const seatOrder of ['AB', 'BA']) {
          const log = seatOrder === 'AB'
            ? await runDuel(a, b, seed)
            : await runDuel(b, a, seed);
          const winner = log.result === 'draw' ? 'draw' : log.result;
          const points = pointsFor(winner, a.id, b.id);
          const duelTotals = { [a.id]: botTotals(log, a.id), [b.id]: botTotals(log, b.id) };
          const ratingA = stats.get(a.id).elo;
          const ratingB = stats.get(b.id).elo;
          const updated = updateElo(ratingA, ratingB, winner === a.id ? 1 : winner === 'draw' ? 0.5 : 0);
          stats.get(a.id).elo = updated.ratingA;
          stats.get(b.id).elo = updated.ratingB;
          for (const botId of [a.id, b.id]) {
            const row = stats.get(botId);
            row.duels += 1;
            row.totalScore += duelTotals[botId] ?? 0;
            if (winner === 'draw') row.draws += 1;
            else if (winner === botId) row.wins += 1;
            else row.losses += 1;
            row.leaguePoints += points[botId] ?? 0;
          }
          duels.push({
            id: `duel-${index + 1}`,
            pair: [a.id, b.id],
            seatOrder,
            seed: String(seed),
            botA: a.id,
            botB: b.id,
            totals: duelTotals,
            winner,
            points,
            margin: log.margin,
            eloBefore: { [a.id]: ratingA, [b.id]: ratingB },
            eloAfter: { [a.id]: updated.ratingA, [b.id]: updated.ratingB },
          });
          index += 1;
        }
      }
    }
  }

  const standings = [...stats.values()]
    .map((row) => ({
      id: row.bot.id,
      name: row.bot.name,
      personality: row.bot.personality,
      duels: row.duels,
      wins: row.wins,
      draws: row.draws,
      losses: row.losses,
      leaguePoints: row.leaguePoints,
      totalScore: row.totalScore,
      averageScore: row.duels === 0 ? 0 : row.totalScore / row.duels,
      elo: row.elo,
    }))
    .sort((left, right) =>
      right.leaguePoints - left.leaguePoints
      || right.averageScore - left.averageScore
      || right.elo - left.elo
      || left.id.localeCompare(right.id));

  return {
    duels,
    standings,
    meta: {
      botCount: bots.length,
      pairCount: bots.length * (bots.length - 1) / 2,
      seeds: seeds.map(String),
      seatOrders: 2,
      duelCount: duels.length,
      points: LEAGUE_POINTS,
      eloStart: ELO_START,
      eloK: ELO_K,
    },
  };
}

function orderResult(entry) {
  return {
    winner: entry.winner,
    winnerBot: entry.winnerBot,
    profit: { ...entry.profit },
    bids: { ...entry.bids },
    capacityAfter: { ...entry.capacityAfter },
  };
}

export async function compareVersions(
  versionA,
  versionB,
  opponentIds = DEFAULT_COMPARISON.opponents,
  seeds = DEFAULT_COMPARISON.seeds,
) {
  const a = typeof versionA === 'string' ? getVersion(versionA) : versionA;
  const b = typeof versionB === 'string' ? getVersion(versionB) : versionB;
  if (!a || !b) throw new Error('unknown version in comparison');
  if (a.id === b.id) throw new Error('choose two different versions');
  const opponents = opponentIds.map((id) => getBot(id) ?? getVersion(id));
  if (opponents.some((opponent) => !opponent)) throw new Error('unknown opponent in comparison');
  const matches = [];
  const changedOrders = [];
  let versionAScore = 0;
  let versionBScore = 0;

  for (const opponent of opponents) {
    const breakdown = { opponent: opponent.id, name: opponent.name, aScore: 0, bScore: 0, difference: 0, duels: 0 };
    for (const seed of seeds) {
      const runA = await runDuel(a, opponent, seed);
      const runB = await runDuel(b, opponent, seed);
      const aScore = botTotals(runA, a.id);
      const bScore = botTotals(runB, b.id);
      versionAScore += aScore;
      versionBScore += bScore;
      breakdown.aScore += aScore;
      breakdown.bScore += bScore;
      breakdown.duels += 1;
      matches.push({
        opponent: opponent.id,
        opponentName: opponent.name,
        seed: String(seed),
        aScore,
        bScore,
        difference: aScore - bScore,
        aHash: runA.hash,
        bHash: runB.hash,
      });
      for (let playingIndex = 0; playingIndex < runA.playings.length; playingIndex += 1) {
        const playingA = runA.playings[playingIndex];
        const playingB = runB.playings[playingIndex];
        for (let orderIndex = 0; orderIndex < playingA.orders.length; orderIndex += 1) {
          const entryA = playingA.orders[orderIndex];
          const entryB = playingB.orders[orderIndex];
          const resultA = orderResult(entryA);
          const resultB = orderResult(entryB);
          const winnerChanged = resultA.winner !== resultB.winner;
          const profitChanged = resultA.profit.A !== resultB.profit.A || resultA.profit.B !== resultB.profit.B;
          const bidChanged = resultA.bids.A !== resultB.bids.A || resultA.bids.B !== resultB.bids.B;
          if (winnerChanged || profitChanged) {
            changedOrders.push({
              opponent: opponent.id,
              seed: String(seed),
              playing: playingA.playing,
              order: entryA.index,
              size: entryA.size,
              ceiling: entryA.ceiling,
              resultA,
              resultB,
              why: winnerChanged ? 'winner changed' : 'profit changed',
              bidChanged,
            });
          }
        }
      }
    }
    breakdown.difference = breakdown.aScore - breakdown.bScore;
  }

  return {
    versionA: { id: a.id, name: a.name, version: a.version ?? 'v1' },
    versionB: { id: b.id, name: b.name, version: b.version ?? 'v1' },
    opponents: opponents.map((opponent) => opponent.id),
    seeds: seeds.map(String),
    matches,
    versionAScore,
    versionBScore,
    scoreDifference: versionAScore - versionBScore,
    changedOrders,
    changedOrderCount: changedOrders.length,
  };
}