/* ========================================================================
 * AUTO-REFRESH CONTROLLER
 * ======================================================================== */

const DEFAULT_INTERVAL_SEC = 30;
const MIN_INTERVAL_SEC = 5;
const MAX_INTERVAL_SEC = 3600;
const STORAGE_KEY_ENABLED = 'comparador_autorefresh_enabled';
const STORAGE_KEY_SEC = 'comparador_autorefresh_sec';

function normalizeIntervalSec(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return DEFAULT_INTERVAL_SEC;
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    return DEFAULT_INTERVAL_SEC;
  }
  const rounded = Math.round(num);
  if (rounded < MIN_INTERVAL_SEC) return MIN_INTERVAL_SEC;
  if (rounded > MAX_INTERVAL_SEC) return MAX_INTERVAL_SEC;
  return rounded;
}

function loadConfig(storage) {
  let enabled = true;
  let intervalSec = DEFAULT_INTERVAL_SEC;
  if (storage) {
    try {
      const rawEnabled = storage.getItem(STORAGE_KEY_ENABLED);
      if (rawEnabled === 'false') enabled = false;
      const rawSec = storage.getItem(STORAGE_KEY_SEC);
      if (rawSec !== null && rawSec !== undefined && rawSec !== '') {
        intervalSec = normalizeIntervalSec(rawSec);
      }
    } catch {}
  }
  return { enabled, intervalSec };
}

function saveConfig(storage, cfg) {
  if (!storage || !cfg) return;
  try {
    storage.setItem(STORAGE_KEY_ENABLED, cfg.enabled ? 'true' : 'false');
    storage.setItem(STORAGE_KEY_SEC, String(normalizeIntervalSec(cfg.intervalSec)));
  } catch {}
}

function create(opts) {
  const o = opts || {};
  const storage = o.storage || null;
  const onTick = typeof o.onTick === 'function' ? o.onTick : () => {};
  const canRunFn = typeof o.canRun === 'function' ? o.canRun : () => true;
  const onStateChange = typeof o.onStateChange === 'function' ? o.onStateChange : () => {};
  const setInt = o.setIntervalFn || (typeof setInterval === 'function' ? setInterval : null);
  const clearInt = o.clearIntervalFn || (typeof clearInterval === 'function' ? clearInterval : null);

  const cfg = loadConfig(storage);
  let enabled = cfg.enabled;
  let intervalSec = cfg.intervalSec;
  let timerId = null;
  let inFlight = false;
  let paused = false;

  function getState() {
    const available = Boolean(setInt && clearInt && canRunFn());
    return {
      enabled,
      intervalSec,
      running: timerId !== null,
      inFlight,
      paused,
      available
    };
  }

  function notify() {
    onStateChange(getState());
  }

  function clearTimer() {
    if (timerId !== null) {
      if (clearInt) clearInt(timerId);
      timerId = null;
    }
  }

  function triggerNow() {
    if (inFlight || !canRunFn()) {
      return Promise.resolve(null);
    }
    inFlight = true;
    let p;
    try {
      p = Promise.resolve(onTick());
    } catch (err) {
      inFlight = false;
      return Promise.reject(err);
    }
    return p.then(
      (res) => { inFlight = false; return res; },
      (err) => { inFlight = false; return Promise.reject(err); }
    );
  }

  function sync(forceRestart) {
    const shouldRun = Boolean(enabled && !paused && canRunFn() && setInt);
    if (!shouldRun) {
      clearTimer();
    } else if (forceRestart || timerId === null) {
      clearTimer();
      timerId = setInt(() => {
        triggerNow().catch(() => {});
      }, intervalSec * 1000);
    }
    notify();
    return getState();
  }

  function setEnabled(flag) {
    enabled = Boolean(flag);
    saveConfig(storage, { enabled, intervalSec });
    return sync(false);
  }

  function setIntervalSec(raw) {
    const nextSec = normalizeIntervalSec(raw);
    const changed = nextSec !== intervalSec;
    intervalSec = nextSec;
    saveConfig(storage, { enabled, intervalSec });
    sync(changed);
    return intervalSec;
  }

  function setPaused(flag) {
    const nextPaused = Boolean(flag);
    const wasPaused = paused;
    paused = nextPaused;
    if (wasPaused && !paused && enabled && canRunFn()) {
      triggerNow().catch(() => {});
    }
    return sync(false);
  }

  function stop() {
    clearTimer();
    notify();
    return getState();
  }

  return {
    getState,
    setEnabled,
    setIntervalSec,
    setPaused,
    triggerNow,
    sync,
    stop
  };
}

export const AutoRefreshController = {
  DEFAULT_INTERVAL_SEC,
  MIN_INTERVAL_SEC,
  MAX_INTERVAL_SEC,
  STORAGE_KEY_ENABLED,
  STORAGE_KEY_SEC,
  normalizeIntervalSec,
  loadConfig,
  saveConfig,
  create
};
