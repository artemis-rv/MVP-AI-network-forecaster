import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Square, WifiOff, ShieldAlert, ShieldCheck,
} from 'lucide-react';
import { AnimateIcon } from '@animate-ui/react/icons';
import { Play } from '@/components/animate-ui/icons/hugeicons/play';
import { Refresh } from '@/components/animate-ui/icons/hugeicons/refresh';
import { HoverInfo, HoverFacts } from '@/components/ui/motion/HoverInfo';
// LIVE NETWORK ACTIVITY CHART — disabled for now; uncomment to restore.
// import { Activity } from 'lucide-react';
// import {
//   ResponsiveContainer, AreaChart, Area,
//   XAxis, YAxis, CartesianGrid, Tooltip,
// } from 'recharts';
import { useLiveStore } from '@/store/liveStore';
import { useAppStore } from '@/store/appStore';
import { apiService } from '@/services/api';
import { wsService } from '@/services/websocket';
import type { DemoMode, WindowSecs } from '@/types/live';
import { significantActivities, type GroupedActivity } from '@/lib/activityGrouping';
import { LiveActivityTable } from '@/components/activity/LiveActivityTable';
import { useFocusParam } from '@/hooks/useFocusParam';
import { hasOrphanedRun, isPausedRun, planStart, runStartMs, startSettings } from '@/lib/liveRun';
import '@/components/activity/liveMonitoring.css';


const WINDOW_OPTIONS: WindowSecs[] = [5, 10, 15, 30, 60];

const MODE_LABEL: Record<DemoMode, string> = {
  benign: 'Benign Traffic',
  suspicious: 'Suspicious Demo',
};

/* LIVE NETWORK ACTIVITY CHART — disabled for now; uncomment to restore.
function generateZeroChartData(rangeMinutes: number) {
  const data = [];
  const now = Date.now();
  const timeStep = rangeMinutes === 1 ? 2000 : rangeMinutes === 5 ? 10000 : 30000;
  const points = 30;
  
  const currentQuantizedTime = Math.floor(now / timeStep) * timeStep;

  for (let i = points - 1; i >= 0; i--) {
    const t = currentQuantizedTime - (i * timeStep);
    data.push({
      timestamp: t,
      time: new Date(t).toLocaleTimeString('en-US', { hour12: false }),
      packets: 0,
      flows: 0,
      suspicious: 0
    });
  }
  return data;
}
*/

/** Activity row → Attack Prediction with its attacker selected and its packets highlighted. */
function investigateHref(a: GroupedActivity): string {
  const ip = a.sources[0] ?? a.targets[0] ?? '';
  return `/attack-prediction?ip=${encodeURIComponent(ip)}&source=entity&activity=${encodeURIComponent(a.id)}`;
}

// ─────────────────────────────────────────────────────────────────────────────
export function LiveMonitoringPage() {
  const navigate = useNavigate();
  const { addToast } = useAppStore();
  const {
    wsConnected, session, backendAvailable, setBackendAvailable,
    // currentTemporal, temporalHistory,  (used only by the disabled chart)
    windowSeconds, mode, setWindowSeconds, setMode,
    activities, trafficSummary, runId,
  } = useLiveStore();
  const grouped = useMemo(() => significantActivities(activities), [activities]);
  const modes: DemoMode[] = ['benign', 'suspicious'];
  const alertCount = grouped.reduce((n, a) => n + a.alertIds.length, 0);
  const criticalCount = grouped.filter(a => a.severity === 'CRITICAL').length;
  const urgentCount = criticalCount + grouped.filter(a => a.severity === 'HIGH').length;
  const mediumCount = grouped.filter(a => a.severity === 'MEDIUM').length;
  const alertingCount = grouped.filter(a => a.alertIds.length > 0).length;
  // The newest of the most severe rows, which may sit below the fold behind newer, lesser ones.
  const topSeverity = criticalCount > 0 ? 'CRITICAL' : 'HIGH';
  const mostUrgent = grouped
    .filter(a => a.severity === topSeverity)
    .sort((a, b) => b.firstSeen - a.firstSeen || a.id.localeCompare(b.id))[0];

  // Deep link (?focus=ACT-0003) and timeline "Show in activity list" → exact row, highlighted
  const [highlight, setHighlight] = useState<{ id: string; key: string | number } | null>(null);
  const focus = useFocusParam();
  const [handledFocus, setHandledFocus] = useState<string | null>(null);
  if (focus && focus.key !== handledFocus && activities.some(a => a.id === focus.id)) {
    setHandledFocus(focus.key);
    setHighlight(focus);
  }

  const isRunning = session?.running ?? false;
  // Stop pauses the run: the server keeps it, Start resumes it, only Reset clears it.
  const isPaused = isPausedRun(session);
  const orphaned = hasOrphanedRun(session, runId);
  const settingsLocked = isRunning || isPaused;
  const shownMode = isPaused && session ? session.mode : mode;
  const shownWindow = isPaused && session ? session.window_seconds : windowSeconds;
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);

  /* LIVE NETWORK ACTIVITY CHART — disabled for now; uncomment to restore.
  const [chartTimeRange, setChartTimeRange] = useState<1 | 5 | 15>(1);

  const realChartData = useMemo(() => {
    if (temporalHistory.length === 0) return [];
    const list = temporalHistory.map((t, idx) => {
      let dateObj = new Date();
      if (t.window_end) {
        const raw = String(t.window_end).replace(/\+00:00Z$/, 'Z').replace(/\+00:00$/, 'Z');
        const d = new Date(raw);
        if (!isNaN(d.getTime())) {
          dateObj = d;
        } else if (typeof t.window_end === 'number') {
          dateObj = new Date(t.window_end < 1e11 ? t.window_end * 1000 : t.window_end);
        } else {
          const num = Number(raw);
          if (!isNaN(num)) {
            dateObj = new Date(num < 1e11 ? num * 1000 : num);
          }
        }
      } else {
        dateObj = new Date(Date.now() - (temporalHistory.length - 1 - idx) * 10000);
      }
      return {
        timestamp: dateObj.getTime(),
        time: dateObj.toLocaleTimeString('en-US', { hour12: false }),
        packets: t.packet_count,
        flows: t.flow_count || Math.floor(t.packet_count / 10) || 0,
        suspicious: t.suspicious_count,
      };
    });

    if (list.length === 1) {
      const first = list[0];
      const prevTime = new Date(first.timestamp - 10000);
      return [
        {
          timestamp: prevTime.getTime(),
          time: prevTime.toLocaleTimeString('en-US', { hour12: false }),
          packets: Math.max(0, Math.floor(first.packets * 0.5)),
          flows: Math.max(0, Math.floor(first.flows * 0.5)),
          suspicious: 0,
        },
        first,
      ];
    }

    return list;
  }, [temporalHistory]);

  // The filling window is appended as the newest point, so the chart moves every second.
  const liveChartData = useMemo(() => {
    if (!currentTemporal?.partial || currentTemporal.packet_count === 0) return realChartData;
    const now = new Date();
    const scale = 1 / Math.max(0.05, currentTemporal.window_progress ?? 1);
    return [...realChartData, {
      timestamp: now.getTime(),
      time: `${now.toLocaleTimeString('en-US', { hour12: false })} (filling)`,
      // Projected to a full window so the point is comparable with closed windows
      packets: Math.round(currentTemporal.packet_count * scale),
      flows: Math.round(currentTemporal.flow_count * scale),
      suspicious: Math.round(currentTemporal.suspicious_count * scale),
    }];
  }, [realChartData, currentTemporal]);

  const chartData = useMemo(() => {
    if (liveChartData.length === 0) {
      return generateZeroChartData(chartTimeRange);
    }
    const cutoff = Date.now() - chartTimeRange * 60 * 1000;
    const filtered = liveChartData.filter(d => d.timestamp >= cutoff);
    return filtered.length > 0 ? filtered : generateZeroChartData(chartTimeRange);
  }, [liveChartData, chartTimeRange]);
  */

  // Check backend health and sync running session status on mount / route switch
  useEffect(() => {
    apiService.checkHealth()
      .then(async () => {
        setBackendAvailable(true);
        try {
          const status = await apiService.getLiveStatus();
          useLiveStore.getState().setSession(status);
          // A stopped run keeps its socket too: it carries status, and the server keeps a session with an open
          // socket, so the stopped run survives until Reset.
          if ((status.running || isPausedRun(status)) && !wsConnected) {
            wsService.connect();
          }
        } catch (e) {
          console.error('Failed to sync live status:', e);
        }
      })
      .catch(() => setBackendAvailable(false));
  }, [setBackendAvailable, wsConnected]);


  // ── Start / Stop / Reset handlers ─────────────────────────────
  async function handleStart() {
    setStarting(true);
    const store = useLiveStore.getState();
    const current = store.session;
    // Decided before the request, so packets that arrive right after it are never wiped.
    const plan = planStart(current, store.runStartedAt);
    if (plan === 'fresh') store.beginRun();
    else if (plan === 'resume-adopt') store.clearEvents();   // browser data is not from the server's run
    try {
      const res = await apiService.startLive(startSettings(current, mode, windowSeconds));
      const live = useLiveStore.getState();
      live.setSession(res.status);
      const serverStart = runStartMs(res.status);
      if (res.result === 'started' && plan !== 'fresh') {
        // The server lost the stopped run (restarted or idle-expired) between the last status and this Start.
        live.beginRun(serverStart ?? undefined);
        addToast('The stopped run was no longer on the server, so a new run started.', 'info');
      } else {
        if (serverStart !== null && serverStart !== live.runStartedAt) live.adoptRun(serverStart);
        addToast(res.result === 'resumed' ? 'Live demo resumed from where it stopped.' : 'Live demo started — streaming events.', 'success');
      }
      wsService.connect();
    } catch (err) {
      // A failed fresh Start leaves no run behind (no run id the server never had).
      if (plan === 'fresh') useLiveStore.getState().endRun();
      if (err instanceof Error && err.message.includes('→ 409')) {
        // A stopped run with other settings exists on the server: show it, so Start resumes it.
        const status = await apiService.getLiveStatus().catch(() => null);
        if (status) useLiveStore.getState().setSession(status);
        addToast('A stopped run with other settings exists. Start resumes it; Reset clears it to change settings.', 'error');
      } else {
        addToast('Unable to connect to live demo backend. Is it running on port 8000?', 'error');
      }
    } finally {
      setStarting(false);
    }
  }

  async function handleStop() {
    setStopping(true);
    try {
      // Pause only: packets, activities, alerts, forecast and counters stay, here and on the server.
      // The socket stays open so the stopped run's status keeps arriving.
      const res = await apiService.stopLive();
      if (res.status) useLiveStore.getState().setSession(res.status);
      addToast('Live demo stopped. Start resumes from this point; Reset starts over.', 'info');
    } catch {
      addToast('Stop request failed. Backend may be unreachable.', 'error');
    } finally {
      setStopping(false);
    }
  }

  async function handleReset() {
    try {
      wsService.disconnect();
      const res = await apiService.resetLive().catch(() => null);
      // The only place a run is cleared: data, alerts context, forecast and the run id.
      useLiveStore.getState().endRun();
      const status = res?.status ?? await apiService.getLiveStatus().catch(() => null);
      if (status) useLiveStore.getState().setSession(status);
      addToast('Session reset. The next Start begins a new run.', 'info');
    } catch {
      useLiveStore.getState().endRun();
      addToast('Reset completed.', 'info');
    }
  }

  async function handleRetry() {
    try {
      await apiService.checkHealth();
      setBackendAvailable(true);
      addToast('Backend connection restored.', 'success');
    } catch {
      addToast('Backend still unreachable. Make sure uvicorn is running.', 'error');
    }
  }

  const connection = !isRunning ? 'stopped' : wsConnected ? 'live' : 'reconnecting';
  const statusLabel = isPaused ? 'Paused' : { live: 'Live', reconnecting: 'Reconnecting', stopped: 'Stopped' }[connection];

  // Packet totals on screen. The backend keeps its counters while stopped and, while running, reports them only
  // every so often; the store counts each batch received. Use the store when it is ahead or the server lost the run.
  const fromStore = isRunning
    ? trafficSummary.total >= (session?.packet_count ?? 0)
    : trafficSummary.total > 0;
  const counts = fromStore
    ? trafficSummary
    : session && { total: session.packet_count, suspicious: session.suspicious_count, benign: session.benign_count };

  // Suspicious packets can arrive without any one group reaching the threshold for a row.
  const belowThreshold = grouped.length === 0 && trafficSummary.suspicious > 0;
  const suspiciousSeen = `${trafficSummary.suspicious.toLocaleString()} suspicious packet${trafficSummary.suspicious === 1 ? '' : 's'}`;

  // What the table says when it has no rows: no session yet, watching, or stopped.
  const empty = isRunning
    ? belowThreshold
      ? {
          title: 'No activity has met the reporting threshold',
          body: `${suspiciousSeen} seen so far, too few in any one group to list.`,
        }
      : {
          title: 'Nothing suspicious yet',
          body: `Monitoring in ${session?.window_seconds ?? windowSeconds}-second windows. ${(counts?.total ?? 0).toLocaleString()} packets observed so far.`,
        }
    : trafficSummary.total > 0
      ? {
          title: isPaused ? 'Session paused' : 'Session stopped',
          body: (belowThreshold
            ? `${suspiciousSeen} seen, too few in any one group to list as an activity.`
            : `No suspicious activity was grouped from ${trafficSummary.total.toLocaleString()} packets.`)
            + (isPaused ? ' Resume continues from where it stopped; Reset starts over.' : ''),
        }
      : {
          title: 'No session data',
          body: backendAvailable
            ? 'Choose a traffic mode and temporal window, then start the live demo. Suspicious traffic is grouped into activities here.'
            : 'The live demo can be started once the backend is reachable.',
        };

  return (
    <div className="page-fit soc-live">
      {/* ── Page header and run controls ── */}
      <header className="lm-header">
        <div className="lm-heading">
          <h1 className="lm-title">Live Monitoring</h1>
          <span className={`lm-status lm-status--${connection}`} role="status">
            <span className="lm-status__dot" aria-hidden="true" />
            {statusLabel}
          </span>
          <p className="lm-subtitle">
            {isPaused
              ? 'Paused. Resume continues this run from where it stopped; Reset starts a new one.'
              : orphaned
                ? 'The server no longer holds this stopped run (for example, it was restarted). Start begins a new run.'
                : 'Demo traffic, grouped into detected activities'}
          </p>
        </div>

        {/* Start / Stop */}
        <div data-tour="live-controls" className="lm-actions">
          {!isRunning ? (
            <AnimateIcon animateOnHover asChild>
              <button
                type="button"
                className="lm-btn lm-btn--primary"
                onClick={handleStart}
                disabled={starting || !backendAvailable}
                title={isPaused ? 'Continue this run from where it stopped' : undefined}
              >
                {starting
                  ? (isPaused ? 'Resuming…' : 'Starting…')
                  : <><Play size={14} aria-hidden="true" /> {isPaused ? 'Resume' : 'Start Live Demo'}</>}
              </button>
            </AnimateIcon>
          ) : (
            <button type="button" className="lm-btn" onClick={handleStop} disabled={stopping} title="Pause the run; Start resumes it from this point">
              {stopping ? 'Stopping…' : <><Square size={14} /> Stop</>}
            </button>
          )}
          <AnimateIcon animateOnHover asChild>
            <button type="button" className="lm-btn" onClick={handleReset} title="Clear this run; the next Start begins a new one">
              <Refresh size={14} aria-hidden="true" /> Reset
            </button>
          </AnimateIcon>
        </div>
        {/* Simulated demo traffic — not real network telemetry. */}
      </header>

      {/* ── Capture settings ── */}
      <div
        className="lm-settings"
        title={isRunning ? 'Stop and reset the session to change these settings'
          : isPaused ? 'A stopped run keeps its settings. Reset to change them' : undefined}
      >
        <div className="lm-setting">
          <span className="lm-setting__label" id="lm-mode-label">Traffic mode</span>
          <div className="lm-segment" role="group" aria-labelledby="lm-mode-label">
            {modes.map(m => (
              <button key={m} type="button" aria-pressed={shownMode === m} disabled={settingsLocked} onClick={() => setMode(m)}>
                {m === 'suspicious' ? <ShieldAlert size={14} /> : <ShieldCheck size={14} />}
                {MODE_LABEL[m]}
              </button>
            ))}
          </div>
        </div>
        <div className="lm-setting">
          <span className="lm-setting__label" id="lm-window-label">Temporal window</span>
          <div className="lm-segment" role="group" aria-labelledby="lm-window-label">
            {WINDOW_OPTIONS.map(w => (
              <button key={w} type="button" aria-pressed={shownWindow === w} disabled={settingsLocked} onClick={() => setWindowSeconds(w)}>
                {w}s
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Backend unavailable warning ── */}
      {!backendAvailable && (
        <div className="lm-offline">
          <div className="lm-offline__body">
            <WifiOff size={18} className="lm-offline__icon" />
            <div>
              <div className="lm-offline__title">Backend unavailable</div>
              <div className="lm-offline__text">
                Unable to connect to live demo backend at {import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000'}.
              </div>
            </div>
          </div>
          <AnimateIcon animateOnHover asChild>
            <button type="button" className="lm-btn" onClick={handleRetry}>
              <Refresh size={14} aria-hidden="true" /> Retry
            </button>
          </AnimateIcon>
        </div>
      )}

      {/* ── Session summary ── */}
      <section className="lm-card lm-summary" aria-label="Session summary">
        <div className="lm-keys">
          <KeyNumber
            label="High or critical"
            value={urgentCount}
            tone={criticalCount > 0 ? 'critical' : urgentCount > 0 ? 'high' : undefined}
            onShow={mostUrgent ? () => setHighlight({ id: mostUrgent.id, key: Date.now() }) : undefined}
            facts={urgentCount > 0 && (
              <HoverFacts
                title="High or critical activities"
                rows={[['Critical', criticalCount], ['High', urgentCount - criticalCount]]}
                hint={`Select to show the newest ${topSeverity.toLowerCase()} activity.`}
              />
            )}
          />
          <KeyNumber
            label="Activities"
            value={grouped.length}
            facts={grouped.length > 0 && (
              <HoverFacts
                title="Activities by severity"
                rows={[
                  ['Critical', criticalCount],
                  ['High', urgentCount - criticalCount],
                  ['Medium', mediumCount],
                  ['Low', grouped.length - urgentCount - mediumCount],
                ]}
              />
            )}
          />
          <KeyNumber
            label="Alerts"
            value={alertCount}
            facts={alertCount > 0 && (
              <HoverFacts
                title="Alerts from grouped activities"
                rows={[
                  ['Activities with alerts', alertingCount],
                  ['On high or critical', grouped.reduce((n, a) => n + (a.severity === 'CRITICAL' || a.severity === 'HIGH' ? a.alertIds.length : 0), 0)],
                ]}
              />
            )}
          />
        </div>
        <dl className="lm-meta">
          <Stat label="Packets" value={counts?.total.toLocaleString()} />
          <Stat label="Suspicious" value={counts?.suspicious.toLocaleString()} />
          <Stat label="Benign" value={counts?.benign.toLocaleString()} />
          {/* The server keeps the entity list while stopped; after a server restart it has none for this run. */}
          <Stat
            label="Entities"
            value={orphaned ? undefined : session?.active_entities.length.toString()}
            facts={!orphaned && session && session.active_entities.length > 0 && (
              <HoverFacts
                title="Active entities"
                rows={session.active_entities.slice(0, 10).map((entity, i): [string, string] => [String(i + 1), entity])}
                hint={session.active_entities.length > 10 ? `+${session.active_entities.length - 10} more` : undefined}
              />
            )}
          />
          <Stat label="Window" value={session ? `${session.window_seconds}s` : undefined} />
          <Stat
            label="Session"
            value={session ? runId ?? session.session_id : undefined}
            valueClassName="lm-meta__id"
            facts={session && (
              <HoverFacts
                title={runId ?? session.session_id}
                rows={[['Traffic mode', MODE_LABEL[session.mode]], ['Temporal window', `${session.window_seconds}s`]]}
              />
            )}
          />
        </dl>
      </section>

      {/* ── Grouped activities ── */}
      <section data-tour="live-activities" className="lm-card lm-panel">
        <div className="lm-panel__head">
          <h2 className="lm-section-title">Detected Activities</h2>
          <span className="lm-panel__meta">
            {belowThreshold
              ? `${suspiciousSeen} · no activity has met the reporting threshold`
              : `${trafficSummary.suspicious.toLocaleString()} suspicious packets grouped into ${grouped.length} activit${grouped.length === 1 ? 'y' : 'ies'} · newest first`}
          </span>
        </div>
        {/* Keyed by run: a new session starts with nothing expanded and no held scroll position. */}
        <LiveActivityTable
          key={runId ?? 'none'}
          activities={grouped}
          running={isRunning}
          paused={isPaused}
          pausedAt={session?.paused_at ? Date.parse(session.paused_at) : undefined}
          onSelect={a => navigate(investigateHref(a))}
          highlight={highlight}
          emptyTitle={empty.title}
          emptyBody={empty.body}
        />
      </section>

        {/* LIVE NETWORK ACTIVITY CHART — disabled for now; uncomment to restore.
                <div style={{ flexShrink: 0 }}>
          <div style={{ background: 'var(--bg-card)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-default)', boxShadow: 'var(--shadow-sm)', padding: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <h3 style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>Live Network Activity</h3>
                {isRunning && <span>LIVE</span>}
                {!isRunning && <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', border: '1px solid var(--border-default)', padding: '2px 6px', borderRadius: 4 }}>STOPPED</span>}
                <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--primary)', background: 'var(--primary-light)', padding: '2px 6px', borderRadius: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Activity size={10} /> Synthetic data
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                Synthetic telemetry · rolling temporal windows
                <div style={{ display: 'flex', gap: 4, background: 'var(--bg-workspace)', padding: 2, borderRadius: 6 }}>
                  {[1, 5, 15].map(m => (
                    <button
                      key={m}
                      onClick={() => setChartTimeRange(m as 1|5|15)}
                      style={{
                        padding: '4px 8px', fontSize: 11, fontWeight: 600, border: 'none', borderRadius: 4, cursor: 'pointer',
                        background: chartTimeRange === m ? 'var(--bg-card)' : 'transparent',
                        color: chartTimeRange === m ? 'var(--text-primary)' : 'var(--text-muted)',
                        boxShadow: chartTimeRange === m ? 'var(--shadow-sm)' : 'none'
                      }}
                    >
                      Last {m}m
                    </button>
                  ))}
                </div>
              </div>
            </div>
            
            <ResponsiveContainer width="100%" height={200}>
              <AreaChart data={chartData} margin={{ top: 0, right: 0, left: -10, bottom: 0 }}>
                <defs>
                  <linearGradient id="gLivePackets" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#6366f1" stopOpacity={0.2} />
                    <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gLiveFlows" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.2} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gLiveSusp" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#ef4444" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" vertical={false} />
                <XAxis dataKey="time" tick={{ fontSize: 10, fill: 'var(--text-muted)' }} tickLine={false} axisLine={false} minTickGap={20} />
                <YAxis yAxisId="left" tick={{ fontSize: 10, fill: 'var(--text-muted)' }} tickLine={false} axisLine={false} />
                <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10, fill: 'var(--text-muted)' }} tickLine={false} axisLine={false} hide />
                <Tooltip 
                  contentStyle={{ fontSize: 12, borderRadius: 10, border: '1px solid var(--border-default)', boxShadow: 'var(--shadow-md)', background: 'var(--bg-card)' }}
                  labelStyle={{ fontWeight: 700, color: 'var(--text-primary)', marginBottom: 4 }}
                  cursor={{ stroke: 'var(--border-default)', strokeWidth: 1, strokeDasharray: '4 4' }}
                />
                <Area yAxisId="left" type="monotone" dataKey="packets" name="Packet Rate" stroke="#6366f1" strokeWidth={2} fill="url(#gLivePackets)" dot={false} activeDot={{ r: 4, strokeWidth: 0, fill: '#6366f1' }} isAnimationActive={false} />
                <Area yAxisId="left" type="monotone" dataKey="flows" name="Flow Count" stroke="#10b981" strokeWidth={1.5} fill="url(#gLiveFlows)" dot={false} activeDot={{ r: 4, strokeWidth: 0, fill: '#10b981' }} isAnimationActive={false} />
                <Area yAxisId="right" type="stepAfter" dataKey="suspicious" name="Suspicious Events" stroke="#ef4444" strokeWidth={1.5} fill="url(#gLiveSusp)" dot={false} activeDot={{ r: 4, strokeWidth: 0, fill: '#ef4444' }} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>

          </div>
        </div>
        */}

      {/* Traffic comes from the live demo generator (synthetic packets). */}
    </div>
  );
}

// ─── Sub-components ────────────────────────────────────────────────────────────

function KeyNumber({ label, value, tone, onShow, facts }: {
  label: string;
  value: number;
  tone?: 'critical' | 'high';
  /** Makes the figure a button that leads to the rows it counts. */
  onShow?: () => void;
  /** Hover card with the breakdown behind the figure. */
  facts?: React.ReactNode;
}) {
  const figure = (
    <>
      <span className="lm-key__label">{label}</span>
      <span className={`lm-key__value${tone ? ` lm-key__value--${tone}` : ''}`}>{value.toLocaleString()}</span>
    </>
  );
  const key = onShow
    ? <button type="button" className="lm-key lm-key--link" onClick={onShow}>{figure}</button>
    : <div className="lm-key" tabIndex={facts ? 0 : undefined}>{figure}</div>;
  return facts ? <HoverInfo side="bottom" align="start" content={facts}>{key}</HoverInfo> : key;
}

/** A session figure; shows a dash until the backend has reported a session. */
function Stat({ label, value, valueClassName, facts }: {
  label: string;
  value?: string;
  valueClassName?: string;
  facts?: React.ReactNode;
}) {
  const stat = (
    <div tabIndex={facts ? 0 : undefined}>
      <dt>{label}</dt>
      <dd className={valueClassName}>{value ?? '—'}</dd>
    </div>
  );
  return facts ? <HoverInfo side="bottom" content={facts}>{stat}</HoverInfo> : stat;
}
