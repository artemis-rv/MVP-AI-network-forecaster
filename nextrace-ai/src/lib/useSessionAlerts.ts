import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiService } from '@/services/api';
import { useLiveStore } from '@/store/liveStore';
import { useAlertStore } from '@/store/alertStore';
import type { Alert, AlertStats } from '@/types/alert';

// Alerts raised by the CURRENT live run only. The backend alert store keeps every alert from every
// earlier run (and from other browser sessions) in memory, so its /stats endpoint is not "what is
// happening now". Each live alert's dedupe_key starts with the id of the run that raised it, so the
// dashboard counts exactly this run's alerts on the client.
// No run started yet → no alerts (never fall back to earlier runs).

const EMPTY: AlertStats = { total: 0, open: 0, acknowledged: 0, in_progress: 0, resolved: 0, critical: 0, high: 0, medium: 0, low: 0 };

export function statsOf(alerts: Alert[]): AlertStats {
  const s = { ...EMPTY, total: alerts.length };
  for (const a of alerts) {
    if (a.status === 'OPEN') s.open++;
    else if (a.status === 'ACKNOWLEDGED') s.acknowledged++;
    else if (a.status === 'IN_PROGRESS') s.in_progress++;
    else if (a.status === 'RESOLVED') s.resolved++;
    if (a.severity === 'CRITICAL') s.critical++;
    else if (a.severity === 'HIGH') s.high++;
    else if (a.severity === 'MEDIUM') s.medium++;
    else if (a.severity === 'LOW') s.low++;
  }
  return s;
}

// The sidebar, bell and dashboard all use this hook at once, so callers share one request. A request
// is only reused while the alert store is unchanged, so an acknowledge never gets a stale answer.
let inflight: { version: Alert[]; request: Promise<{ alerts: Alert[] }> } | null = null;

function fetchAllAlerts() {
  const version = useAlertStore.getState().alerts;
  if (inflight?.version === version) return inflight.request;
  const request = apiService.getAlerts({ limit: '1000' });
  const entry = { version, request };
  inflight = entry;
  const clear = () => { if (inflight === entry) inflight = null; };
  request.then(clear, clear);
  return request;
}

export function useSessionAlerts(pollMs = 3000) {
  const runId = useLiveStore(s => s.runId);
  const running = useLiveStore(s => s.session?.running ?? false);
  // Re-fetch when alerts change anywhere in the app (acknowledge / resolve on the Alerts page, new alerts)
  const storeVersion = useAlertStore(s => s.alerts);
  const [all, setAll] = useState<Alert[]>([]);

  const refresh = useCallback(async () => {
    try {
      const { alerts } = await fetchAllAlerts();
      setAll(alerts);
    } catch {
      /* keep the last good list; the backend may be restarting */
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const tick = () => { if (!cancelled) void refresh(); };
    const first = setTimeout(tick, 0);
    const t = running ? setInterval(tick, pollMs) : undefined;
    return () => { cancelled = true; clearTimeout(first); if (t) clearInterval(t); };
  }, [refresh, running, pollMs, storeVersion, runId]);

  const alerts = useMemo(() => {
    if (!runId) return [];
    const prefix = `${runId}|`;
    return all.filter(a => a.dedupe_key?.startsWith(prefix));
  }, [all, runId]);

  const stats = useMemo(() => statsOf(alerts), [alerts]);
  return { alerts, stats, hasRun: !!runId, refresh };
}
