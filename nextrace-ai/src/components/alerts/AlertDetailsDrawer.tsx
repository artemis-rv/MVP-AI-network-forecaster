import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  Root as Dialog, DialogContent, DialogPortal, DialogTitle,
} from '@animate-ui/react/primitives/radix-ui/dialog';
import { useAlertStore } from '@/store/alertStore';
import { AlertDetails } from './AlertDetails';
import '@/components/ui/motion/motion.css';

/** Right-hand sheet with the selected alert. Radix handles Escape; non-modal, so no focus trap. */
export function AlertDetailsDrawer() {
  const { selectedAlertId, alerts, selectAlert, acknowledgeAlert, resolveAlert, reopenAlert, updateAlert } = useAlertStore();

  const alert = alerts.find(a => a.id === selectedAlertId);
  const isOpen = Boolean(alert && selectedAlertId);

  // Keep the last alert rendered while the sheet slides out.
  const [shown, setShown] = useState(alert);
  if (alert && alert !== shown) setShown(alert);

  // There is no trigger element, so remember the row that opened the sheet and give focus back to it.
  const returnFocus = useRef<HTMLElement | null>(null);

  return (
    <Dialog modal={false} open={isOpen} onOpenChange={open => { if (!open) selectAlert(null); }}>
      <DialogPortal>
        {/* A non-modal Radix dialog draws no overlay of its own. */}
        <div className="alerts-triage at-backdrop" onClick={() => selectAlert(null)} />
        <DialogContent
          data-side="right"
          className="alerts-triage at-drawer"
          aria-describedby={undefined}
          // The toasts and the Investigation Assistant stay usable above the sheet: only the backdrop closes it.
          onInteractOutside={e => e.preventDefault()}
          onOpenAutoFocus={() => { returnFocus.current = document.activeElement as HTMLElement | null; }}
          onCloseAutoFocus={e => {
            if (returnFocus.current?.isConnected) { e.preventDefault(); returnFocus.current.focus(); }
          }}
        >
          <DialogTitle className="nx-sr-only">Alert details: {shown?.title}</DialogTitle>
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
            {shown && (
              <AlertDetails
                alert={shown}
                onAcknowledge={acknowledgeAlert}
                onResolve={resolveAlert}
                onReopen={reopenAlert}
                onUpdateStatus={(id, status) => updateAlert(id, { status })}
              />
            )}
          </div>
        </DialogContent>
      </DialogPortal>
    </Dialog>
  );
}
