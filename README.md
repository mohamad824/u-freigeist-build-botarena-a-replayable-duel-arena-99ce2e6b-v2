# BotArena: 8 bots, 112-duel league, verified seed replay, turning-point jump, version lab

[![make.fun](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/mohamad824/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b-v2/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/mohamad824/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b-v2/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

BotArena is a fresh, original replayable duel arena for autonomous bots. It implements the sealed-bid delivery rules exactly, generates orders deterministically from a seed with mulberry32, plays every order sequence twice with seats swapped, and ships a hash-verified replay, a 112-duel round-robin league with Elo, a version X-vs-Y lab, and a sandboxed custom bot editor.

## Open it

Node 22+ (the environment has Node 24) and the standard library only. No network, no install, no build step.

```bash
node serve.ts 4173
# open http://127.0.0.1:4173/game/index.html#arena
```

Any static file server rooted at the entry directory also works; the app is plain static files under `game/`. Routes:

- `#arena?seed=20261213&a=volume-sprinter&b=margin-bot&auto=12` — live duel, auto-stepped and paused on a revealed order.
- `#replay?seed=20261213&a=volume-sprinter&b=margin-bot&turning=1` — replay at the turning point, with the full 30×2 timeline.
- `#league` — league table, version X-vs-Y comparison, and the developer strip.

`node main.ts` builds `/output` from any working directory: it copies `game/` and `screenshots/`, then writes `/output/dossier.json` with the provided `buildDossier` from `vendor/makefun-game.ts`. It validates the entry, clears only `/output` contents (never `/output` itself), builds the dossier twice and refuses to write if the two builds differ, and writes byte-identical output on repeated runs.

## Rules shown in the UI

- Exactly 30 delivery orders per order sequence.
- Each order has 1-5 capacity units and pays a ceiling from 8 to 28 points.
- Each bot starts each playing with 24 capacity units.
- Both bots see the order size, ceiling, their own remaining capacity, orders left, and history.
- Each submits one hidden integer bid or passes. A bid is valid only if it is above the bot's cost (3 points per capacity unit), not above the ceiling, and the bot has enough capacity.
- Lowest valid bid wins; equal bids go to fixed seat A (shown in the UI).
- The winner spends the order's capacity and earns bid minus cost. No valid bid means the order goes to nobody.
- Every order sequence is played twice with seats swapped. Higher total across both playings wins; equal is a draw.
- The order sequence comes deterministically from the seed via mulberry32. Same seed + same bots = identical log and hash.

The arena rules strip, replay header, and league header state these rules visibly.

## Bot interface

A bot is a JavaScript function named `bot` that receives visible state and returns an integer bid or `null`/`"pass"`:

```js
function bot(state) {
  const cost = state.size * 3;
  if (state.capacity < state.size || state.ceiling <= cost) return null;
  return cost + 1;
}
```

State fields: `seed`, `playing`, `seat`, `orderIndex`, `ordersLeft`, `size`, `ceiling`, `capacity`, `history` (previous orders with both bids, winner, profit, capacity after, validation), `opponentId`, `selfId`. Return an integer above cost and at/below ceiling with enough capacity, or null/pass. Invalid returns are rejected by the engine.

The custom bot editor in the Arena (and the version lab's "Open bot editor") runs code in a sandboxed Web Worker with a 1200 ms timeout; the worker is terminated on timeout. In Node, the same timeout logic is exercised without Worker. Saved versions go to localStorage inside try/catch and appear in the Arena A/B selects and the version comparison. The version lab compares any two versions against the same three opponents on the same seeds, shows the score difference and every order whose winner or profit changed.

Eight built-in deterministic bots: Volume Sprinter, Margin Bot (v1/v2), Capacity Tactician, Seeded Pseudo-Random, Late-Game Sniper (v1/v2), Ceiling Hugger, Adaptive Shade, and Pass-Heavy Minimalist. Each has a quantified strategy and distinct personality.

## Add a bot

Quick path: open **Custom bot editor** in the Arena, paste a `function bot(state)`, press **Test in worker**, then **Save version**, then **Use as A** or **Use as B**. The version is stored locally and can be compared in the league screen's version lab.

Source path: add an entry to the `BOTS` array in `game/src/reference-bots.js` with `id`, `name`, `personality`, `strategy`, and `bot`. Add a variant to `VERSIONS` if it should appear in the version lab. The league uses the eight base `BOTS`; the version lab uses `VERSIONS` plus saved local versions.

## Tests and build

```bash
node --test tests/*.test.js   # 28 tests: determinism, rules, seat swap, replay, timeout, league/Elo, draw
node main.ts                  # build /output + dossier.json from any cwd
node serve.ts 4173            # local preview
```

Tests prove: identical logs/hashes for the same seed, different seeds differ, invalid bids at/below cost/above ceiling/over capacity, no valid bid = nobody, ties to seat A, capacity/accounting, seat-swap capacity mirroring, replay reproduction and hash verification, tampered-log rejection, custom-code replay, sandbox timeout for hanging bots (simulated in Node without Worker), league 112 duels/28 per bot/3-1-0 points, sequential Elo, version comparison score differences and changed orders, and a full draw.

## Files and screenshots

- `game/index.html`, `game/styles.css` — the app shell and visual system.
- `game/src/sealed-bid-duel-engine.js` — mulberry32 orders, bid validation, resolution, two playing logs, hash, turning point.
- `game/src/reference-bots.js` — eight deterministic bots and versions.
- `game/src/replay-log-export-import.js` — JSON export/import, hash and re-run verification, download/copy helpers.
- `game/src/league-and-version-compare.js` — 112-duel league, points, Elo, version comparison and changed orders.
- `game/src/bot-runtime.js` — sandboxed custom bot execution, worker path, and the testable Node timeout fallback.
- `game/src/arena-app.js` — routing, arena cover, replay timeline/detail, league/version lab, developer strip, custom editor, Web Audio, localStorage.
- `screenshots/1-arena.jpg`, `2-replay.jpg`, `3-league-compare.jpg` — real 1280x800 captures from the running app.
- `shots.json` — screenshot manifest and URL states.
- `serve.ts` — tiny local static server.
- `main.ts` — `/output` build and dossier.
- `vendor/makefun-game.ts` — provided by the coordinator; imported, not modified.
- `.makefun/owner.json` — owner wallet.

`shots.json` and the dossier describe the screenshots; the dossier is built from `game/` and `screenshots/` only.

## Honest notes

- The custom bot worker is browser-sandboxed; the Node test simulates the timeout path because Node has no browser `Worker` global here. A synchronous infinite loop is terminated by the browser worker; the Node fallback tests an asynchronously hanging bot.
- The league's 112 duels are 28 pairs × 2 seeds × 2 seat orders.
- The screenshot captures are real headless-Chromium renders at 1280x800; the source is plain JavaScript/HTML/CSS served locally, with no network calls.