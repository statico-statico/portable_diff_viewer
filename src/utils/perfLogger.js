/* ========================================================================
 * OPT-IN PERFORMANCE LOGGER (window.__DIFF_PERF__)
 * Zero-overhead when disabled. Safe in both browser (file://) and Node.js.
 * Enable via console: window.__DIFF_PERF__.enable()  (persists in localStorage)
 * Or open with query param: ?perf=1
 * ======================================================================== */

const STORAGE_KEY = 'comparador_perf';
const MAX_HISTORY = 1000;
const MAX_LONG_TASKS = 200;

function getNow() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function readInitialEnabled() {
  if (typeof window === 'undefined') return false;
  try {
    if (window.location && window.location.search && /[?&]perf=1(?:&|$)/.test(window.location.search)) {
      return true;
    }
  } catch {}
  try {
    if (window.localStorage && window.localStorage.getItem(STORAGE_KEY) === '1') {
      return true;
    }
  } catch {}
  return false;
}

let enabled = readInitialEnabled();
const history = [];
const longTasks = [];
const accum = Object.create(null);
let longTaskObserver = null;

function round2(n) {
  return Math.round(n * 100) / 100;
}

function summarizeMeta(meta) {
  if (!meta || typeof meta !== 'object') return '';
  const parts = [];
  const keys = Object.keys(meta);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const v = meta[k];
    if (v === undefined || v === null || v === '') continue;
    parts.push(`${k}=${typeof v === 'number' ? round2(v) : String(v)}`);
  }
  return parts.join(', ');
}

function ensureLongTaskObserver() {
  if (longTaskObserver || !enabled) return;
  if (typeof PerformanceObserver !== 'function') return;
  try {
    longTaskObserver = new PerformanceObserver((list) => {
      if (!enabled) return;
      const entries = list.getEntries();
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        if (longTasks.length >= MAX_LONG_TASKS) longTasks.shift();
        longTasks.push({
          durationMs: round2(e.duration),
          startTimeMs: round2(e.startTime),
          name: e.name || 'self'
        });
      }
    });
    longTaskObserver.observe({ type: 'longtask', buffered: false });
  } catch {
    longTaskObserver = null;
  }
}

function disconnectLongTaskObserver() {
  if (!longTaskObserver) return;
  try {
    longTaskObserver.disconnect();
  } catch {}
  longTaskObserver = null;
}

function isEnabled() {
  return enabled;
}

function record(name, ms, meta) {
  if (!enabled) return;
  const entry = {
    name,
    ms: round2(ms),
    at: new Date().toISOString().slice(11, 23),
    meta: meta || null
  };
  if (history.length >= MAX_HISTORY) history.shift();
  history.push(entry);
  if (typeof console !== 'undefined' && typeof console.debug === 'function') {
    const metaText = summarizeMeta(meta);
    console.debug(`[PERF] ${name}: ${entry.ms} ms${metaText ? ` (${metaText})` : ''}`);
  }
}

function start(name, meta) {
  if (!enabled) return null;
  const t0 = getNow();
  const baseMeta = meta || null;
  return {
    end(extraMeta) {
      const merged = baseMeta && extraMeta
        ? Object.assign({}, baseMeta, extraMeta)
        : (extraMeta || baseMeta || null);
      record(name, getNow() - t0, merged);
    }
  };
}

function addAccum(name, ms) {
  if (!enabled) return;
  let bucket = accum[name];
  if (!bucket) {
    bucket = { count: 0, totalMs: 0, maxMs: 0 };
    accum[name] = bucket;
  }
  bucket.count += 1;
  bucket.totalMs += ms;
  if (ms > bucket.maxMs) bucket.maxMs = ms;
}

function resetAccum(prefix) {
  const keys = Object.keys(accum);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (!prefix || k.indexOf(prefix) === 0) {
      delete accum[k];
    }
  }
}

function flushAccum(prefix) {
  if (!enabled) {
    resetAccum(prefix);
    return;
  }
  const keys = Object.keys(accum);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (prefix && k.indexOf(prefix) !== 0) continue;
    const b = accum[k];
    if (b && b.count > 0) {
      record(k, b.totalMs, { calls: b.count, maxMs: b.maxMs });
    }
    delete accum[k];
  }
}

function reset() {
  history.length = 0;
  longTasks.length = 0;
  resetAccum();
  if (typeof console !== 'undefined' && typeof console.info === 'function') {
    console.info('[PERF] Timings cleared.');
  }
}

function enable() {
  enabled = true;
  if (typeof window !== 'undefined') {
    try {
      if (window.localStorage) window.localStorage.setItem(STORAGE_KEY, '1');
    } catch {}
  }
  ensureLongTaskObserver();
  if (typeof console !== 'undefined' && typeof console.info === 'function') {
    console.info('[PERF] Enabled (persisted in localStorage). Reload to capture folder open from scratch, then run window.__DIFF_PERF__.report()');
  }
  return true;
}

function disable() {
  enabled = false;
  if (typeof window !== 'undefined') {
    try {
      if (window.localStorage) window.localStorage.removeItem(STORAGE_KEY);
    } catch {}
  }
  disconnectLongTaskObserver();
  if (typeof console !== 'undefined' && typeof console.info === 'function') {
    console.info('[PERF] Disabled.');
  }
  return false;
}

function getSummary() {
  const byName = Object.create(null);
  for (let i = 0; i < history.length; i++) {
    const h = history[i];
    let row = byName[h.name];
    if (!row) {
      row = {
        metric: h.name,
        count: 0,
        totalMs: 0,
        maxMs: 0,
        lastMs: 0,
        lastMeta: ''
      };
      byName[h.name] = row;
    }
    row.count += 1;
    row.totalMs += h.ms;
    if (h.ms > row.maxMs) row.maxMs = h.ms;
    row.lastMs = h.ms;
    row.lastMeta = summarizeMeta(h.meta);
  }

  const metrics = Object.keys(byName)
    .sort()
    .map((k) => {
      const r = byName[k];
      return {
        metric: r.metric,
        count: r.count,
        totalMs: round2(r.totalMs),
        avgMs: round2(r.totalMs / r.count),
        maxMs: round2(r.maxMs),
        lastMs: round2(r.lastMs),
        lastMeta: r.lastMeta
      };
    });

  let longTaskTotalMs = 0;
  let longTaskMaxMs = 0;
  for (let j = 0; j < longTasks.length; j++) {
    longTaskTotalMs += longTasks[j].durationMs;
    if (longTasks[j].durationMs > longTaskMaxMs) longTaskMaxMs = longTasks[j].durationMs;
  }

  const memory = (typeof performance !== 'undefined' && performance.memory)
    ? {
        usedMB: round2(performance.memory.usedJSHeapSize / (1024 * 1024)),
        totalMB: round2(performance.memory.totalJSHeapSize / (1024 * 1024))
      }
    : null;

  return {
    enabled,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    generatedAt: new Date().toISOString(),
    metrics,
    longTasks: {
      count: longTasks.length,
      totalMs: round2(longTaskTotalMs),
      maxMs: round2(longTaskMaxMs),
      recent: longTasks.slice(-10)
    },
    memory
  };
}

function report() {
  const summary = getSummary();
  if (typeof console !== 'undefined') {
    if (typeof console.group === 'function') {
      console.group(`[PERF] Report (${summary.metrics.length} metrics, enabled=${summary.enabled})`);
    }
    if (summary.metrics.length === 0) {
      console.info('No timings recorded yet. Run window.__DIFF_PERF__.enable(), reload, and interact with the app.');
    } else if (typeof console.table === 'function') {
      console.table(summary.metrics);
    } else {
      console.log(summary.metrics);
    }
    if (summary.longTasks.count > 0) {
      console.info(`Long tasks (>50ms): ${summary.longTasks.count}, total=${summary.longTasks.totalMs} ms, max=${summary.longTasks.maxMs} ms`);
    }
    if (summary.memory) {
      console.info(`JS Heap: ${summary.memory.usedMB} MB used / ${summary.memory.totalMB} MB total`);
    }
    if (typeof console.groupEnd === 'function') {
      console.groupEnd();
    }
  }
  return summary;
}

function copy() {
  const json = JSON.stringify(getSummary(), null, 2);
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    return navigator.clipboard.writeText(json).then(
      () => {
        if (typeof console !== 'undefined') console.info('[PERF] JSON summary copied to clipboard.');
        return json;
      },
      () => {
        if (typeof console !== 'undefined') console.info('[PERF] Clipboard blocked — right-click the returned object or copy this JSON:\n' + json);
        return json;
      }
    );
  }
  if (typeof console !== 'undefined') console.log(json);
  return Promise.resolve(json);
}

function attachScrollTracker(el) {
  if (!el || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    return () => {};
  }
  let active = false;
  let rafId = null;
  let stopTimer = null;
  let lastFrame = 0;
  let frames = 0;
  let dropped = 0;
  let severe = 0;
  let maxFrameMs = 0;
  let sumFrameMs = 0;

  function finishSession() {
    if (!active) return;
    active = false;
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (frames > 2 && enabled) {
      record('scroll.session', sumFrameMs, {
        frames,
        avgFrameMs: sumFrameMs / frames,
        maxFrameMs,
        dropped25ms: dropped,
        severe50ms: severe
      });
    }
    frames = 0;
    dropped = 0;
    severe = 0;
    maxFrameMs = 0;
    sumFrameMs = 0;
  }

  function tick(ts) {
    if (!active) return;
    if (lastFrame > 0) {
      const dt = ts - lastFrame;
      frames += 1;
      sumFrameMs += dt;
      if (dt > maxFrameMs) maxFrameMs = dt;
      if (dt > 25) dropped += 1;
      if (dt > 50) severe += 1;
    }
    lastFrame = ts;
    rafId = window.requestAnimationFrame(tick);
  }

  function onScroll() {
    if (!enabled) return;
    if (!active) {
      active = true;
      lastFrame = 0;
      frames = 0;
      dropped = 0;
      severe = 0;
      maxFrameMs = 0;
      sumFrameMs = 0;
      rafId = window.requestAnimationFrame(tick);
    }
    if (stopTimer) clearTimeout(stopTimer);
    stopTimer = setTimeout(finishSession, 200);
  }

  el.addEventListener('scroll', onScroll, { passive: true });
  return () => {
    el.removeEventListener('scroll', onScroll);
    if (stopTimer) clearTimeout(stopTimer);
    finishSession();
  };
}

export const PerfLogger = {
  STORAGE_KEY,
  now: getNow,
  isEnabled,
  enable,
  disable,
  reset,
  record,
  start,
  addAccum,
  resetAccum,
  flushAccum,
  getSummary,
  report,
  copy,
  history,
  longTasks,
  attachScrollTracker
};

export function installPerfGlobal() {
  if (typeof window === 'undefined') return;
  window.__DIFF_PERF__ = PerfLogger;
  if (enabled) {
    ensureLongTaskObserver();
    if (typeof console !== 'undefined' && typeof console.info === 'function') {
      console.info('[PERF] Active. Use window.__DIFF_PERF__.report() to view timings, .reset() to clear, .copy() to export JSON, .disable() to turn off.');
    }
  }
}
