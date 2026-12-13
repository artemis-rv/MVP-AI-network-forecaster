import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useAlertStore } from '@/store/alertStore';
import { AlertDetails } from './AlertDetails';

export function AlertDetailsDrawer() {
  const { selectedAlertId, alerts, selectAlert, acknowledgeAlert, resolveAlert, reopenAlert, updateAlert } = useAlertStore();

  const alert = alerts.find(a => a.id === selectedAlertId);
  const isOpen = Boolean(alert && selectedAlertId);
  const drawerRef = useRef<HTMLElement>(null);

  // aria-modal dialog: move focus into the drawer when it opens and hand it back when it closes,
  // so keyboard users who open an alert with Enter land in the drawer (and return to their row).
  useEffect(() => {
    if (!isOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    drawerRef.current?.focus();
    return () => { if (previous && previous.isConnected) previous.focus(); };
  }, [isOpen]);

  // Close on Escape key
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') selectAlert(null);
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectAlert]);

  if (!alert || !selectedAlertId) return null;

  return (
    <>
      {/* Backdrop */}
      <div className="at-backdrop" onClick={() => selectAlert(null)} />

      {/* Drawer (440px) */}
      <aside ref={drawerRef} tabIndex={-1} className="at-drawer" role="dialog" aria-modal="false" aria-label={`Alert details: ${alert.title}`}>
        <div className="at-drawer__bar">
          <span className="at-drawer__bar-label">Alert details</span>
          <button
            type="button"
            className="at-btn at-btn--ghost at-btn--sm"
            onClick={() => selectAlert(null)}
            aria-label="Close alert details"
            title="Close (Esc)"
          >
            <X size={16} />
          </button>
        </div>

        <div className="at-drawer__content">
          <AlertDetails
            alert={alert}
            onAcknowledge={acknowledgeAlert}
            onResolve={resolveAlert}
            onReopen={reopenAlert}
            onUpdateStatus={(id, status) => updateAlert(id, { status })}
          />
        </div>
      </aside>
    </>
  );
}
