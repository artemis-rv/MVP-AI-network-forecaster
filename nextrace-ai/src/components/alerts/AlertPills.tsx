import type { AlertSeverity, AlertStatus } from '@/types/alert';

/** Local solid, high-contrast pills for the triage page (the shared Badge is left untouched). */

const SEVERITY_CLASS: Record<AlertSeverity, string> = {
  CRITICAL: 'at-pill--critical', HIGH: 'at-pill--high', MEDIUM: 'at-pill--medium', LOW: 'at-pill--low',
};

const STATUS: Record<AlertStatus, { cls: string; label: string }> = {
  OPEN: { cls: 'at-pill--open', label: 'Open' },
  ACKNOWLEDGED: { cls: 'at-pill--ack', label: 'Acknowledged' },
  IN_PROGRESS: { cls: 'at-pill--progress', label: 'In progress' },
  RESOLVED: { cls: 'at-pill--resolved', label: 'Resolved' },
};

export function SeverityPill({ severity }: { severity: AlertSeverity }) {
  return <span className={`at-pill ${SEVERITY_CLASS[severity] ?? 'at-pill--low'}`}>{severity}</span>;
}

export function StatusPill({ status }: { status: AlertStatus }) {
  const s = STATUS[status] ?? { cls: 'at-pill--neutral', label: status };
  return <span className={`at-pill ${s.cls}`}>{s.label}</span>;
}
