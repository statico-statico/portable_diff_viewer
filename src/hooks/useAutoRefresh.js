import { useCallback, useEffect, useRef, useState } from 'react';
import { AutoRefreshController } from '../core/autoRefreshController.js';

export function useAutoRefresh({
  safeStorage,
  canRun,
  onTick,
  screen,
  rootDirHandle,
  isSnapshotMode,
  selectedTargetId,
  showAutoRefreshNotification
}) {
  const autoRefreshCtrlRef = useRef(null);
  const canRunRef = useRef(canRun);
  canRunRef.current = canRun;
  const onTickRef = useRef(onTick);
  onTickRef.current = onTick;

  const [autoRefreshState, setAutoRefreshState] = useState({
    enabled: true,
    intervalSec: AutoRefreshController.DEFAULT_INTERVAL_SEC,
    running: false,
    inFlight: false,
    paused: false,
    available: false
  });
  const [autoRefreshSecInput, setAutoRefreshSecInput] = useState(
    String(AutoRefreshController.DEFAULT_INTERVAL_SEC)
  );

  useEffect(() => {
    const ctrl = AutoRefreshController.create({
      storage: safeStorage,
      canRun: () => (typeof canRunRef.current === 'function' ? canRunRef.current() : false),
      onTick: () => (typeof onTickRef.current === 'function' ? onTickRef.current() : Promise.resolve()),
      onStateChange: (st) => {
        setAutoRefreshState(st);
        setAutoRefreshSecInput(String(st.intervalSec));
      }
    });
    autoRefreshCtrlRef.current = ctrl;
    ctrl.sync(false);
    return () => ctrl.stop();
  }, [safeStorage]);

  useEffect(() => {
    if (autoRefreshCtrlRef.current) {
      autoRefreshCtrlRef.current.sync(false);
    }
  }, [screen, rootDirHandle, isSnapshotMode, selectedTargetId]);

  useEffect(() => {
    function handleVisibility() {
      if (autoRefreshCtrlRef.current) {
        autoRefreshCtrlRef.current.setPaused(Boolean(document.hidden));
      }
    }
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  const handleAutoRefreshToggle = useCallback((checked) => {
    if (!autoRefreshCtrlRef.current) return;
    const st = autoRefreshCtrlRef.current.setEnabled(checked);
    showAutoRefreshNotification({
      variant: 'info',
      title: st.enabled ? '🔄 Auto-refresco activado' : '⏸️ Auto-refresco desactivado',
      message: st.enabled
        ? `Buscando nuevos comentarios en feedback/ cada ${st.intervalSec} s.`
        : 'Pulsa "🔄 Refrescar" cuando quieras buscar novedades.',
      durationMs: 4000
    });
  }, [showAutoRefreshNotification]);

  const handleAutoRefreshSecCommit = useCallback((val) => {
    if (!autoRefreshCtrlRef.current) return;
    const norm = autoRefreshCtrlRef.current.setIntervalSec(val);
    setAutoRefreshSecInput(String(norm));
    if (autoRefreshCtrlRef.current.getState().enabled) {
      showAutoRefreshNotification({
        variant: 'info',
        title: '🔄 Intervalo actualizado',
        message: `Se comprobará feedback/ cada ${norm} s.`,
        durationMs: 4000
      });
    }
  }, [showAutoRefreshNotification]);

  return {
    autoRefreshCtrlRef,
    autoRefreshState,
    autoRefreshSecInput,
    setAutoRefreshSecInput,
    handleAutoRefreshToggle,
    handleAutoRefreshSecCommit
  };
}
