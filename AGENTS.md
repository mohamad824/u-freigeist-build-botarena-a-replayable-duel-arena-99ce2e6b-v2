# AGENTS.md

## What this entry is

BotArena v2-new: a fresh, original replayable sealed-bid duel arena. The playable static game is `game/`; the coordinator-provided dossier builder is `vendor/makefun-game.ts` (import it, never modify it). `main.ts` builds `/output` and `/output/dossier.json`. Screenshots live in `screenshots/` and are described by `shots.json`.

## Commands

From the entry directory (or any cwd for `main.ts`):

```bash
node --test tests/*.test.js   # 28 tests; must all pass
node main.ts                  # create/clean /output contents, copy game/ + screenshots/, write /output/dossier.json
node serve.ts 4173            # static preview at http://127.0.0.1:4173/game/index.html#arena
```

`main.ts` resolves `game/` and `screenshots/` relative to `import.meta.url`, not `process.cwd()`. It creates `/output`, removes only its contents, copies `game/` and `screenshots/`, and writes the dossier with caps: text_max_bytes 163840, screenshots max 4 / max_bytes 262144, game_max_files 993, game_max_bytes 50331648, game_path_max_bytes 1000. It builds the dossier twice and refuses to write if the two builds differ, so repeated runs are byte-identical.

## Architecture

- `game/src/sealed-bid-duel-engine.js`: pure engine. mulberry32, seed hash, 30 orders (size 1-5, ceiling 8-28), cost 3/unit, 24 start capacity, bid validation, lowest-valid-bid resolution with seat-A tie-break, two swapped playings, per-bot totals, result/margin, turning point, and a 12-hex FNV-style log hash over stable-stringified JSON.
- `game/src/reference-bots.js`: eight deterministic built-in bots plus v2 versions. Bots are pure functions of the visible state; no Math.random/Date.
- `game/src/replay-log-export-import.js`: JSON export/import, self-hash verification, re-run verification via `verifyReplay`, download/copy helpers.
- `game/src/league-and-version-compare.js`: 28 pairs × 2 seeds × 2 seat orders = 112 duels, 3/1/0 points, sequential K=32 Elo from 1500, standings, and version X-vs-Y comparison with changed orders.
- `game/src/bot-runtime.js`: custom bot execution. Browser path uses a Blob Worker terminated on a 1200 ms timeout; Node path uses the testable Promise.race timeout fallback (no Worker global).
- `game/src/arena-app.js`: routing (`#arena`, `#replay`, `#league`), arena cover with inline SVG robots and envelopes, replay timeline/detail/turning-point jump, league/version lab, developer strip with JSON export/import, custom bot editor, Web Audio, localStorage try/catch, URL hash/query state.
- `game/styles.css`, `game/index.html`: layout, high-contrast navy/cyan/coral/gold theme, responsive down to phone widths.

## Invariants and tests

- Same seed + same bots must produce the same log object and hash; orders are generated only from the seed.
- Bid validity: integer, > size*3, <= ceiling, size <= capacity. No valid bid => winner null. Tie => seat A. Winner profit = bid - cost; only the winner spends capacity.
- Each playing starts every bot at 24; playings swap seats; totals are per bot across both playings; higher total wins, equal draws.
- League points: 3/1/0; each bot plays 28 duels; Elo is updated sequentially in duel order.
- Replay logs store custom bot code so imports can re-run and verify the hash. Tampered logs must fail.
- Custom bot timeouts must resolve to an error, not hang; synchronous hangs are handled by terminating the browser worker, while Node tests simulate an asynchronously hanging bot.
- No network calls in the app. No secrets in the repository. `.makefun/owner.json` must contain exactly the owner wallet JSON.

## Screenshots and verification

Screenshots are real 1280x800 headless-Chromium captures from the local server, each <= 256 KiB, with URL hash states:

- `1-arena.jpg`: `#arena?seed=20261213&a=volume-sprinter&b=margin-bot&auto=12` (mid-duel, revealed order, PASS/number bids, full seed/hash at 48px, scores/capacity inside frame).
- `2-replay.jpg`: `#replay?seed=20261213&a=volume-sprinter&b=margin-bot&turning=1` (turning point, 60 chips, detail inside frame, verification badge).
- `3-league-compare.jpg`: `#league` (8 rows, score difference, changed-orders list, developer strip inside frame).

Capture with headless Chromium under `~/.cache/ms-playwright` (no npm installs/network). After any visual change, re-shoot and check: mascots unobstructed, title/rules/seed/hash readable, no cut-off controls or panels, all 8 league rows, changed list visible, developer strip present, and no console errors/404s.

## Notes for future edits

- Keep the game source under the dossier text cap (163840 bytes) and the three screenshots under 262144 bytes each.
- Do not add dependencies; the app and tests use Node standard library and browser APIs only.
- Keep `vendor/makefun-game.ts` untouched. `main.ts` must import `buildDossier` and pass the exact caps.
- If you change the engine, update tests (determinism, rules, seat swap, replay, timeout, league/Elo, draw) and re-capture all screenshots; verify `/output` byte identity across two runs from different cwds.