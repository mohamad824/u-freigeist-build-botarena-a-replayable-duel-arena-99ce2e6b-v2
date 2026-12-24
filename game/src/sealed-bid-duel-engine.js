export const ENGINE_VERSION = 'botarena-engine-1';
export const ORDER_COUNT = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const MIN_SIZE = 1;
export const MAX_SIZE = 5;
export const MIN_CEILING = 8;
export const MAX_CEILING = 28;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedToUint32(seed) {
  const text = String(seed);
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function generateOrders(seed) {
  const random = mulberry32(seedToUint32(seed));
  const orders = [];
  for (let index = 0; index < ORDER_COUNT; index += 1) {
    orders.push({
      index,
      size: MIN_SIZE + Math.floor(random() * (MAX_SIZE - MIN_SIZE + 1)),
      ceiling: MIN_CEILING + Math.floor(random() * (MAX_CEILING - MIN_CEILING + 1)),
    });
  }
  return orders;
}

export function costFor(size) {
  return size * COST_PER_UNIT;
}

export function validateBid(bid, order, capacity) {
  if (bid === null || bid === undefined || bid === 'pass') return { valid: false, reason: 'pass' };
  if (!Number.isInteger(bid)) return { valid: false, reason: 'not-integer' };
  const cost = costFor(order.size);
  if (bid <= cost) return { valid: false, reason: 'not-above-cost' };
  if (bid > order.ceiling) return { valid: false, reason: 'above-ceiling' };
  if (order.size > capacity) return { valid: false, reason: 'insufficient-capacity' };
  return { valid: true, reason: null };
}

export function resolveOrder(order, bidA, bidB, capacityA, capacityB) {
  const checkA = validateBid(bidA, order, capacityA);
  const checkB = validateBid(bidB, order, capacityB);
  if (!checkA.valid && !checkB.valid) {
    return { winner: null, tie: false, checkA, checkB, reason: 'no-valid-bid' };
  }
  if (checkA.valid && checkB.valid) {
    if (bidA < bidB) return { winner: 'A', tie: false, checkA, checkB, reason: null };
    if (bidB < bidA) return { winner: 'B', tie: false, checkA, checkB, reason: null };
    return { winner: 'A', tie: true, checkA, checkB, reason: 'seat-a-tie-break' };
  }
  return {
    winner: checkA.valid ? 'A' : 'B',
    tie: false,
    checkA,
    checkB,
    reason: checkA.valid ? null : 'seat-b-only-valid-bid',
  };
}

export function normalizeBid(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '' || trimmed.toLowerCase() === 'pass') return null;
    if (!/^-?\d+$/.test(trimmed)) return null;
    return Number(trimmed);
  }
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  return null;
}

export function makeBotState(order, index, capacity, history, self, opponent, playing, seed) {
  return {
    seed: String(seed),
    playing,
    seat: self.seat,
    orderIndex: index,
    ordersLeft: ORDER_COUNT - index,
    size: order.size,
    ceiling: order.ceiling,
    capacity,
    history: history.map((entry) => ({
      index: entry.index,
      size: entry.size,
      ceiling: entry.ceiling,
      bids: { ...entry.bids },
      winner: entry.winner,
      winnerBot: entry.winnerBot,
      profit: { ...entry.profit },
      capacityAfter: { ...entry.capacityAfter },
      validation: entry.validation,
    })),
    opponentId: opponent.id,
    selfId: self.id,
  };
}

async function callBot(bot, state) {
  try {
    const value = await bot.bot(state);
    return { value: normalizeBid(value), error: null };
  } catch (error) {
    return { value: null, error: error instanceof Error ? error.message : String(error) };
  }
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

export function hashLog(log) {
  const { hash, ...payload } = log;
  const text = new TextEncoder().encode(stableStringify(payload));
  let hash64 = 0xcbf29ce484222325n;
  for (const byte of text) {
    hash64 ^= BigInt(byte);
    hash64 = (hash64 * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash64.toString(16).padStart(16, '0').slice(0, 12);
}

function normalizeBot(bot, fallbackId, fallbackName) {
  if (typeof bot === 'function') return { id: fallbackId, name: fallbackName, personality: 'Custom bot', bot, code: null };
  if (bot && typeof bot.bot === 'function') return { ...bot, code: bot.code ?? null };
  throw new Error('bot must be a function or an object with a bot function');
}

function summarizePlays(playings, botA, botB) {
  const totals = { [botA.id]: 0, [botB.id]: 0 };
  for (const playing of playings) {
    for (const entry of playing.orders) {
      if (entry.winner === 'A') totals[playing.seats.A] += entry.profit.A;
      if (entry.winner === 'B') totals[playing.seats.B] += entry.profit.B;
    }
  }
  return totals;
}

export async function runDuel(botA, botB, seed) {
  const a = normalizeBot(botA, 'custom-a', 'Custom A');
  const b = normalizeBot(botB, 'custom-b', 'Custom B');
  const orders = generateOrders(seed);
  const seatPlans = [
    { A: a, B: b },
    { A: b, B: a },
  ];
  const playings = [];
  const allErrors = [];

  for (let playingIndex = 0; playingIndex < 2; playingIndex += 1) {
    const plan = seatPlans[playingIndex];
    let capacityA = START_CAPACITY;
    let capacityB = START_CAPACITY;
    let scoreA = 0;
    let scoreB = 0;
    let previousLeader = null;
    const history = [];
    const orderLogs = [];

    for (let index = 0; index < orders.length; index += 1) {
      const order = orders[index];
      const stateA = makeBotState(order, index, capacityA, history, plan.A, plan.B, playingIndex + 1, seed);
      const stateB = makeBotState(order, index, capacityB, history, plan.B, plan.A, playingIndex + 1, seed);
      const resultA = await callBot(plan.A, stateA);
      const resultB = await callBot(plan.B, stateB);
      const bidA = resultA.value;
      const bidB = resultB.value;
      const resolved = resolveOrder(order, bidA, bidB, capacityA, capacityB);
      const capacityBeforeA = capacityA;
      const capacityBeforeB = capacityB;
      let profitA = 0;
      let profitB = 0;
      let capacityAfterA = capacityA;
      let capacityAfterB = capacityB;
      if (resolved.winner === 'A') {
        profitA = bidA - costFor(order.size);
        capacityAfterA = capacityA - order.size;
      } else if (resolved.winner === 'B') {
        profitB = bidB - costFor(order.size);
        capacityAfterB = capacityB - order.size;
      }
      scoreA += profitA;
      scoreB += profitB;
      capacityA = capacityAfterA;
      capacityB = capacityAfterB;
      const leader = scoreA > scoreB ? 'A' : scoreB > scoreA ? 'B' : null;
      const entry = {
        index,
        size: order.size,
        ceiling: order.ceiling,
        bids: { A: bidA, B: bidB },
        validation: { A: resolved.checkA, B: resolved.checkB },
        winner: resolved.winner,
        winnerBot: resolved.winner === 'A' ? plan.A.id : resolved.winner === 'B' ? plan.B.id : null,
        tie: resolved.tie,
        reason: resolved.reason,
        profit: { A: profitA, B: profitB },
        capacityBefore: { A: capacityBeforeA, B: capacityBeforeB },
        capacityAfter: { A: capacityAfterA, B: capacityAfterB },
        cumulative: { A: scoreA, B: scoreB },
        lead: scoreA - scoreB,
        leader,
        leadChange: previousLeader !== leader,
        errors: { A: resultA.error, B: resultB.error },
      };
      if (resultA.error) allErrors.push({ playing: playingIndex + 1, order: index, seat: 'A', error: resultA.error });
      if (resultB.error) allErrors.push({ playing: playingIndex + 1, order: index, seat: 'B', error: resultB.error });
      orderLogs.push(entry);
      history.push({
        index,
        size: order.size,
        ceiling: order.ceiling,
        bids: { A: bidA, B: bidB },
        winner: resolved.winner,
        winnerBot: entry.winnerBot,
        profit: { A: profitA, B: profitB },
        capacityAfter: { A: capacityAfterA, B: capacityAfterB },
        validation: { A: resolved.checkA, B: resolved.checkB },
      });
      previousLeader = leader;
    }

    playings.push({
      playing: playingIndex + 1,
      seats: { A: plan.A.id, B: plan.B.id },
      seatNames: { A: plan.A.name, B: plan.B.name },
      orders: orderLogs,
      totals: { A: scoreA, B: scoreB },
      endCapacity: { A: capacityA, B: capacityB },
    });
  }

  const totalsByBot = summarizePlays(playings, a, b);
  let result;
  if (totalsByBot[a.id] > totalsByBot[b.id]) result = a.id;
  else if (totalsByBot[b.id] > totalsByBot[a.id]) result = b.id;
  else result = 'draw';

  let turningPoint = -1;
  let lastCombinedLeader = null;
  let flatIndex = -1;
  const combinedTotals = { [a.id]: 0, [b.id]: 0 };
  const flattened = [];
  for (const playing of playings) {
    for (const entry of playing.orders) {
      flatIndex += 1;
      if (entry.winner === 'A') combinedTotals[playing.seats.A] += entry.profit.A;
      else if (entry.winner === 'B') combinedTotals[playing.seats.B] += entry.profit.B;
      const combinedLeader = combinedTotals[a.id] > combinedTotals[b.id]
        ? a.id
        : combinedTotals[b.id] > combinedTotals[a.id]
          ? b.id
          : 'draw';
      const seatLeader = combinedLeader === a.id ? 'A' : combinedLeader === b.id ? 'B' : null;
      if (lastCombinedLeader !== null && seatLeader !== lastCombinedLeader) turningPoint = flatIndex;
      lastCombinedLeader = seatLeader;
      flattened.push({
        playing: playing.playing,
        order: entry.index,
        ...entry,
        combinedLeader,
        combinedTotals: { ...combinedTotals },
      });
    }
  }
  const finalLeader = lastCombinedLeader;
  if ((finalLeader === a.id || finalLeader === b.id) && turningPoint >= 0) {
    const turn = flattened[turningPoint];
    if (turn.combinedLeader !== finalLeader) turningPoint = -1;
  }

  const log = {
    schema: 'botarena-duel/1',
    engine: ENGINE_VERSION,
    seed: String(seed),
    seedUint32: seedToUint32(seed),
    rules: {
      orders: ORDER_COUNT,
      startCapacity: START_CAPACITY,
      costPerUnit: COST_PER_UNIT,
      minSize: MIN_SIZE,
      maxSize: MAX_SIZE,
      minCeiling: MIN_CEILING,
      maxCeiling: MAX_CEILING,
      tieBreak: 'seat-a',
      playings: 2,
    },
    bots: [
      { id: a.id, name: a.name, personality: a.personality, code: a.code },
      { id: b.id, name: b.name, personality: b.personality, code: b.code },
    ],
    orders,
    playings,
    totalsByBot,
    result,
    winner: result === 'draw' ? null : result,
    margin: Math.abs(totalsByBot[a.id] - totalsByBot[b.id]),
    turningPoint: turningPoint >= 0 ? flattened[turningPoint] : null,
    errors: allErrors,
  };
  log.hash = hashLog(log);
  return log;
}

export async function replayLog(log, resolveBot) {
  const a = resolveBot(log.bots[0]);
  const b = resolveBot(log.bots[1]);
  return runDuel(a, b, log.seed);
}