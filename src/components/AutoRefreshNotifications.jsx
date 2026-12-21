import React from 'react';

export default function AutoRefreshNotifications({ items, onDismiss, onOpenComments }) {
  if (!items || items.length === 0) return null;
  return (
    <div className="auto-refresh-notifications" aria-live="polite">
      {items.map((n) => (
        <div
          key={n.id}
          className={`ar-notif-card${n.variant === 'update' ? ' is-update' : n.variant === 'warning' ? ' is-warning' : ''}`}
        >
          <div className="ar-notif-head">
            <span className="ar-notif-title">{n.title}</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="ar-notif-time">{n.time}</span>
              <button
                type="button"
                className="ar-notif-close"
                title="Cerrar"
                onClick={() => onDismiss(n.id)}
              >
                ✕
              </button>
            </span>
          </div>
          <div className="ar-notif-body">{n.message}</div>
          {(n.showCommentsAction || n.actionLabel) && (
            <div className="ar-notif-actions">
              {n.actionLabel && typeof n.onAction === 'function' && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    n.onAction();
                    onDismiss(n.id);
                  }}
                >
                  {n.actionLabel}
                </button>
              )}
              {n.showCommentsAction && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    onOpenComments();
                    onDismiss(n.id);
                  }}
                >
                  💬 Ver comentarios
                </button>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
