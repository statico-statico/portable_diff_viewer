  /* ========================================================================
   * 5c. AUTO-REFRESH CONTROLLER
   * ======================================================================== */
  var AutoRefreshController = (function () {
    var DEFAULT_INTERVAL_SEC = 30;
    var MIN_INTERVAL_SEC = 5;
    var MAX_INTERVAL_SEC = 3600;
    var STORAGE_KEY_ENABLED = 'comparador_autorefresh_enabled';
    var STORAGE_KEY_SEC = 'comparador_autorefresh_sec';

    function normalizeIntervalSec(raw) {
      if (raw === null || raw === undefined || String(raw).trim() === '') {
        return DEFAULT_INTERVAL_SEC;
      }
      var num = Number(raw);
      if (!Number.isFinite(num) || num <= 0) {
        return DEFAULT_INTERVAL_SEC;
      }
      var rounded = Math.round(num);
      if (rounded < MIN_INTERVAL_SEC) return MIN_INTERVAL_SEC;
      if (rounded > MAX_INTERVAL_SEC) return MAX_INTERVAL_SEC;
      return rounded;
    }

    function loadConfig(storage) {
      var enabled = true;
      var intervalSec = DEFAULT_INTERVAL_SEC;
      if (storage) {
        try {
          var rawEnabled = storage.getItem(STORAGE_KEY_ENABLED);
          if (rawEnabled === 'false') enabled = false;
          var rawSec = storage.getItem(STORAGE_KEY_SEC);
          if (rawSec !== null && rawSec !== undefined && rawSec !== '') {
            intervalSec = normalizeIntervalSec(rawSec);
          }
        } catch (e) {}
      }
      return { enabled: enabled, intervalSec: intervalSec };
    }

    function saveConfig(storage, cfg) {
      if (!storage || !cfg) return;
      try {
        storage.setItem(STORAGE_KEY_ENABLED, cfg.enabled ? 'true' : 'false');
        storage.setItem(STORAGE_KEY_SEC, String(normalizeIntervalSec(cfg.intervalSec)));
      } catch (e) {}
    }

    function create(opts) {
      var o = opts || {};
      var storage = o.storage || null;
      var onTick = typeof o.onTick === 'function' ? o.onTick : function () {};
      var canRunFn = typeof o.canRun === 'function' ? o.canRun : function () { return true; };
      var onStateChange = typeof o.onStateChange === 'function' ? o.onStateChange : function () {};
      var setInt = o.setIntervalFn || (typeof setInterval === 'function' ? setInterval : null);
      var clearInt = o.clearIntervalFn || (typeof clearInterval === 'function' ? clearInterval : null);

      var cfg = loadConfig(storage);
      var enabled = cfg.enabled;
      var intervalSec = cfg.intervalSec;
      var timerId = null;
      var inFlight = false;
      var paused = false;

      function getState() {
        var available = Boolean(setInt && clearInt && canRunFn());
        return {
          enabled: enabled,
          intervalSec: intervalSec,
          running: timerId !== null,
          inFlight: inFlight,
          paused: paused,
          available: available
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
        var p;
        try {
          p = Promise.resolve(onTick());
        } catch (err) {
          inFlight = false;
          return Promise.reject(err);
        }
        return p.then(
          function (res) { inFlight = false; return res; },
          function (err) { inFlight = false; return Promise.reject(err); }
        );
      }

      function sync(forceRestart) {
        var shouldRun = Boolean(enabled && !paused && canRunFn() && setInt);
        if (!shouldRun) {
          clearTimer();
        } else if (forceRestart || timerId === null) {
          clearTimer();
          timerId = setInt(function () {
            triggerNow().catch(function () {});
          }, intervalSec * 1000);
        }
        notify();
        return getState();
      }

      function setEnabled(flag) {
        enabled = Boolean(flag);
        saveConfig(storage, { enabled: enabled, intervalSec: intervalSec });
        return sync(false);
      }

      function setIntervalSec(raw) {
        var nextSec = normalizeIntervalSec(raw);
        var changed = nextSec !== intervalSec;
        intervalSec = nextSec;
        saveConfig(storage, { enabled: enabled, intervalSec: intervalSec });
        sync(changed);
        return intervalSec;
      }

      function setPaused(flag) {
        var nextPaused = Boolean(flag);
        var wasPaused = paused;
        paused = nextPaused;
        if (wasPaused && !paused && enabled && canRunFn()) {
          triggerNow().catch(function () {});
        }
        return sync(false);
      }

      function stop() {
        clearTimer();
        notify();
        return getState();
      }

      return {
        getState: getState,
        setEnabled: setEnabled,
        setIntervalSec: setIntervalSec,
        setPaused: setPaused,
        triggerNow: triggerNow,
        sync: sync,
        stop: stop
      };
    }

    return {
      DEFAULT_INTERVAL_SEC: DEFAULT_INTERVAL_SEC,
      MIN_INTERVAL_SEC: MIN_INTERVAL_SEC,
      MAX_INTERVAL_SEC: MAX_INTERVAL_SEC,
      STORAGE_KEY_ENABLED: STORAGE_KEY_ENABLED,
      STORAGE_KEY_SEC: STORAGE_KEY_SEC,
      normalizeIntervalSec: normalizeIntervalSec,
      loadConfig: loadConfig,
      saveConfig: saveConfig,
      create: create
    };
  })();

