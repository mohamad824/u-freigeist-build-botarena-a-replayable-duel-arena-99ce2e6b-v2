import {
  ORDER_COUNT,
  START_CAPACITY,
  COST_PER_UNIT,
  runDuel,
  hashLog,
  generateOrders,
} from './sealed-bid-duel-engine.js';
import { BOTS, VERSIONS, DEFAULT_COMPARISON, getBot, getVersion } from './reference-bots.js';
import {
  logToJson,
  parseLogText,
  verifyReplay,
  downloadLog,
  copyText,
  exportFilename,
} from './replay-log-export-import.js';
import { runLeague, compareVersions, LEAGUE_SEEDS } from './league-and-version-compare.js';
import { runCustomBot, CUSTOM_BOT_TIMEOUT_MS } from './bot-runtime.js';

const VERSION_KEY = 'botarena.versions.v1';
const RECENT_KEY = 'botarena.recent.v1';
const SOUND_KEY = 'botarena.sound.v1';

const appState = {
  screen: 'arena',
  arena: {
    seed: '20261213',
    a: 'volume-sprinter',
    b: 'margin-bot',
    log: null,
    key: '',
    cursor: 0,
    revealed: false,
    playing: false,
    timer: null,
    auto: 0,
    loading: false,
    built: false,
    shellKey: '',
    notice: '',
  },
  replay: {
    seed: '20261213',
    a: 'volume-sprinter',
    b: 'margin-bot',
    log: null,
    key: '',
    playing: 1,
    order: 0,
    verification: 'idle',
    notice: '',
    autoTimer: null,
    autoPlaying: false,
    built: false,
  },
  league: {
    data: null,
    compare: null,
    loading: false,
    compareLoading: false,
    x: 'margin-bot-v1',
    y: 'margin-bot-v2',
    opponents: [...DEFAULT_COMPARISON.opponents],
    seeds: [...DEFAULT_COMPARISON.seeds],
    token: 0,
    notice: '',
  },
  versions: loadStoredVersions(),
  recent: loadRecent(),
  sound: loadSoundPref(),
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function pad3(value) {
  return String(value).padStart(3, '0');
}

function signed(value) {
  return value > 0 ? `+${value}` : String(value);
}

function readStorage(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function loadStoredVersions() {
  const stored = readStorage(VERSION_KEY);
  if (!Array.isArray(stored)) return [];
  return stored.filter((entry) => entry && typeof entry.code === 'string' && typeof entry.id === 'string');
}

function loadRecent() {
  const stored = readStorage(RECENT_KEY);
  return Array.isArray(stored) ? stored.slice(0, 20) : [];
}

function loadSoundPref() {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

function saveVersions() {
  writeStorage(VERSION_KEY, appState.versions);
}

function saveRecent() {
  writeStorage(RECENT_KEY, appState.recent);
}

function saveSoundPref() {
  try {
    localStorage.setItem(SOUND_KEY, appState.sound ? 'on' : 'off');
  } catch {
    // Storage is optional; sound still works for the session.
  }
}

function customEntry(version) {
  return {
    id: version.id,
    name: version.name,
    personality: 'Saved custom bot',
    code: version.code,
    bot: async (state) => {
      const result = await runCustomBot(version.code, state, CUSTOM_BOT_TIMEOUT_MS);
      if (!result.ok) throw new Error(result.error);
      return result.value;
    },
  };
}

function allVersions() {
  const saved = appState.versions.map((version) => ({
    ...version,
    version: version.version ?? 'custom',
    versionId: version.versionId ?? version.id,
    bot: customEntry(version).bot,
  }));
  return [...VERSIONS, ...saved];
}

function versionRuntime(value) {
  if (!value) return null;
  if (typeof value === 'object' && typeof value.bot === 'function') return value;
  const saved = appState.versions.find((entry) => entry.id === value || entry.versionId === value);
  if (saved) return customEntry(saved);
  return getVersion(value) ?? getBot(value) ?? null;
}

function arenaBot(value) {
  if (typeof value === 'string' && appState.versions.some((entry) => entry.id === value)) {
    return customEntry(appState.versions.find((entry) => entry.id === value));
  }
  return getBot(value) ?? getVersion(value) ?? null;
}

function registryForLog(log) {
  const registry = {};
  for (const bot of BOTS) registry[bot.id] = bot;
  for (const version of VERSIONS) {
    registry[version.id] = version;
    registry[version.versionId] = version;
  }
  for (const version of appState.versions) registry[version.id] = customEntry(version);
  for (const bot of log?.bots ?? []) {
    if (!registry[bot.id] && typeof bot.code === 'string') registry[bot.id] = customEntry(bot);
  }
  return registry;
}

const audio = {
  context: null,
  muted: !appState.sound,
  ensure() {
    try {
      if (!this.context) {
        const AudioCtor = window.AudioContext ?? window.webkitAudioContext;
        if (!AudioCtor) return null;
        this.context = new AudioCtor();
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
      return this.context;
    } catch {
      return null;
    }
  },
  tone(freq, start, duration, type = 'sine', gainValue = 0.045) {
    const context = this.ensure();
    if (!context) return;
    const now = context.currentTime + start;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainValue, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(now);
    oscillator.stop(now + duration + 0.03);
  },
  play(kind) {
    if (this.muted) return;
    try {
      if (kind === 'bid') this.tone(740, 0, 0.07, 'square', 0.025);
      else if (kind === 'pass') this.tone(180, 0, 0.14, 'sawtooth', 0.025);
      else if (kind === 'win') {
        this.tone(660, 0, 0.1, 'triangle', 0.04);
        this.tone(990, 0.09, 0.14, 'triangle', 0.04);
      } else if (kind === 'tie') {
        this.tone(520, 0, 0.09, 'sine', 0.04);
        this.tone(780, 0.08, 0.12, 'sine', 0.04);
      } else if (kind === 'turn') {
        [523, 659, 784, 1046].forEach((freq, index) => this.tone(freq, index * 0.075, 0.16, 'triangle', 0.035));
      }
    } catch {
      // Audio is a nice-to-have and must never break the arena.
    }
  },
  setMuted(muted) {
    this.muted = muted;
    appState.sound = !muted;
    saveSoundPref();
    const button = $('#sound-toggle');
    if (button) button.textContent = muted ? 'Sound: Off' : 'Sound: On';
  },
};

function robotArt(variant) {
  if (variant === 'right') {
    return `
      <svg class="robot-svg" viewBox="0 0 220 300" role="img" aria-label="Coral robot duelist">
        <defs>
          <linearGradient id="coralBody" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#ffd0d6"/>
            <stop offset="0.45" stop-color="#ff6b7f"/>
            <stop offset="1" stop-color="#c91f3c"/>
          </linearGradient>
          <linearGradient id="coralGlow" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#ffd0d6"/>
            <stop offset="1" stop-color="#ff6b7f"/>
          </linearGradient>
        </defs>
        <circle cx="112" cy="246" r="96" fill="#ff5d73" opacity="0.13"/>
        <path d="M112 18v34" stroke="#ffd0d6" stroke-width="7" stroke-linecap="round"/>
        <circle cx="112" cy="14" r="12" fill="#ffcc4d"/>
        <path d="M52 74c0-26 20-44 46-44s46 18 46 44v34c0 24-18 40-46 40s-46-16-46-40z" fill="url(#coralBody)" stroke="#fff0f2" stroke-width="5"/>
        <path d="M66 104h88v20c0 16-14 26-34 26s-34-10-34-26z" fill="#2a0710"/>
        <path d="M82 112h26v14H82z" fill="#ffd0d6"/>
        <path d="M142 112h22v14h-22z" fill="#ffcc4d"/>
        <path d="M84 146h52v12c0 8-8 12-18 12s-18-4-18-12z" fill="#2a0710"/>
        <rect x="68" y="158" width="88" height="108" rx="28" fill="url(#coralBody)" stroke="#fff0f2" stroke-width="5"/>
        <rect x="86" y="178" width="48" height="62" rx="16" fill="#2a0710" opacity="0.88"/>
        <path d="M96 200h28v8H96z" fill="#ffcc4d"/>
        <path d="M96 216h28v8H96z" fill="#ff5d73"/>
        <path d="M34 182h30v74H34z" rx="15" fill="#c91f3c" stroke="#fff0f2" stroke-width="4"/>
        <path d="M156 182h30v74h-30z" rx="15" fill="#c91f3c" stroke="#fff0f2" stroke-width="4"/>
        <path d="M44 252h48v26H44z" rx="6" fill="#2a0710"/>
        <path d="M128 252h48v26h-48z" rx="6" fill="#2a0710"/>
        <path d="M56 262h34v14H56z" fill="#ffcc4d"/>
        <path d="M130 262h34v14h-34z" fill="#ffcc4d"/>
      </svg>`;
  }
  return `
    <svg class="robot-svg" viewBox="0 0 220 300" role="img" aria-label="Cyan robot duelist">
      <defs>
        <linearGradient id="cyanBody" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#bff9ff"/>
          <stop offset="0.45" stop-color="#22d3ee"/>
          <stop offset="1" stop-color="#0b7f9e"/>
        </linearGradient>
        <linearGradient id="cyanGlow" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#bff9ff"/>
          <stop offset="1" stop-color="#22d3ee"/>
        </linearGradient>
      </defs>
      <circle cx="108" cy="246" r="96" fill="#22d3ee" opacity="0.14"/>
      <path d="M108 20v34" stroke="#bff9ff" stroke-width="7" stroke-linecap="round"/>
      <circle cx="108" cy="14" r="12" fill="#ffcc4d"/>
      <rect x="54" y="62" width="112" height="96" rx="30" fill="url(#cyanBody)" stroke="#eafeff" stroke-width="5"/>
      <path d="M70 98h80v26c0 18-16 30-40 30s-40-12-40-30z" fill="#062b38"/>
      <path d="M86 106h30v14H86z" fill="#8ff9ff"/>
      <path d="M134 106h24v14h-24z" fill="#ff5d73"/>
      <path d="M88 142h44v12c0 9-8 14-18 14s-18-5-18-14z" fill="#062b38"/>
      <rect x="66" y="158" width="88" height="112" rx="26" fill="url(#cyanBody)" stroke="#eafeff" stroke-width="5"/>
      <rect x="84" y="178" width="52" height="66" rx="16" fill="#062b38" opacity="0.88"/>
      <circle cx="100" cy="198" r="9" fill="#ffcc4d"/>
      <circle cx="120" cy="198" r="9" fill="#22d3ee"/>
      <path d="M38 184h30v76H38z" rx="15" fill="#0b7f9e" stroke="#eafeff" stroke-width="4"/>
      <path d="M152 184h30v76h-30z" rx="15" fill="#0b7f9e" stroke="#eafeff" stroke-width="4"/>
      <path d="M50 258h50v24H50z" rx="6" fill="#062b38"/>
      <path d="M120 258h50v24h-50z" rx="6" fill="#062b38"/>
      <path d="M62 268h34v14H62z" fill="#ffcc4d"/>
      <path d="M124 268h34v14h-34z" fill="#ffcc4d"/>
    </svg>`;
}

function flatEntry(log, flatIndex) {
  if (!log || flatIndex < 0 || flatIndex >= 60) return null;
  const playingIndex = Math.floor(flatIndex / ORDER_COUNT);
  const orderIndex = flatIndex % ORDER_COUNT;
  return {
    flatIndex,
    playing: playingIndex + 1,
    orderIndex,
    entry: log.playings[playingIndex].orders[orderIndex],
  };
}

function combinedTotals(log, resolvedCount) {
  const totals = {};
  if (!log) return totals;
  const limit = Math.min(60, Math.max(0, resolvedCount));
  for (let index = 0; index < limit; index += 1) {
    const item = flatEntry(log, index);
    if (!item) break;
    if (item.entry.winner === 'A') {
      const id = log.playings[item.playing - 1].seats.A;
      totals[id] = (totals[id] ?? 0) + item.entry.profit.A;
    } else if (item.entry.winner === 'B') {
      const id = log.playings[item.playing - 1].seats.B;
      totals[id] = (totals[id] ?? 0) + item.entry.profit.B;
    }
  }
  return totals;
}

function seatBot(log, playing, seat) {
  if (!log) return null;
  const id = log.playings[playing - 1].seats[seat];
  return log.bots.find((bot) => bot.id === id) ?? { id, name: id, personality: '' };
}

function botName(log, id) {
  return log?.bots.find((bot) => bot.id === id)?.name ?? id;
}

function capacitiesFor(log, cursor, revealed) {
  if (!log) return { A: START_CAPACITY, B: START_CAPACITY };
  const flatIndex = revealed ? cursor : Math.max(0, cursor - 1);
  const item = flatEntry(log, flatIndex);
  if (!item) return { A: START_CAPACITY, B: START_CAPACITY };
  const key = revealed ? 'capacityAfter' : 'capacityBefore';
  return {
    A: item.entry[key]?.A ?? START_CAPACITY,
    B: item.entry[key]?.B ?? START_CAPACITY,
  };
}

function validationReasonText(reason) {
  if (!reason) return 'valid';
  if (reason === 'pass') return 'pass';
  if (reason === 'not-above-cost') return 'at/below cost';
  if (reason === 'above-ceiling') return 'above ceiling';
  if (reason === 'insufficient-capacity') return 'over capacity';
  if (reason === 'not-integer') return 'not an integer';
  if (reason === 'no-valid-bid') return 'no valid bid';
  if (reason === 'seat-a-tie-break') return 'seat A tie-break';
  if (reason === 'seat-b-only-valid-bid') return 'only B valid';
  return reason;
}

function orderExplanation(entry, log) {
  if (!entry) return 'No order at this position.';
  const a = seatBot(log, entry.playing ?? 1, 'A');
  const b = seatBot(log, entry.playing ?? 1, 'B');
  if (entry.winner === null) {
    return `No valid bid: A ${validationReasonText(entry.validation.A.reason)}, B ${validationReasonText(entry.validation.B.reason)}. The order goes to nobody.`;
  }
  if (entry.tie) {
    return `Both bids are ${entry.bids.A}; the fixed seat A priority gives the order to ${a.name}.`;
  }
  const winnerSeat = entry.winner;
  const loserSeat = winnerSeat === 'A' ? 'B' : 'A';
  const winner = winnerSeat === 'A' ? a : b;
  const loser = loserSeat === 'A' ? a : b;
  const winnerBid = entry.bids[winnerSeat];
  const loserBid = entry.bids[loserSeat];
  const loserText = loserBid === null ? 'passes' : `bids ${loserBid}`;
  return `${winner.name} bids ${winnerBid} and ${loser.name} ${loserText}; the lowest valid bid wins, so ${winner.name} takes the order for ${entry.profit[winnerSeat]} profit after ${entry.size * COST_PER_UNIT} cost.`;
}

function shortCommentary(entry, log) {
  if (!entry) return 'The arena waits for a bot bid.';
  if (entry.winner === null) return 'No valid bid: nobody takes this order.';
  if (entry.tie) return `Tie at ${entry.bids.A}; seat A priority wins.`;
  const winnerSeat = entry.winner;
  const winner = seatBot(log, entry.playing ?? 1, winnerSeat);
  return `${winner.name} wins at ${entry.bids[winnerSeat]} for ${entry.profit[winnerSeat]} profit.`;
}

function statusFor(cursor, revealed, finished) {
  if (finished) return 'FINAL';
  if (revealed) return 'REVEALED';
  return 'SEALED';
}

function arenaScreenHTML() {
  return `
    <div class="rules-strip">
      <span><b>30</b> orders</span>
      <span><b>24</b> capacity each</span>
      <span><b>3</b> pts per unit cost</span>
      <span>lowest valid bid wins</span>
      <span>seats swapped ×2</span>
    </div>
    <div class="settings-bar">
      <label>Seed <input id="seed-input" type="text" value="20261213" spellcheck="false"></label>
      <label>Bot A <select id="select-a"></select></label>
      <label>Bot B <select id="select-b"></select></label>
      <button id="random-seed" type="button">Random seed</button>
      <span class="settings-hint">Same seed + same bots = identical log and hash.</span>
    </div>
    <div class="arena-grid">
      <section class="duelist left" id="duelist-a">
        <div class="mascot">${robotArt('left')}</div>
        <div class="duelist-head"><span class="seat-tag">SEAT A</span><h2 id="name-a">—</h2><p id="persona-a">—</p></div>
        <div class="stat-block"><span class="stat-label">SCORE</span><span class="stat-score" id="score-a">000</span></div>
        <div class="capacity-block"><span class="stat-label">CAPACITY</span><div class="cap-track"><div class="cap-fill cyan" id="cap-a-fill"></div></div><span class="cap-num" id="cap-a-num">24/24</span></div>
      </section>
      <div class="center-stage">
        <div class="vs" aria-hidden="true">VS</div>
        <div class="order-card" id="order-card">
          <div class="order-head"><span id="order-kicker">ORDER 1 / 30</span><span id="order-params">SIZE 1 · CEILING 10</span></div>
          <div class="envelopes">
            <div class="envelope left" id="env-a"><div class="env-flap"></div><div class="env-bid" id="bid-a">?</div><div class="env-caption">BOT A BID</div></div>
            <div class="envelope right" id="env-b"><div class="env-flap"></div><div class="env-bid" id="bid-b">?</div><div class="env-caption">BOT B BID</div></div>
          </div>
          <div class="result-line" id="result-line">Sealed bids hidden. Step to reveal.</div>
          <div class="commentator" id="commentator">Both bots submit one hidden integer bid or pass.</div>
        </div>
        <div class="seed-hash">
          <div class="seed-block"><span class="stat-label">SEED</span><span class="big-seed" id="seed-display">—</span></div>
          <div class="hash-block"><span class="stat-label">LOG HASH</span><span class="big-hash" id="hash-display">—</span></div>
        </div>
      </div>
      <section class="duelist right" id="duelist-b">
        <div class="mascot">${robotArt('right')}</div>
        <div class="duelist-head"><span class="seat-tag">SEAT B</span><h2 id="name-b">—</h2><p id="persona-b">—</p></div>
        <div class="stat-block"><span class="stat-label">SCORE</span><span class="stat-score" id="score-b">000</span></div>
        <div class="capacity-block"><span class="stat-label">CAPACITY</span><div class="cap-track"><div class="cap-fill coral" id="cap-b-fill"></div></div><span class="cap-num" id="cap-b-num">24/24</span></div>
      </section>
    </div>
    <div class="controls-bar">
      <button id="play-toggle" type="button">Play</button>
      <button id="step" type="button">Step</button>
      <button id="back" type="button">Back</button>
      <button id="restart" type="button">Restart</button>
      <label class="speed-label">Speed <input id="speed" type="range" min="1" max="10" value="4"></label>
      <span class="position" id="position">Order 1 / 30 · Playing 1 · SEALED</span>
    </div>
    <details class="editor-panel" id="editor-panel">
      <summary>Custom bot editor · sandboxed worker · 1200 ms timeout</summary>
      <div class="editor-grid">
        <label>Bot name <input id="editor-name" type="text" value="My Sprinter" maxlength="40"></label>
        <label class="code-label">Bot code <textarea id="editor-code" spellcheck="false">function bot(state) {
  const cost = state.size * 3;
  if (state.capacity < state.size || state.ceiling <= cost) return null;
  return cost + 1;
}</textarea></label>
      </div>
      <div class="editor-actions">
        <button id="editor-save" type="button">Save version</button>
        <button id="editor-test" type="button">Test in worker</button>
        <button id="editor-timeout" type="button">Test timeout</button>
        <button id="editor-use-a" type="button">Use as A</button>
        <button id="editor-use-b" type="button">Use as B</button>
        <button id="editor-clear" type="button">Clear saved</button>
      </div>
      <div class="editor-status" id="editor-status">Save a version, then choose it in the Arena A or B select.</div>
      <div class="saved-list" id="saved-list"></div>
    </details>
    <div class="arena-footnote">
      <span><b>Bot interface:</b> bot(state) → integer | null</span>
      <span>state: size, ceiling, capacity, ordersLeft, history, seat, playing, seed</span>
      <span>invalid bids are rejected; no valid bid means nobody wins</span>
    </div>`;
}

async function refreshArena({ reset = false, auto = null } = {}) {
  const arena = appState.arena;
  const key = `${arena.seed}|${arena.a}|${arena.b}`;
  if (reset) {
    arena.cursor = 0;
    arena.revealed = false;
    arena.playing = false;
    if (arena.timer) clearTimeout(arena.timer);
    arena.notice = '';
  }
  if (arena.key === key && arena.log && !reset) {
    paintArena();
    return;
  }
  arena.loading = true;
  arena.key = key;
  paintArena();
  const botA = arenaBot(arena.a);
  const botB = arenaBot(arena.b);
  if (!botA || !botB) {
    arena.loading = false;
    arena.notice = 'Choose two bots.';
    paintArena();
    return;
  }
  try {
    const log = await runDuel(botA, botB, arena.seed);
    arena.log = log;
    const autoValue = auto ?? arena.auto;
    if (autoValue > 0) {
      arena.cursor = Math.min(59, autoValue - 1);
      arena.revealed = autoValue > 0;
    } else if (reset) {
      arena.cursor = 0;
      arena.revealed = false;
    }
    arena.loading = false;
    arena.notice = log.errors.length > 0 ? `${log.errors.length} bot call error(s) in this log.` : '';
  } catch (error) {
    arena.loading = false;
    arena.notice = error instanceof Error ? error.message : String(error);
  }
  paintArena();
}

function paintArena() {
  const arena = appState.arena;
  const screen = $('#screen-arena');
  if (!screen) return;
  const log = arena.log;
  const cursor = Math.max(0, Math.min(59, arena.cursor));
  const revealed = arena.revealed && cursor < 60;
  const finished = Boolean(log) && cursor === 59 && revealed;
  const current = flatEntry(log, cursor);
  const previous = flatEntry(log, Math.max(0, cursor - 1));
  const item = revealed ? current : previous;
  const entry = item?.entry ?? null;
  const totals = combinedTotals(log, revealed ? cursor + 1 : cursor);
  const caps = capacitiesFor(log, cursor, revealed);

  const seatA = log ? log.playings[Math.min(1, Math.floor(cursor / ORDER_COUNT))].seats.A : arena.a;
  const seatB = log ? log.playings[Math.min(1, Math.floor(cursor / ORDER_COUNT))].seats.B : arena.b;
  const botA = log?.bots.find((bot) => bot.id === seatA) ?? { id: seatA, name: seatA, personality: '' };
  const botB = log?.bots.find((bot) => bot.id === seatB) ?? { id: seatB, name: seatB, personality: '' };

  $('#name-a').textContent = botA.name;
  $('#persona-a').textContent = botA.personality ?? '';
  $('#name-b').textContent = botB.name;
  $('#persona-b').textContent = botB.personality ?? '';
  $('#score-a').textContent = pad3(totals[seatA] ?? 0);
  $('#score-b').textContent = pad3(totals[seatB] ?? 0);
  $('#cap-a-fill').style.width = `${Math.max(0, Math.min(100, (caps.A / START_CAPACITY) * 100))}%`;
  $('#cap-b-fill').style.width = `${Math.max(0, Math.min(100, (caps.B / START_CAPACITY) * 100))}%`;
  $('#cap-a-num').textContent = `${caps.A}/${START_CAPACITY}`;
  $('#cap-b-num').textContent = `${caps.B}/${START_CAPACITY}`;

  if (!log) {
    $('#order-kicker').textContent = arena.loading ? 'DEALING ORDER…' : 'ORDER — / —';
    $('#order-params').textContent = 'LOADING THE ARENA';
    $('#bid-a').textContent = '?';
    $('#bid-b').textContent = '?';
    $('#env-a').className = 'envelope left sealed';
    $('#env-b').className = 'envelope right sealed';
    $('#result-line').textContent = arena.notice || 'Waiting for the duel engine.';
    $('#commentator').textContent = 'The arena is building the deterministic log from the seed and bot code.';
    $('#seed-display').textContent = arena.seed;
    $('#hash-display').textContent = '—';
    $('#position').textContent = 'Order — / 30 · Playing — · LOADING';
    $('#play-toggle').textContent = 'Play';
    return;
  }

  const playingIndex = Math.min(1, Math.floor(cursor / ORDER_COUNT));
  const orderIndex = cursor % ORDER_COUNT;
  const playing = log.playings[playingIndex];
  const order = entry ?? playing.orders[orderIndex];
  $('#order-kicker').textContent = finished
    ? 'FINAL · 30 ORDERS ×2 PLAYINGS'
    : `PLAYING ${playingIndex + 1} · ORDER ${orderIndex + 1} / 30 · ${statusFor(cursor, revealed, finished)}`;
  $('#order-params').textContent = `SIZE ${order.size} · CEILING ${order.ceiling} · COST ${order.size * COST_PER_UNIT}`;

  const reveal = Boolean(entry) && (revealed || finished);
  $('#env-a').className = `envelope left ${reveal ? 'open' : 'sealed'} ${entry?.winner === 'A' ? 'won' : entry?.winner === 'B' ? 'lost' : ''}`;
  $('#env-b').className = `envelope right ${reveal ? 'open' : 'sealed'} ${entry?.winner === 'B' ? 'won' : entry?.winner === 'A' ? 'lost' : ''}`;
  $('#bid-a').textContent = !reveal ? '?' : (entry?.bids.A === null || entry?.bids.A === undefined ? 'PASS' : String(entry.bids.A));
  $('#bid-b').textContent = !reveal ? '?' : (entry?.bids.B === null || entry?.bids.B === undefined ? 'PASS' : String(entry.bids.B));

  if (!entry) {
    $('#result-line').textContent = arena.notice || 'No order at this position.';
    $('#commentator').textContent = 'The arena waits for the next order.';
  } else if (!reveal) {
    $('#result-line').textContent = 'Sealed. Both bids hidden until the next step.';
    $('#commentator').textContent = `${botA.name} holds ${caps.A} capacity and ${botB.name} holds ${caps.B}. Each submits one hidden integer bid or pass; the lowest valid bid wins.`;
  } else if (finished) {
    const winner = log.result === 'draw' ? 'Draw' : botName(log, log.result);
    $('#result-line').textContent = `FINAL ${winner} · margin ${log.margin} · totals A ${pad3(totals[seatA] ?? 0)} / B ${pad3(totals[seatB] ?? 0)}`;
    $('#commentator').textContent = `${orderExplanation(entry, log)} The two playings are summed; higher total wins, equal is a draw.`;
  } else {
    const winnerName = entry.winner === null ? 'Nobody' : botName(log, entry.winnerBot);
    if (entry.winner === null) {
      $('#result-line').textContent = 'NO VALID BID · order goes to nobody';
    } else if (entry.tie) {
      $('#result-line').textContent = `TIE ${entry.bids.A} · seat A priority · ${winnerName} wins`;
    } else {
      $('#result-line').textContent = `${winnerName} wins at ${entry.bids[entry.winner]} · profit ${entry.profit[entry.winner]} · cost ${entry.size * COST_PER_UNIT}`;
    }
    if (arena.notice) $('#result-line').textContent += ` · ${arena.notice}`;
    $('#commentator').textContent = shortCommentary(entry, log);
  }

  $('#seed-display').textContent = log.seed;
  $('#hash-display').textContent = log.hash;
  $('#position').textContent = `Order ${orderIndex + 1} / 30 · Playing ${playingIndex + 1} · ${statusFor(cursor, revealed, finished)} · A ${pad3(totals[seatA] ?? 0)} / B ${pad3(totals[seatB] ?? 0)}`;
  $('#play-toggle').textContent = arena.playing ? 'Pause' : 'Play';
  $('#play-toggle').classList.toggle('active', arena.playing);
  $('#back').disabled = cursor === 0 && !revealed;
  $('#step').disabled = finished;
}

function arenaSpeed() {
  const speed = Number($('#speed')?.value ?? 4);
  return Math.max(140, 1200 - speed * 100);
}

function arenaTick() {
  const arena = appState.arena;
  if (!arena.playing) return;
  if (!arena.log) {
    arena.playing = false;
    paintArena();
    return;
  }
  if (arena.revealed) {
    if (arena.cursor >= 59) {
      arena.playing = false;
      paintArena();
      return;
    }
    arena.cursor += 1;
    arena.revealed = false;
  } else {
    arena.revealed = true;
    const item = flatEntry(arena.log, arena.cursor);
    if (item) {
      if (item.entry.winner === null) audio.play('pass');
      else if (item.entry.tie) audio.play('tie');
      else audio.play('win');
      if (arena.cursor === 59) audio.play('turn');
    }
  }
  paintArena();
  arena.timer = setTimeout(arenaTick, arenaSpeed());
}

function stepArena() {
  const arena = appState.arena;
  if (!arena.log) return;
  if (arena.cursor >= 59 && arena.revealed) return;
  if (arena.revealed) {
    arena.cursor += 1;
    arena.revealed = false;
  } else {
    arena.revealed = true;
    const item = flatEntry(arena.log, arena.cursor);
    if (item) {
      if (item.entry.winner === null) audio.play('pass');
      else if (item.entry.tie) audio.play('tie');
      else audio.play('win');
    }
  }
  paintArena();
}

function backArena() {
  const arena = appState.arena;
  if (!arena.log) return;
  if (arena.revealed) {
    arena.revealed = false;
  } else if (arena.cursor > 0) {
    arena.cursor -= 1;
    arena.revealed = true;
  }
  paintArena();
}

function restartArena() {
  const arena = appState.arena;
  arena.playing = false;
  if (arena.timer) clearTimeout(arena.timer);
  arena.cursor = 0;
  arena.revealed = false;
  paintArena();
}

function arenaOptionsHTML(selected) {
  const options = [
    ...BOTS.map((bot) => ({ id: bot.id, name: bot.name, custom: false })),
    ...appState.versions.map((version) => ({ id: version.id, name: `${version.name} (custom)`, custom: true })),
  ];
  return options.map((option) => `<option value="${escapeHtml(option.id)}"${option.id === selected ? ' selected' : ''}>${escapeHtml(option.name)}</option>`).join('');
}

function fillArenaSelects() {
  const selectA = $('#select-a');
  const selectB = $('#select-b');
  if (selectA) selectA.innerHTML = arenaOptionsHTML(appState.arena.a);
  if (selectB) selectB.innerHTML = arenaOptionsHTML(appState.arena.b);
}

function bindArenaControls() {
  fillArenaSelects();
  const seedInput = $('#seed-input');
  if (seedInput) {
    seedInput.value = appState.arena.seed;
    seedInput.addEventListener('change', () => {
      const value = seedInput.value.trim();
      if (!value) return;
      appState.arena.seed = value;
      appState.arena.auto = 0;
      updateArenaUrl();
      refreshArena({ reset: true, auto: 0 });
    });
  }
  const randomSeed = $('#random-seed');
  if (randomSeed) randomSeed.addEventListener('click', () => {
    const buffer = new Uint32Array(1);
    crypto.getRandomValues(buffer);
    appState.arena.seed = String(buffer[0] % 900000000 + 100000000);
    if (seedInput) seedInput.value = appState.arena.seed;
    appState.arena.auto = 0;
    updateArenaUrl();
    refreshArena({ reset: true, auto: 0 });
  });
  const selectA = $('#select-a');
  const selectB = $('#select-b');
  if (selectA) {
    selectA.value = appState.arena.a;
    selectA.addEventListener('change', () => {
      appState.arena.a = selectA.value;
      appState.arena.auto = 0;
      updateArenaUrl();
      refreshArena({ reset: true, auto: 0 });
    });
  }
  if (selectB) {
    selectB.value = appState.arena.b;
    selectB.addEventListener('change', () => {
      appState.arena.b = selectB.value;
      appState.arena.auto = 0;
      updateArenaUrl();
      refreshArena({ reset: true, auto: 0 });
    });
  }
  const play = $('#play-toggle');
  if (play) play.addEventListener('click', () => {
    if (appState.arena.playing) {
      appState.arena.playing = false;
      if (appState.arena.timer) clearTimeout(appState.arena.timer);
    } else {
      if (appState.arena.cursor >= 59 && appState.arena.revealed) restartArena();
      appState.arena.playing = true;
      audio.play('bid');
    }
    paintArena();
  });
  const step = $('#step');
  if (step) step.addEventListener('click', () => {
    if (appState.arena.playing) {
      appState.arena.playing = false;
      if (appState.arena.timer) clearTimeout(appState.arena.timer);
    }
    stepArena();
    audio.play('bid');
  });
  const back = $('#back');
  if (back) back.addEventListener('click', () => {
    if (appState.arena.playing) {
      appState.arena.playing = false;
      if (appState.arena.timer) clearTimeout(appState.arena.timer);
    }
    backArena();
  });
  const restart = $('#restart');
  if (restart) restart.addEventListener('click', () => {
    appState.arena.playing = false;
    if (appState.arena.timer) clearTimeout(appState.arena.timer);
    restartArena();
  });
  const speed = $('#speed');
  if (speed) speed.addEventListener('input', paintArena);
  const editor = $('#editor-panel');
  if (editor && appState.arena.editorOpen) editor.open = true;
  bindEditor();
  renderSavedList();
  updateArenaUrl();
}

function updateArenaUrl() {
  const params = new URLSearchParams({
    seed: appState.arena.seed,
    a: appState.arena.a,
    b: appState.arena.b,
  });
  if (appState.arena.auto > 0) params.set('auto', String(appState.arena.auto));
  if (appState.arena.editorOpen) params.set('editor', '1');
  history.replaceState(null, '', `#arena?${params.toString()}`);
}

function replayOptionsHTML(selected) {
  const options = [
    ...BOTS.map((bot) => ({ id: bot.id, name: bot.name, custom: false })),
    ...appState.versions.map((version) => ({ id: version.id, name: `${version.name} (custom)`, custom: true })),
  ];
  return options.map((option) => `<option value="${escapeHtml(option.id)}"${option.id === selected ? ' selected' : ''}>${escapeHtml(option.name)}</option>`).join('');
}

function fillReplaySelects() {
  const selectA = $('#r-a');
  const selectB = $('#r-b');
  if (selectA) selectA.innerHTML = replayOptionsHTML(appState.replay.a);
  if (selectB) selectB.innerHTML = replayOptionsHTML(appState.replay.b);
}

function replayScreenHTML() {
  return `
    <div class="replay-head">
      <div class="replay-title"><h1>REPLAY</h1><p>Step every order, see why it was won or lost, and jump to the turning point.</p></div>
      <div class="replay-seedhash">
        <div class="seed-block"><span class="stat-label">SEED</span><span class="big-seed" id="r-seed">—</span></div>
        <div class="hash-block"><span class="stat-label">LOG HASH</span><span class="big-hash" id="r-hash">—</span></div>
        <div class="verify-badge" id="r-verify">VERIFYING…</div>
      </div>
    </div>
    <div class="replay-controls">
      <label>Seed <input id="r-seed-input" type="text" value="20261213" spellcheck="false"></label>
      <label>Bot A <select id="r-a"></select></label>
      <label>Bot B <select id="r-b"></select></label>
      <button id="r-load" type="button">Load from seed</button>
      <select id="r-recent"></select>
      <button id="r-recent-load" type="button">Open recent</button>
      <label class="file-label">Import log <input id="r-import-file" type="file" accept="application/json,.json"></label>
      <button id="r-export" type="button">Export log</button>
      <button id="r-copy" type="button">Copy JSON</button>
      <button id="r-turn" type="button">Jump to turning point</button>
      <button id="r-auto" type="button">Auto-play timeline</button>
      <span class="replay-status" id="r-notice"></span>
    </div>
    <div class="replay-layout">
      <section class="timeline-panel">
        <div class="panel-head"><h2>ORDER TIMELINE · 30 × 2</h2><span class="legend"><i class="flag"></i> lead change · <i class="turn-mark"></i> turning point</span></div>
        <div id="r-timeline" class="timeline"></div>
      </section>
      <section class="replay-detail" id="r-detail"></section>
    </div>`;
}

function saveRecentLog(log) {
  if (!log) return;
  const entry = { seed: log.seed, a: log.bots[0].id, b: log.bots[1].id, hash: log.hash };
  appState.recent = [entry, ...appState.recent.filter((item) =>
    !(item.seed === entry.seed && item.a === entry.a && item.b === entry.b && item.hash === entry.hash))].slice(0, 20);
  saveRecent();
}

function updateReplayUrl() {
  const replay = appState.replay;
  const params = new URLSearchParams({
    seed: replay.seed,
    a: replay.a,
    b: replay.b,
    playing: String(replay.playing),
    order: String(replay.order + 1),
  });
  history.replaceState(null, '', `#replay?${params.toString()}`);
}

function verificationText(verification) {
  if (!verification || verification === 'idle' || verification === 'pending') return 'VERIFYING…';
  if (verification.ok) return `VERIFIED · RE-RUN MATCH ${verification.hash ?? ''}`;
  return `CHECK FAILED · ${verification.reason ?? 'unknown'}`;
}

function renderTimeline() {
  const replay = appState.replay;
  const log = replay.log;
  const container = $('#r-timeline');
  if (!log || !container) return;
  const rows = [1, 2].map((playing) => {
    const chips = log.playings[playing - 1].orders.map((entry, orderIndex) => {
      const selected = replay.playing === playing && replay.order === orderIndex;
      const turning = log.turningPoint?.playing === playing && log.turningPoint?.order === orderIndex;
      const winner = entry.winner === 'A' ? 'A' : entry.winner === 'B' ? 'B' : '–';
      const classes = [
        'chip',
        selected ? 'selected' : '',
        entry.leadChange ? 'lead-change' : '',
        turning ? 'turning' : '',
        entry.winner === null ? 'nobody' : '',
      ].join(' ');
      const flag = entry.leadChange ? '<span class="chip-flag" aria-label="lead change"></span>' : '';
      const turn = turning ? '<span class="chip-turn">TURN</span>' : '';
      return `<button class="${classes}" type="button" data-playing="${playing}" data-order="${orderIndex}" title="Playing ${playing} order ${orderIndex + 1}: ${orderExplanation(entry, log)}">
        <span class="chip-order">${orderIndex + 1}</span>
        <span class="chip-result ${winner === 'A' ? 'A' : winner === 'B' ? 'B' : 'nobody'}">${winner}</span>
        ${flag}
        ${turn}
      </button>`;
    }).join('');
    const seatA = botName(log, log.playings[playing - 1].seats.A);
    const seatB = botName(log, log.playings[playing - 1].seats.B);
    return `<div class="timeline-row"><div class="timeline-label">PLAYING ${playing} · ${escapeHtml(seatA)} vs ${escapeHtml(seatB)}</div><div class="chips">${chips}</div></div>`;
  }).join('');
  container.innerHTML = rows;
}

function paintReplayDetail() {
  const replay = appState.replay;
  const log = replay.log;
  const container = $('#r-detail');
  if (!log || !container) return;
  const playing = Math.max(1, Math.min(2, replay.playing));
  const orderIndex = Math.max(0, Math.min(29, replay.order));
  const entry = log.playings[playing - 1].orders[orderIndex];
  const flatIndex = (playing - 1) * ORDER_COUNT + orderIndex;
  const totals = combinedTotals(log, flatIndex + 1);
  const seatA = log.playings[playing - 1].seats.A;
  const seatB = log.playings[playing - 1].seats.B;
  const botA = log.bots.find((bot) => bot.id === seatA) ?? { id: seatA, name: seatA, personality: '' };
  const botB = log.bots.find((bot) => bot.id === seatB) ?? { id: seatB, name: seatB, personality: '' };
  const turning = log.turningPoint?.playing === playing && log.turningPoint?.order === orderIndex;
  const combinedA = totals[seatA] ?? 0;
  const combinedB = totals[seatB] ?? 0;
  const lead = combinedA - combinedB;
  const bidA = entry.bids.A;
  const bidB = entry.bids.B;
  const validA = entry.validation.A.valid;
  const validB = entry.validation.B.valid;
  const resultText = entry.winner === null
    ? 'NO VALID BID · NOBODY WINS'
    : entry.tie
      ? `TIE ${entry.bids.A} · SEAT A PRIORITY · ${botName(log, entry.winnerBot)} WINS`
      : `${botName(log, entry.winnerBot)} WINS · LOWEST VALID BID ${entry.bids[entry.winner]}`;
  container.innerHTML = `
    <div class="detail-top">
      <div>
        <div class="detail-kicker">PLAYING ${playing} · ORDER ${orderIndex + 1} / 30${turning ? ' · TURNING POINT' : ''}</div>
        <h2>${orderExplanation(entry, log)}</h2>
      </div>
      <div class="result-big ${entry.winner === null ? 'nobody' : entry.tie ? 'tie' : ''}">${resultText}</div>
    </div>
    <div class="detail-orders">
      <div class="detail-card ${entry.winner === 'A' ? 'winner' : ''}">
        <div class="detail-seat">SEAT A · ${escapeHtml(botA.name)}</div>
        <div class="detail-bid">${bidA === null ? 'PASS' : bidA}</div>
        <div class="detail-small">${validA ? 'VALID BID' : `REJECTED · ${validationReasonText(entry.validation.A.reason)}`}</div>
        <div class="detail-small">PROFIT ${entry.profit.A} · CAPACITY ${entry.capacityAfter.A}/${START_CAPACITY}</div>
      </div>
      <div class="detail-card ${entry.winner === 'B' ? 'winner' : ''}">
        <div class="detail-seat">SEAT B · ${escapeHtml(botB.name)}</div>
        <div class="detail-bid">${bidB === null ? 'PASS' : bidB}</div>
        <div class="detail-small">${validB ? 'VALID BID' : `REJECTED · ${validationReasonText(entry.validation.B.reason)}`}</div>
        <div class="detail-small">PROFIT ${entry.profit.B} · CAPACITY ${entry.capacityAfter.B}/${START_CAPACITY}</div>
      </div>
    </div>
    <div class="detail-stats">
      <div><span>SIZE</span><b>${entry.size}</b></div>
      <div><span>CEILING</span><b>${entry.ceiling}</b></div>
      <div><span>COST</span><b>${entry.size * COST_PER_UNIT}</b></div>
      <div><span>PER PLAYING</span><b>A ${entry.cumulative.A} / B ${entry.cumulative.B}</b></div>
      <div><span>COMBINED</span><b>A ${combinedA} / B ${combinedB}</b></div>
      <div><span>LEAD</span><b>${signed(lead)}</b></div>
    </div>
    <div class="detail-foot">
      <span>${entry.winner === null ? 'Neither bid cleared cost, ceiling, and capacity, so the order goes to nobody.' : entry.tie ? 'The bids are equal, so the fixed seat A priority decides the order.' : `The winner spent ${entry.size} capacity and earned ${entry.profit[entry.winner]} points.`}</span>
      <button id="r-turn-here" type="button" class="ghost" ${turning ? 'disabled' : ''}>${turning ? 'TURNING POINT' : 'Jump this order to the turning point?'}</button>
    </div>`;
  const turnHere = $('#r-turn-here');
  if (turnHere && !turning) turnHere.addEventListener('click', jumpToTurningPoint);
}

function paintReplay() {
  const replay = appState.replay;
  const log = replay.log;
  const seedNode = $('#r-seed');
  const hashNode = $('#r-hash');
  const verifyNode = $('#r-verify');
  const noticeNode = $('#r-notice');
  if (seedNode) seedNode.textContent = log?.seed ?? replay.seed;
  if (hashNode) hashNode.textContent = log?.hash ?? '—';
  if (verifyNode) verifyNode.textContent = verificationText(replay.verification);
  if (noticeNode) noticeNode.textContent = replay.notice ?? '';
  const jump = $('#r-turn');
  if (jump) {
    const turning = log?.turningPoint;
    jump.disabled = !turning;
    jump.textContent = turning ? `Jump to turning point (P${turning.playing} O${turning.order + 1})` : 'Jump to turning point';
  }
  const auto = $('#r-auto');
  if (auto) auto.textContent = replay.autoPlaying ? 'Stop auto-play' : 'Auto-play timeline';
  renderTimeline();
  paintReplayDetail();
}

async function verifyReplayLog() {
  const replay = appState.replay;
  if (!replay.log) return;
  replay.verification = 'pending';
  paintReplay();
  const result = await verifyReplay(replay.log, registryForLog(replay.log));
  replay.verification = result;
  paintReplay();
}

async function loadReplay({ seed, a, b, playing = 1, order = 0, turning = false, force = false, updateUrl = true } = {}) {
  const replay = appState.replay;
  const key = `${seed}|${a}|${b}`;
  if (!force && replay.log && replay.key === key) {
    replay.seed = seed;
    replay.a = a;
    replay.b = b;
    if (turning && replay.log.turningPoint) {
      replay.playing = replay.log.turningPoint.playing;
      replay.order = replay.log.turningPoint.order;
    } else {
      replay.playing = Math.max(1, Math.min(2, playing));
      replay.order = Math.max(0, Math.min(29, order));
    }
    paintReplay();
    if (updateUrl) updateReplayUrl();
    return;
  }
  const botA = arenaBot(a);
  const botB = arenaBot(b);
  if (!botA || !botB) {
    replay.notice = 'Choose two bots for this replay.';
    paintReplay();
    return;
  }
  replay.loading = true;
  replay.notice = '';
  paintReplay();
  try {
    const log = await runDuel(botA, botB, seed);
    replay.log = log;
    replay.key = key;
    replay.seed = seed;
    replay.a = a;
    replay.b = b;
    replay.loading = false;
    saveRecentLog(log);
    if (turning && log.turningPoint) {
      replay.playing = log.turningPoint.playing;
      replay.order = log.turningPoint.order;
    } else {
      replay.playing = Math.max(1, Math.min(2, playing));
      replay.order = Math.max(0, Math.min(29, order));
    }
    paintReplay();
    await verifyReplayLog();
    if (updateUrl) updateReplayUrl();
  } catch (error) {
    replay.loading = false;
    replay.notice = error instanceof Error ? error.message : String(error);
    paintReplay();
  }
}

function setReplayPosition(playing, order) {
  const replay = appState.replay;
  replay.playing = Math.max(1, Math.min(2, playing));
  replay.order = Math.max(0, Math.min(29, order));
  if (replay.autoPlaying) {
    replay.autoPlaying = false;
    if (replay.autoTimer) clearTimeout(replay.autoTimer);
  }
  paintReplay();
  updateReplayUrl();
}

function jumpToTurningPoint() {
  const replay = appState.replay;
  const turning = replay.log?.turningPoint;
  if (!turning) {
    replay.notice = 'This log has no clean turning point (a draw or a flat lead).';
    paintReplay();
    return;
  }
  replay.playing = turning.playing;
  replay.order = turning.order;
  paintReplay();
  updateReplayUrl();
}

function toggleReplayAuto() {
  const replay = appState.replay;
  if (replay.autoPlaying) {
    replay.autoPlaying = false;
    if (replay.autoTimer) clearTimeout(replay.autoTimer);
    paintReplay();
    return;
  }
  replay.autoPlaying = true;
  paintReplay();
  const step = () => {
    if (!replay.autoPlaying) return;
    if (replay.playing === 2 && replay.order === 29) {
      replay.autoPlaying = false;
      paintReplay();
      return;
    }
    let playing = replay.playing;
    let order = replay.order + 1;
    if (order >= ORDER_COUNT) {
      playing += 1;
      order = 0;
    }
    replay.playing = playing;
    replay.order = order;
    paintReplay();
    audio.play('bid');
    replay.autoTimer = setTimeout(step, 450);
  };
  replay.autoTimer = setTimeout(step, 250);
}

async function importLogText(text) {
  const parsed = parseLogText(text);
  if (!parsed.ok) return parsed;
  const verification = await verifyReplay(parsed.log, registryForLog(parsed.log));
  if (!verification.ok) return { ok: false, error: verification.reason ?? 'verification failed' };
  const replay = appState.replay;
  replay.log = parsed.log;
  replay.key = `${parsed.log.seed}|${parsed.log.bots[0].id}|${parsed.log.bots[1].id}`;
  replay.seed = parsed.log.seed;
  replay.a = parsed.log.bots[0].id;
  replay.b = parsed.log.bots[1].id;
  replay.verification = verification;
  replay.notice = '';
  if (parsed.log.turningPoint) {
    replay.playing = parsed.log.turningPoint.playing;
    replay.order = parsed.log.turningPoint.order;
  } else {
    replay.playing = 1;
    replay.order = 0;
  }
  saveRecentLog(parsed.log);
  ensureLogBotVersions(parsed.log);
  replay.playing = parsed.log.turningPoint?.playing ?? 1;
  replay.order = parsed.log.turningPoint?.order ?? 0;
  if (location.hash.startsWith('#replay')) {
    history.replaceState(null, '', `#replay?seed=${encodeURIComponent(parsed.log.seed)}&a=${encodeURIComponent(parsed.log.bots[0].id)}&b=${encodeURIComponent(parsed.log.bots[1].id)}&playing=${replay.playing}&order=${replay.order + 1}`);
    replay.notice = 'Imported log verified and loaded.';
    paintReplay();
  } else {
    location.hash = `#replay?seed=${encodeURIComponent(parsed.log.seed)}&a=${encodeURIComponent(parsed.log.bots[0].id)}&b=${encodeURIComponent(parsed.log.bots[1].id)}&playing=${replay.playing}&order=${replay.order + 1}`;
  }
  return { ok: true, log: parsed.log };
}

function bindReplayControls() {
  fillReplaySelects();
  const seedInput = $('#r-seed-input');
  if (seedInput) seedInput.value = appState.replay.seed;
  const selectA = $('#r-a');
  const selectB = $('#r-b');
  if (selectA) selectA.value = appState.replay.a;
  if (selectB) selectB.value = appState.replay.b;
  const load = () => loadReplay({
    seed: seedInput?.value.trim() || appState.replay.seed,
    a: selectA?.value || appState.replay.a,
    b: selectB?.value || appState.replay.b,
    playing: 1,
    order: 0,
    force: true,
  });
  const loadButton = $('#r-load');
  if (loadButton) loadButton.addEventListener('click', load);
  if (selectA) selectA.addEventListener('change', load);
  if (selectB) selectB.addEventListener('change', load);
  if (seedInput) seedInput.addEventListener('change', load);
  const recent = $('#r-recent');
  if (recent) {
    recent.innerHTML = appState.recent.map((entry) => `<option value="${escapeHtml(entry.seed)}|${escapeHtml(entry.a)}|${escapeHtml(entry.b)}|${escapeHtml(entry.hash)}">${escapeHtml(entry.seed)} · ${escapeHtml(entry.a)} vs ${escapeHtml(entry.b)} · ${escapeHtml(entry.hash.slice(0, 8))}</option>`).join('') || '<option value="">No recent duels</option>';
    $('#r-recent-load').addEventListener('click', () => {
      const [seed, a, b] = recent.value.split('|');
      if (seed) loadReplay({ seed, a, b, playing: 1, order: 0, force: true });
    });
  }
  const file = $('#r-import-file');
  if (file) file.addEventListener('change', async () => {
    const fileItem = file.files?.[0];
    if (!fileItem) return;
    const text = await fileItem.text();
    const result = await importLogText(text);
    file.value = '';
    if (!result.ok) {
      appState.replay.notice = `Import failed: ${result.error}`;
      paintReplay();
    }
  });
  const exportButton = $('#r-export');
  if (exportButton) exportButton.addEventListener('click', () => {
    if (!appState.replay.log) {
      appState.replay.notice = 'No replay log to export yet.';
      paintReplay();
      return;
    }
    downloadLog(appState.replay.log);
    appState.replay.notice = `Exported ${exportFilename(appState.replay.log)}`;
    paintReplay();
  });
  const copyButton = $('#r-copy');
  if (copyButton) copyButton.addEventListener('click', async () => {
    if (!appState.replay.log) return;
    const ok = await copyText(logToJson(appState.replay.log));
    appState.replay.notice = ok ? 'Copied full duel JSON to the clipboard.' : 'Copy failed; use Export log.';
    paintReplay();
  });
  const turn = $('#r-turn');
  if (turn) turn.addEventListener('click', jumpToTurningPoint);
  const auto = $('#r-auto');
  if (auto) auto.addEventListener('click', toggleReplayAuto);
  const timeline = $('#r-timeline');
  if (timeline) timeline.addEventListener('click', (event) => {
    const chip = event.target.closest('.chip');
    if (!chip) return;
    setReplayPosition(Number(chip.dataset.playing), Number(chip.dataset.order));
  });
  paintReplay();
}

async function renderReplay(params) {
  const screen = $('#screen-replay');
  if (!screen) return;
  screen.innerHTML = replayScreenHTML();
  appState.replay.built = true;
  const seed = params.get('seed') ?? appState.replay.seed;
  const a = params.get('a') ?? appState.replay.a;
  const b = params.get('b') ?? appState.replay.b;
  appState.replay.seed = seed;
  appState.replay.a = a;
  appState.replay.b = b;
  const playing = Number(params.get('playing') ?? 1);
  const order = Number(params.get('order') ?? 1);
  const turning = params.get('turning') === '1';
  await loadReplay({
    seed,
    a,
    b,
    playing,
    order: Number.isFinite(order) ? order - 1 : 0,
    turning,
    force: true,
    updateUrl: false,
  });
  bindReplayControls();
}

function versionOptionsHTML(selected) {
  return allVersions().map((version) => {
    const value = version.versionId ?? version.id;
    return `<option value="${escapeHtml(value)}"${value === selected ? ' selected' : ''}>${escapeHtml(version.name)} [${escapeHtml(value)}]</option>`;
  }).join('');
}

function leagueTableHTML(data) {
  if (!data) return '<tr><td colspan="6">Computing 112 duels…</td></tr>';
  return data.standings.map((row, index) => `<tr class="${index === 0 ? 'first' : ''}">
    <td class="rank">${index + 1}</td>
    <td class="bot-name"><strong>${escapeHtml(row.name)}</strong><small>${escapeHtml(row.id)}</small></td>
    <td>${row.wins}-${row.draws}-${row.losses}</td>
    <td class="pts">${row.leaguePoints}</td>
    <td>${row.averageScore.toFixed(1)}</td>
    <td>${Math.round(row.elo)}</td>
  </tr>`).join('');
}

function changedItemHTML(item) {
  const seat = (result) => result.winner === 'A' ? 'Seat A' : result.winner === 'B' ? 'Seat B' : 'nobody';
  const bidText = (result) => `${result.bids.A === null ? 'pass' : result.bids.A}/${result.bids.B === null ? 'pass' : result.bids.B}`;
  const profitText = (result) => `${result.profit.A}/${result.profit.B}`;
  return `<li>
    <div class="changed-title">P${item.playing} · O${item.order + 1} · size ${item.size} · ceiling ${item.ceiling} <span>${escapeHtml(item.why)}</span></div>
    <div class="changed-row"><span>X</span><span>${seat(item.resultA)} · bids ${bidText(item.resultA)} · profit ${profitText(item.resultA)}</span></div>
    <div class="changed-row"><span>Y</span><span>${seat(item.resultB)} · bids ${bidText(item.resultB)} · profit ${profitText(item.resultB)}</span></div>
  </li>`;
}

function compareHTML(compare) {
  const diff = compare.scoreDifference;
  const direction = diff > 0 ? 'x-wins' : diff < 0 ? 'y-wins' : 'tie';
  return `
    <div class="compare-verdict">
      <div class="cv"><span class="cv-label">X</span><strong>${escapeHtml(compare.versionA.name)}</strong><code>${escapeHtml(compare.versionA.id)}</code></div>
      <div class="diff-box ${direction}">SCORE DIFFERENCE <b>${signed(diff)}</b><small>X total ${compare.versionAScore} · Y total ${compare.versionBScore}</small></div>
      <div class="cv"><span class="cv-label y">Y</span><strong>${escapeHtml(compare.versionB.name)}</strong><code>${escapeHtml(compare.versionB.id)}</code></div>
    </div>
    <div class="compare-matches">
      ${compare.matches.map((match) => `<div><span>${escapeHtml(match.opponentName)}</span><span>seed ${escapeHtml(match.seed)}</span><span>X ${match.aScore} · Y ${match.bScore}</span><b class="${match.difference > 0 ? 'x' : match.difference < 0 ? 'y' : ''}">${signed(match.difference)}</b></div>`).join('')}
    </div>
    <div class="changed-block">
      <div class="changed-head"><h4>ORDERS WHERE THE RESULT CHANGED</h4><span>${compare.changedOrderCount}</span></div>
      ${compare.changedOrders.length > 0
        ? `<ol class="changed-list">${compare.changedOrders.slice(0, 24).map(changedItemHTML).join('')}</ol>`
        : '<p class="muted">No order result changed between these versions on these seeds.</p>'}
      ${compare.changedOrderCount > 24 ? `<p class="muted">Showing 24 of ${compare.changedOrderCount}; the engine generated the full list.</p>` : ''}
    </div>`;
}

function paintLeague() {
  const league = appState.league;
  const status = $('#league-status');
  if (status) status.textContent = league.loading ? 'COMPUTING 112 DUELS…' : `${league.data?.meta.duelCount ?? 112} DUELS · ${league.data?.standings.length ?? 8} BOTS`;
  const meta = $('#league-meta');
  if (meta) {
    meta.textContent = league.loading
      ? 'COMPUTING THE ROUND-ROBIN AND THE VERSION LAB…'
      : '8 BOTS · 28 PAIRS · 2 SEEDS · BOTH SEAT ORDERS · 112 DUELS · 3/1/0 · ELO 1500 K32';
  }
  const body = $('#league-body');
  if (body) body.innerHTML = leagueTableHTML(league.data);
  const result = $('#compare-result');
  if (result) {
    result.innerHTML = league.compareLoading || !league.compare
      ? '<p class="muted">Running the same three opponents on the same seeds…</p>'
      : compareHTML(league.compare);
  }
  const statusLine = $('#dev-status');
  if (statusLine && !statusLine.textContent) statusLine.textContent = 'Export the current replay log or import a full duel log.';
  const recent = $('#dev-recent');
  if (recent && !recent.options.length) {
    recent.innerHTML = appState.recent.map((entry) => `<option value="${escapeHtml(entry.seed)}|${escapeHtml(entry.a)}|${escapeHtml(entry.b)}">${escapeHtml(entry.seed)} · ${escapeHtml(entry.a)} vs ${escapeHtml(entry.b)}</option>`).join('') || '<option value="">No recent duels</option>';
  }
}

async function refreshLeague({ compareOnly = false } = {}) {
  const league = appState.league;
  const token = ++league.token;
  league.loading = true;
  league.compareLoading = true;
  paintLeague();
  const x = versionRuntime(league.x);
  const y = versionRuntime(league.y);
  const opponents = league.opponents.map((id) => getBot(id) ?? getVersion(id)).filter(Boolean);
  if (!x || !y || opponents.length === 0) {
    league.loading = false;
    league.compareLoading = false;
    league.notice = 'Choose two versions and at least one opponent.';
    paintLeague();
    return;
  }
  try {
    const [data, compare] = await Promise.all([
      compareOnly && league.data ? league.data : runLeague(),
      compareVersions(x, y, opponents.map((opponent) => opponent.id), league.seeds),
    ]);
    if (token !== league.token) return;
    league.data = data;
    league.compare = compare;
    league.loading = false;
    league.compareLoading = false;
    league.notice = '';
  } catch (error) {
    league.loading = false;
    league.compareLoading = false;
    league.notice = error instanceof Error ? error.message : String(error);
  }
  paintLeague();
}

function leagueScreenHTML() {
  return `
    <div class="league-head">
      <div><h1>LEAGUE + VERSION LAB</h1><p>30 orders · 24 capacity · cost 3/unit · lowest valid bid wins · seats swapped ×2 · 112 league duels</p></div>
      <div class="league-meta" id="league-meta">COMPUTING…</div>
    </div>
    <div class="league-layout">
      <section class="league-table-panel">
        <div class="panel-head"><h2>LEAGUE TABLE</h2><span id="league-status">COMPUTING 112 DUELS…</span></div>
        <div class="table-scroll"><table>
          <thead><tr><th>#</th><th>BOT</th><th>W-D-L</th><th>PTS</th><th>AVG</th><th>ELO</th></tr></thead>
          <tbody id="league-body"><tr><td colspan="6">Computing…</td></tr></tbody>
        </table></div>
        <div class="table-legend">Points 3 win / 1 draw / 0 loss · average score per duel · Elo 32-point updates in duel order</div>
      </section>
      <section class="compare-panel">
        <div class="panel-head"><h2>VERSION X vs Y</h2><button id="run-compare" type="button">Run comparison</button></div>
        <div class="compare-controls">
          <label>X <select id="compare-x"></select></label>
          <label>Y <select id="compare-y"></select></label>
          <div class="toggle-group"><span>Opponents</span><div id="compare-opponents"></div></div>
          <div class="toggle-group"><span>Seeds</span><div id="compare-seeds"></div></div>
        </div>
        <div id="compare-result" class="compare-result"><p class="muted">Running the same three opponents on the same seeds…</p></div>
      </section>
    </div>
    <section class="dev-strip">
      <div class="dev-block">
        <h4>BOT INTERFACE</h4>
        <code>bot(state) → integer | null</code>
        <p>state: size, ceiling, capacity, ordersLeft, history, seat, playing, seed</p>
        <p>Return an integer bid above cost and at/below ceiling with capacity, or null/pass. Invalid bids are rejected.</p>
      </div>
      <div class="dev-block">
        <h4>DUEL LOG JSON</h4>
        <button id="dev-export" type="button">Export / copy</button>
        <button id="dev-copy" type="button">Copy JSON</button>
        <button id="dev-open-editor" type="button">Open bot editor</button>
        <div class="import-row"><input id="dev-import-file" type="file" accept="application/json,.json"><textarea id="dev-import-text" placeholder="paste duel JSON…" spellcheck="false"></textarea><button id="dev-import-run" type="button">Import & verify</button></div>
        <span id="dev-status" class="dev-status">Export the current replay log or import a full duel log.</span>
      </div>
      <div class="dev-block">
        <h4>RECENT DUELS</h4>
        <select id="dev-recent"></select>
        <button id="dev-recent-load" type="button">Open</button>
        <p class="muted">Imported logs and loaded duels are listed here.</p>
      </div>
    </section>`;
}

function renderLeague() {
  const screen = $('#screen-league');
  if (!screen) return;
  screen.innerHTML = leagueScreenHTML();
  appState.league.built = true;
  bindLeagueControls();
}

function bindLeagueControls() {
  const x = $('#compare-x');
  const y = $('#compare-y');
  if (x) {
    x.innerHTML = versionOptionsHTML(appState.league.x);
    x.value = appState.league.x;
    x.addEventListener('change', () => {
      appState.league.x = x.value;
      refreshLeague();
    });
  }
  if (y) {
    y.innerHTML = versionOptionsHTML(appState.league.y);
    y.value = appState.league.y;
    y.addEventListener('change', () => {
      appState.league.y = y.value;
      refreshLeague();
    });
  }
  const opponents = $('#compare-opponents');
  if (opponents) {
    opponents.innerHTML = DEFAULT_COMPARISON.opponents.map((id) => {
      const bot = getBot(id);
      return `<label class="toggle"><input type="checkbox" value="${id}"${appState.league.opponents.includes(id) ? ' checked' : ''}> ${escapeHtml(bot?.name ?? id)}</label>`;
    }).join('');
    opponents.querySelectorAll('input[type="checkbox"]').forEach((box) => box.addEventListener('change', () => {
      appState.league.opponents = [...opponents.querySelectorAll('input:checked')].map((item) => item.value);
      refreshLeague();
    }));
  }
  const seeds = $('#compare-seeds');
  if (seeds) {
    seeds.innerHTML = LEAGUE_SEEDS.map((seed) => `<label class="toggle"><input type="checkbox" value="${seed}"${appState.league.seeds.includes(seed) ? ' checked' : ''}> seed ${seed}</label>`).join('');
    seeds.querySelectorAll('input[type="checkbox"]').forEach((box) => box.addEventListener('change', () => {
      appState.league.seeds = [...seeds.querySelectorAll('input:checked')].map((item) => Number(item.value));
      refreshLeague();
    }));
  }
  const run = $('#run-compare');
  if (run) run.addEventListener('click', () => refreshLeague());
  const exportButton = $('#dev-export');
  if (exportButton) exportButton.addEventListener('click', async () => {
    const log = await ensureReplayLog();
    if (!log) {
      $('#dev-status').textContent = 'No duel log available.';
      return;
    }
    downloadLog(log);
    const copied = await copyText(logToJson(log));
    $('#dev-status').textContent = copied ? `Exported ${exportFilename(log)} and copied JSON.` : `Exported ${exportFilename(log)} (clipboard unavailable).`;
  });
  const copyButton = $('#dev-copy');
  if (copyButton) copyButton.addEventListener('click', async () => {
    const log = await ensureReplayLog();
    if (!log) return;
    const ok = await copyText(logToJson(log));
    $('#dev-status').textContent = ok ? 'Copied the full duel JSON to the clipboard.' : 'Copy failed; use Export / copy.';
  });
  const openEditor = $('#dev-open-editor');
  if (openEditor) openEditor.addEventListener('click', () => {
    const params = new URLSearchParams({
      seed: appState.arena.seed,
      a: appState.arena.a,
      b: appState.arena.b,
      editor: '1',
    });
    location.hash = `#arena?${params.toString()}`;
  });
  const file = $('#dev-import-file');
  if (file) file.addEventListener('change', async () => {
    const fileItem = file.files?.[0];
    if (!fileItem) return;
    const result = await importLogText(await fileItem.text());
    file.value = '';
    $('#dev-status').textContent = result.ok ? 'Import verified and loaded into Replay.' : `Import failed: ${result.error}`;
  });
  const importText = $('#dev-import-text');
  const importRun = $('#dev-import-run');
  if (importRun) importRun.addEventListener('click', async () => {
    const result = await importLogText(importText?.value ?? '');
    $('#dev-status').textContent = result.ok ? 'Import verified and loaded into Replay.' : `Import failed: ${result.error}`;
  });
  const recent = $('#dev-recent');
  if (recent) {
    recent.innerHTML = appState.recent.map((entry) => `<option value="${escapeHtml(entry.seed)}|${escapeHtml(entry.a)}|${escapeHtml(entry.b)}">${escapeHtml(entry.seed)} · ${escapeHtml(entry.a)} vs ${escapeHtml(entry.b)}</option>`).join('') || '<option value="">No recent duels</option>';
    $('#dev-recent-load').addEventListener('click', () => {
      const [seed, a, b] = recent.value.split('|');
      if (seed) location.hash = `#replay?seed=${encodeURIComponent(seed)}&a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}&playing=1&order=1`;
    });
  }
}

function ensureReplayLog() {
  if (appState.replay.log) return Promise.resolve(appState.replay.log);
  return loadReplay({
    seed: '20261213',
    a: 'volume-sprinter',
    b: 'margin-bot',
    playing: 1,
    order: 0,
    force: true,
    updateUrl: false,
  }).then(() => appState.replay.log);
}

function sampleState(index) {
  const size = 1 + (index % 5);
  const ceiling = 8 + ((index * 7) % 21);
  return {
    seed: '20261213',
    playing: 1,
    seat: 'A',
    orderIndex: index,
    ordersLeft: ORDER_COUNT - index,
    size,
    ceiling,
    capacity: START_CAPACITY,
    history: [],
    opponentId: 'margin-bot',
    selfId: 'custom',
  };
}

function renderSavedList() {
  const list = $('#saved-list');
  if (!list) return;
  if (appState.versions.length === 0) {
    list.innerHTML = '<p class="muted">No saved versions yet.</p>';
    return;
  }
  list.innerHTML = appState.versions.map((version) => `<div class="saved-item">
    <div class="saved-meta"><strong>${escapeHtml(version.name)}</strong><code>${escapeHtml(version.id)}</code><small>${version.code.length} chars</small></div>
    <div class="saved-actions">
      <button type="button" data-action="use" data-slot="A" data-id="${escapeHtml(version.id)}">Use A</button>
      <button type="button" data-action="use" data-slot="B" data-id="${escapeHtml(version.id)}">Use B</button>
      <button type="button" data-action="delete" data-id="${escapeHtml(version.id)}">Delete</button>
    </div>
  </div>`).join('');
}

function bindEditor() {
  const list = $('#saved-list');
  if (list && !list.dataset.bound) {
    list.dataset.bound = '1';
    list.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;
      const id = button.dataset.id;
      if (button.dataset.action === 'use') useVersionAs(button.dataset.slot, id);
      if (button.dataset.action === 'delete') deleteVersion(id);
    });
  }
  const save = $('#editor-save');
  if (save) save.addEventListener('click', saveCustomVersion);
  const test = $('#editor-test');
  if (test) test.addEventListener('click', testCustomBot);
  const timeout = $('#editor-timeout');
  if (timeout) timeout.addEventListener('click', testTimeoutBot);
  const useA = $('#editor-use-a');
  if (useA) useA.addEventListener('click', () => saveAndUse('A'));
  const useB = $('#editor-use-b');
  if (useB) useB.addEventListener('click', () => saveAndUse('B'));
  const clear = $('#editor-clear');
  if (clear) clear.addEventListener('click', clearVersions);
}

function currentEditorCode() {
  return $('#editor-code')?.value ?? '';
}

function currentEditorName() {
  return $('#editor-name')?.value.trim() || 'Custom bot';
}

function setEditorStatus(message) {
  const status = $('#editor-status');
  if (status) status.textContent = message;
}

async function saveCustomVersion() {
  const code = currentEditorCode();
  const name = currentEditorName();
  try {
    const probe = await runCustomBot(code, sampleState(0), CUSTOM_BOT_TIMEOUT_MS);
    if (!probe.ok) throw new Error(probe.error);
    const id = `custom-${hashLog({ code, name }).slice(0, 12)}`;
    const existing = appState.versions.findIndex((entry) => entry.id === id);
    const entry = { id, name, code, version: 'custom', versionId: id };
    if (existing >= 0) appState.versions[existing] = entry;
    else appState.versions.push(entry);
    saveVersions();
    renderSavedList();
    fillArenaSelects();
    setEditorStatus(`Saved ${name} as ${id}. Choose it in Arena A or B, or open the version lab.`);
  } catch (error) {
    setEditorStatus(`Cannot save: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function testCustomBot() {
  const code = currentEditorCode();
  const lines = [];
  for (let index = 0; index < 6; index += 1) {
    const result = await runCustomBot(code, sampleState(index), CUSTOM_BOT_TIMEOUT_MS);
    lines.push(`o${index + 1}: ${result.ok ? (result.value === null ? 'pass' : result.value) : `ERROR ${result.error}`}`);
  }
  setEditorStatus(lines.join(' · '));
}

async function testTimeoutBot() {
  const result = await runCustomBot('function bot(state) { while (true) { } }', sampleState(0), 800);
  setEditorStatus(result.ok ? 'Unexpected: the hanging bot returned.' : `Timeout handled by the sandbox: ${result.error}`);
}

async function saveAndUse(slot) {
  const code = currentEditorCode();
  const name = currentEditorName();
  try {
    const probe = await runCustomBot(code, sampleState(0), CUSTOM_BOT_TIMEOUT_MS);
    if (!probe.ok) throw new Error(probe.error);
    const id = `custom-${hashLog({ code, name }).slice(0, 12)}`;
    if (!appState.versions.some((entry) => entry.id === id)) {
      appState.versions.push({ id, name, code, version: 'custom', versionId: id });
      saveVersions();
      renderSavedList();
    }
    useVersionAs(slot, id);
  } catch (error) {
    setEditorStatus(`Cannot use this bot: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function useVersionAs(slot, id) {
  const entry = appState.versions.find((version) => version.id === id);
  if (!entry) return;
  if (slot === 'A') appState.arena.a = id;
  else appState.arena.b = id;
  appState.arena.auto = 0;
  updateArenaUrl();
  refreshArena({ reset: true, auto: 0 });
}

function deleteVersion(id) {
  appState.versions = appState.versions.filter((version) => version.id !== id);
  saveVersions();
  if (appState.arena.a === id) appState.arena.a = 'volume-sprinter';
  if (appState.arena.b === id) appState.arena.b = 'margin-bot';
  if (appState.league.x === id) appState.league.x = 'margin-bot-v1';
  if (appState.league.y === id) appState.league.y = 'margin-bot-v2';
  renderSavedList();
  fillArenaSelects();
  refreshArena({ reset: true, auto: 0 });
  refreshLeague();
}

function clearVersions() {
  if (appState.versions.length > 0 && !window.confirm('Clear all saved custom bot versions?')) return;
  appState.versions = [];
  saveVersions();
  renderSavedList();
  fillArenaSelects();
  setEditorStatus('Cleared saved versions. Built-in bots remain.');
  refreshArena({ reset: true, auto: 0 });
  refreshLeague();
}

function ensureLogBotVersions(log) {
  for (const bot of log?.bots ?? []) {
    if (!bot.code) continue;
    if (!appState.versions.some((entry) => entry.id === bot.id)) {
      appState.versions.push({ id: bot.id, name: bot.name, code: bot.code, version: 'custom', versionId: bot.id });
      saveVersions();
    }
  }
}

function parseRoute() {
  const raw = location.hash.replace(/^#/, '');
  const [routeName, query = ''] = raw.split('?');
  return { route: routeName || 'arena', params: new URLSearchParams(query) };
}

function arenaKey(params) {
  return [
    params.get('seed') ?? appState.arena.seed,
    params.get('a') ?? appState.arena.a,
    params.get('b') ?? appState.arena.b,
    params.get('auto') ?? '0',
    params.get('editor') === '1' ? '1' : '0',
  ].join('|');
}

async function route() {
  const { route: name, params } = parseRoute();
  const valid = ['arena', 'replay', 'league'].includes(name);
  if (!valid) {
    history.replaceState(null, '', '#arena');
    return route();
  }
  appState.screen = name;
  $('#screen-arena').hidden = name !== 'arena';
  $('#screen-replay').hidden = name !== 'replay';
  $('#screen-league').hidden = name !== 'league';
  $$('.tabs a').forEach((tab) => tab.classList.toggle('active', tab.dataset.screen === name));
  if (name === 'arena') {
    const seed = params.get('seed') ?? appState.arena.seed;
    const a = params.get('a') ?? appState.arena.a;
    const b = params.get('b') ?? appState.arena.b;
    const auto = Number(params.get('auto') ?? 0) || 0;
    const editorOpen = params.get('editor') === '1';
    const key = [seed, a, b, auto, editorOpen ? '1' : '0'].join('|');
    if (!appState.arena.built || appState.arena.shellKey !== key) {
      $('#screen-arena').innerHTML = arenaScreenHTML();
      appState.arena.built = true;
      appState.arena.shellKey = key;
      appState.arena.auto = auto;
      appState.arena.editorOpen = editorOpen;
      appState.arena.seed = seed;
      appState.arena.a = a;
      appState.arena.b = b;
      bindArenaControls();
    } else {
      appState.arena.seed = seed;
      appState.arena.a = a;
      appState.arena.b = b;
      appState.arena.auto = auto;
      appState.arena.editorOpen = editorOpen;
      const seedInput = $('#seed-input');
      if (seedInput) seedInput.value = seed;
      const selectA = $('#select-a');
      const selectB = $('#select-b');
      if (selectA) selectA.value = a;
      if (selectB) selectB.value = b;
      const editor = $('#editor-panel');
      if (editor) editor.open = editorOpen;
    }
    await refreshArena({ reset: true, auto });
  } else if (name === 'replay') {
    if (appState.replay.autoPlaying) {
      appState.replay.autoPlaying = false;
      if (appState.replay.autoTimer) clearTimeout(appState.replay.autoTimer);
    }
    await renderReplay(params);
  } else if (name === 'league') {
    renderLeague();
    await refreshLeague();
  }
  window.scrollTo(0, 0);
}

function boot() {
  if (!location.hash) history.replaceState(null, '', '#arena');
  const soundButton = $('#sound-toggle');
  if (soundButton) {
    soundButton.textContent = appState.sound ? 'Sound: On' : 'Sound: Off';
    soundButton.addEventListener('click', () => audio.setMuted(!audio.muted));
  }
  window.addEventListener('hashchange', () => {
    route().catch(() => {
      const screen = $(`#screen-${appState.screen}`);
      if (screen) screen.innerHTML = '<div class="fatal">The arena hit a routing error. Use the tabs to reload.</div>';
    });
  });
  route().catch(() => {
    const screen = $(`#screen-${appState.screen}`);
    if (screen) screen.innerHTML = '<div class="fatal">The arena failed to start. Reload the page.</div>';
  });
}

boot();