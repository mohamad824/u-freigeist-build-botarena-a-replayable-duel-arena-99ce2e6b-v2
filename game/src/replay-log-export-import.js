import { runDuel, hashLog, ENGINE_VERSION } from './sealed-bid-duel-engine.js';
import { runCustomBot } from './bot-runtime.js';

export function logToJson(log) {
  return `${JSON.stringify(log, null, 2)}\n`;
}

export function verifyLogHash(log) {
  if (!log || typeof log !== 'object' || log.schema !== 'botarena-duel/1') {
    return { ok: false, reason: 'not a BotArena duel log' };
  }
  if (typeof log.hash !== 'string' || log.hash.length === 0) {
    return { ok: false, reason: 'log has no hash' };
  }
  const recomputed = hashLog(log);
  if (recomputed !== log.hash) {
    return { ok: false, reason: 'hash mismatch', recomputed };
  }
  return { ok: true, hash: log.hash, recomputed };
}

export function resolveLogBot(botEntry, registry) {
  if (!botEntry || typeof botEntry !== 'object') throw new Error('log bot entry is missing');
  const builtin = registry?.[botEntry.id];
  if (builtin) return builtin;
  if (typeof botEntry.code === 'string' && botEntry.code.length > 0) {
    return {
      id: botEntry.id,
      name: botEntry.name,
      personality: botEntry.personality ?? 'Saved custom bot',
      code: botEntry.code,
      bot: async (state) => {
        const result = await runCustomBot(botEntry.code, state);
        if (!result.ok) throw new Error(result.error);
        return result.value;
      },
    };
  }
  throw new Error(`unknown bot ${botEntry.id} and no saved code`);
}

export async function verifyReplay(log, registry) {
  const hashCheck = verifyLogHash(log);
  if (!hashCheck.ok) return { ...hashCheck, replayOk: false };
  try {
    const a = resolveLogBot(log.bots[0], registry);
    const b = resolveLogBot(log.bots[1], registry);
    const replayed = await runDuel(a, b, log.seed);
    const replayOk = replayed.hash === log.hash;
    return {
      ok: replayOk,
      hash: log.hash,
      replayHash: replayed.hash,
      reason: replayOk ? null : 're-run from seed does not reproduce the log hash',
    };
  } catch (error) {
    return {
      ok: false,
      hash: log.hash,
      replayHash: null,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

export function parseLogText(text) {
  let log;
  try {
    log = JSON.parse(text);
  } catch (error) {
    return { ok: false, error: `invalid JSON: ${error instanceof Error ? error.message : String(error)}` };
  }
  const hashCheck = verifyLogHash(log);
  if (!hashCheck.ok) return { ok: false, error: hashCheck.reason, log };
  return { ok: true, log, hash: log.hash, engine: log.engine };
}

export function exportFilename(log) {
  const safeSeed = String(log.seed).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 40) || 'duel';
  return `botarena-${safeSeed}-${log.hash}.json`;
}

export function downloadLog(log) {
  const text = logToJson(log);
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = exportFilename(log);
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return text;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    area.remove();
    return copied;
  }
}

export function assertEngine(log) {
  if (log.engine !== ENGINE_VERSION) {
    return `log engine ${log.engine} does not match ${ENGINE_VERSION}`;
  }
  return null;
}