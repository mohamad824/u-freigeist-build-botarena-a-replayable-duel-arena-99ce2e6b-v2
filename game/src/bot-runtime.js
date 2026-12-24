import { normalizeBid } from './sealed-bid-duel-engine.js';

export const CUSTOM_BOT_TIMEOUT_MS = 1200;

export function coerceBid(value) {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '' || trimmed.toLowerCase() === 'pass') return { ok: true, value: null };
    if (!/^-?\d+$/.test(trimmed)) return { ok: false, error: 'custom bot must return an integer bid or pass' };
    return { ok: true, value: Number(trimmed) };
  }
  if (typeof value === 'number' && Number.isInteger(value)) return { ok: true, value };
  return { ok: false, error: 'custom bot must return an integer bid or pass' };
}

export function compileBotSource(code) {
  const factory = new Function(`${code}\n;return (typeof bot === 'function') ? bot : null;`);
  const bot = factory();
  if (typeof bot !== 'function') throw new Error('custom bot must define function bot(state)');
  return bot;
}

export function runBotWithTimeout(botFunction, state, timeoutMs = CUSTOM_BOT_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let finished = false;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      finish({ ok: false, error: `custom bot timed out after ${timeoutMs}ms` });
    }, timeoutMs);
    let result;
    try {
      result = botFunction(state);
    } catch (error) {
      finish({ ok: false, error: error instanceof Error ? error.message : String(error) });
      return;
    }
    if (result && typeof result.then === 'function') {
      result.then(
        (value) => {
          const coerced = coerceBid(value);
          finish(coerced.ok ? { ok: true, value: coerced.value } : coerced);
        },
        (error) => finish({ ok: false, error: error instanceof Error ? error.message : String(error) }),
      );
    } else {
      const coerced = coerceBid(result);
      finish(coerced.ok ? { ok: true, value: coerced.value } : coerced);
    }
  });
}

const workerSource = `
self.onmessage = (event) => {
  const { code, state } = event.data;
  try {
    const factory = new Function(code + "\\n;return (typeof bot === 'function') ? bot : null;");
    const bot = factory();
    if (typeof bot !== 'function') throw new Error("custom bot must define function bot(state)");
    const value = bot(state);
    if (value && typeof value.then === "function") {
      value.then(
        (resolved) => self.postMessage({ ok: true, value: resolved }),
        (error) => self.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) })
      );
    } else {
      self.postMessage({ ok: true, value });
    }
  } catch (error) {
    self.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) });
  }
};`;

function runInWorker(code, state, timeoutMs) {
  return new Promise((resolve) => {
    let finished = false;
    let worker;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      worker.terminate();
      resolve(result);
    };
    const timer = setTimeout(() => {
      finish({ ok: false, error: `custom bot timed out after ${timeoutMs}ms` });
    }, timeoutMs);
    try {
      worker = new Worker(URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' })));
    } catch (error) {
      finish({ ok: false, error: error instanceof Error ? error.message : String(error) });
      return;
    }
    worker.onmessage = (event) => {
      const data = event.data ?? {};
      if (!data.ok) {
        finish({ ok: false, error: data.error ?? 'custom bot failed' });
        return;
      }
      const coerced = coerceBid(data.value);
      finish(coerced.ok ? { ok: true, value: coerced.value } : coerced);
    };
    worker.onerror = (event) => {
      finish({ ok: false, error: event.message || 'custom bot worker error' });
    };
    worker.postMessage({ code, state });
  });
}

export function runCustomBot(code, state, timeoutMs = CUSTOM_BOT_TIMEOUT_MS) {
  const useWorker = typeof window !== 'undefined' && typeof document !== 'undefined' && typeof Worker === 'function' && typeof Blob === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
  if (useWorker) return runInWorker(code, state, timeoutMs);
  try {
    return runBotWithTimeout(compileBotSource(code), state, timeoutMs).then((result) => {
      if (!result.ok) return result;
      return { ok: true, value: normalizeBid(result.value) };
    });
  } catch (error) {
    return Promise.resolve({ ok: false, error: error instanceof Error ? error.message : String(error) });
  }
}