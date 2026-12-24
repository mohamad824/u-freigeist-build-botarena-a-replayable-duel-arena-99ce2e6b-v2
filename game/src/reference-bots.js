import { mulberry32, seedToUint32 } from './sealed-bid-duel-engine.js';

const costFor = (size) => size * 3;

function clampBid(value, cost, ceiling) {
  return Math.min(ceiling, Math.max(cost + 1, value));
}

function marginBot(headroom) {
  return (state) => {
    const { size, ceiling, capacity } = state;
    const cost = costFor(size);
    if (capacity < size || ceiling <= cost) return null;
    return clampBid(Math.ceil(cost + headroom * (ceiling - cost)), cost, ceiling);
  };
}

function volumeSprinter(state) {
  const { size, ceiling, capacity } = state;
  const cost = costFor(size);
  if (capacity < size || ceiling <= cost) return null;
  return cost + 1;
}

function volumeSprinterV2(state) {
  const { size, ceiling, capacity } = state;
  const cost = costFor(size);
  if (capacity < size * 2 || ceiling <= cost) return null;
  return cost + 1;
}

function capacityTactician(state) {
  const { size, ceiling, capacity, ordersLeft } = state;
  const cost = costFor(size);
  if (capacity < size || ceiling <= cost) return null;
  const surplus = capacity - size;
  let share;
  if (ordersLeft > 20) share = 0.3;
  else if (ordersLeft > 10) share = 0.55;
  else if (ordersLeft > 4) share = 0.35;
  else share = 0.15;
  if (surplus >= 10) share += 0.1;
  if (surplus < 4) share -= 0.1;
  return clampBid(Math.ceil(cost + share * (ceiling - cost)), cost, ceiling);
}

function seededRandom(state) {
  const { size, ceiling, capacity, seed, seat, playing, orderIndex } = state;
  const cost = costFor(size);
  if (capacity < size || ceiling <= cost) return null;
  const random = mulberry32(seedToUint32(`${seed}:${seat}:${playing}:${orderIndex}`));
  const min = cost + 1;
  const max = ceiling;
  return min + Math.floor(random() * (max - min + 1));
}

function lateSniper(state) {
  const { size, ceiling, capacity, ordersLeft } = state;
  const cost = costFor(size);
  if (capacity < size || ceiling <= cost) return null;
  if (ordersLeft > 10) return null;
  if (ordersLeft <= 3) return clampBid(Math.ceil(cost + 0.6 * (ceiling - cost)), cost, ceiling);
  return cost + 1;
}

function lateSniperV2(state) {
  const { size, ceiling, capacity, ordersLeft } = state;
  const cost = costFor(size);
  if (capacity < size || ceiling <= cost) return null;
  if (ordersLeft > 6) return null;
  if (ordersLeft <= 3) return clampBid(Math.ceil(cost + 0.65 * (ceiling - cost)), cost, ceiling);
  return cost + 1;
}

function ceilingHugger(state) {
  const { size, ceiling, capacity } = state;
  const cost = costFor(size);
  if (capacity < size || ceiling <= cost) return null;
  return ceiling;
}

function adaptiveShade(state) {
  const { size, ceiling, capacity, history, seat } = state;
  const cost = costFor(size);
  if (capacity < size || ceiling <= cost) return null;
  const opponentSeat = seat === 'A' ? 'B' : 'A';
  const wins = history.filter((entry) => entry.winner === opponentSeat && Number.isInteger(entry.bids[opponentSeat]));
  let bid = cost + 1;
  if (wins.length > 0) {
    const average = wins.reduce((sum, entry) => sum + entry.bids[opponentSeat], 0) / wins.length;
    bid = Math.floor(average) - 1;
  }
  return clampBid(bid, cost, ceiling);
}

function minimalist(state) {
  const { size, ceiling, capacity } = state;
  const cost = costFor(size);
  if (size > 2 || ceiling < 20 || capacity < 12 || ceiling <= cost) return null;
  return cost + 1;
}

export const BOTS = [
  {
    id: 'volume-sprinter',
    name: 'Volume Sprinter',
    personality: 'Sprints on volume, one point over cost on every fill.',
    strategy: 'Bid cost + 1 whenever capacity and ceiling allow a valid bid.',
    bot: volumeSprinter,
  },
  {
    id: 'margin-bot',
    name: 'Margin Bot',
    personality: 'Balances a real margin against a realistic win rate.',
    strategy: 'Bid cost + 55% of (ceiling - cost), clamped to a valid bid.',
    bot: marginBot(0.55),
  },
  {
    id: 'capacity-tactician',
    name: 'Capacity Tactician',
    personality: 'Spends capacity where it pays and saves for the late rush.',
    strategy: 'Bid 30% early, 55% mid, 35% late, 15% final; +10% with spare capacity, -10% when tight.',
    bot: capacityTactician,
  },
  {
    id: 'sealed-random',
    name: 'Seeded Pseudo-Random',
    personality: 'Unpredictable inside the rules, reproducible from the seed.',
    strategy: 'Uniform integer from cost+1 to ceiling using a seeded PRNG per order, seat, and playing.',
    bot: seededRandom,
  },
  {
    id: 'late-sniper',
    name: 'Late-Game Sniper',
    personality: 'Passes early, then strikes when the field is exposed.',
    strategy: 'Pass while more than 10 orders remain; minimum bid after; 60% headroom in the last three.',
    bot: lateSniper,
  },
  {
    id: 'ceiling-hugger',
    name: 'Ceiling Hugger',
    personality: 'Pays up to win whenever the ceiling leaves a valid margin.',
    strategy: 'Bid the ceiling whenever capacity suffices and the ceiling exceeds cost.',
    bot: ceilingHugger,
  },
  {
    id: 'adaptive-shade',
    name: 'Adaptive Shade',
    personality: 'Learns the opponent average winning bid and shades just below it.',
    strategy: 'Bid one below the opponent average winning bid, or cost + 1 before the first opponent win.',
    bot: adaptiveShade,
  },
  {
    id: 'pass-heavy-minimalist',
    name: 'Pass-Heavy Minimalist',
    personality: 'Rare bids, big wins, and a lot of discipline.',
    strategy: 'Pass unless size <= 2, ceiling >= 20, and capacity >= 12; then bid cost + 1.',
    bot: minimalist,
  },
];

export const VERSIONS = [
  ...BOTS.map((bot) => ({ ...bot, version: 'v1', versionId: `${bot.id}-v1` })),
  {
    ...BOTS[0],
    id: 'volume-sprinter-v2',
    name: 'Volume Sprinter v2',
    personality: 'Conserves capacity on tight orders while still sprinting the easy ones.',
    strategy: 'Bid cost + 1 only when at least double the order capacity remains; otherwise pass.',
    bot: volumeSprinterV2,
    version: 'v2',
    versionId: 'volume-sprinter-v2',
  },
  {
    ...BOTS[1],
    id: 'margin-bot-v2',
    name: 'Margin Bot v2',
    personality: 'Takes a bigger cut and waits for clearer margins.',
    strategy: 'Bid cost + 70% of (ceiling - cost), clamped to a valid bid.',
    bot: marginBot(0.7),
    version: 'v2',
    versionId: 'margin-bot-v2',
  },
  {
    ...BOTS[4],
    id: 'late-sniper-v2',
    name: 'Late-Game Sniper v2',
    personality: 'Waits longer, then strikes harder in the final three.',
    strategy: 'Pass while more than 6 orders remain; minimum bid after; 65% headroom in the last three.',
    bot: lateSniperV2,
    version: 'v2',
    versionId: 'late-sniper-v2',
  },
];

export function getBot(id) {
  return BOTS.find((bot) => bot.id === id) ?? null;
}

export function getVersion(id) {
  return VERSIONS.find((version) => version.versionId === id || version.id === id) ?? null;
}

export const DEFAULT_COMPARISON = {
  versions: ['margin-bot-v1', 'margin-bot-v2'],
  opponents: ['volume-sprinter', 'capacity-tactician', 'late-sniper'],
  seeds: [12345, 67890],
};

export function botLabel(bot) {
  return `${bot.name} (${bot.id})`;
}