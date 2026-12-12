import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Play, Square, WifiOff, RotateCcw,
  RefreshCw, ShieldAlert, ShieldCheck,
} from 'lucide-react';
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
          if (status.running && !wsConnected) {
            wsService.connect();
          }
        } catch (e) {
          console.error('Failed to sync live status:', e);
        }
      })
      .catch(() => setBackendAvailable(false));
  }, [setBackendAvailable, wsConnected]);


  // ── Start / Stop handlers ────────────────────────────────────
  async function handleStart() {
    setStarting(true);
    try {
      // Every start is a new session run: activities, alerts context and forecast begin empty.
      useLiveStore.getState().beginRun();
      const res = await apiService.startLive({ mode, window_seconds: windowSeconds });
      useLiveStore.getState().setSession(res.status);
      wsService.connect();
      addToast('Live demo started — streaming events.', 'success');
    } catch {
      addToast('Unable to connect to live demo backend. Is it running on port 8000?', 'error');
    } finally {
      setStarting(false);
    }
  }

  async function handleStop() {
    setStopping(true);
    try {
      const res = await apiService.stopLive();
      useLiveStore.getState().setSession(res.status);
      wsService.disconnect();
      addToast('Live demo stopped.', 'info');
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
      useLiveStore.getState().clearEvents();
      if (res?.status) {
        useLiveStore.getState().setSession(res.status);
      } else {
        const status = await apiService.getLiveStatus().catch(() => null);
        if (status) {
          useLiveStore.getState().setSession(status);
        }
      }
      addToast('Session and live entities reset.', 'info');
    } catch {
      useLiveStore.getState().clearEvents();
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
  const statusLabel = { live: 'Live', reconnecting: 'Reconnecting', stopped: 'Stopped' }[connection];

  // Packet totals on screen. The backend zeroes its counters on stop and, while running, reports them only
  // every so often; the store counts each batch received. Use the store after a stop or when it is ahead.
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
          title: 'Session stopped',
          body: belowThreshold
            ? `${suspiciousSeen} seen, too few in any one group to list as an activity.`
            : `No suspicious activity was grouped from ${trafficSummary.total.toLocaleString()} packets.`,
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
          <p className="lm-subtitle">Demo traffic, grouped into detected activities</p>
        </div>

        {/* Start / Stop */}
        <div data-tour="live-controls" className="lm-actions">
          {!isRunning ? (
            <button
              type="button"
              className="lm-btn lm-btn--primary"
              onClick={handleStart}
              disabled={starting || !backendAvailable}
            >
              {starting ? 'Starting…' : <><Play size={14} /> Start Live Demo</>}
            </button>
          ) : (
            <button type="button" className="lm-btn" onClick={handleStop} disabled={stopping}>
              {stopping ? 'Stopping…' : <><Square size={14} /> Stop</>}
            </button>
          )}
          <button type="button" className="lm-btn" onClick={handleReset} title="Reset Entities & Session">
            <RotateCcw size={14} /> Reset
          </button>
        </div>
        {/* Simulated demo traffic — not real network telemetry. */}
      </header>

      {/* ── Capture settings ── */}
      <div className="lm-settings" title={isRunning ? 'Stop the session to change these settings' : undefined}>
        <div className="lm-setting">
          <span className="lm-setting__label" id="lm-mode-label">Traffic mode</span>
          <div className="lm-segment" role="group" aria-labelledby="lm-mode-label">
            {modes.map(m => (
              <button key={m} type="button" aria-pressed={mode === m} disabled={isRunning} onClick={() => setMode(m)}>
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
              <button key={w} type="button" aria-pressed={windowSeconds === w} disabled={isRunning} onClick={() => setWindowSeconds(w)}>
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
          <button type="button" className="lm-btn" onClick={handleRetry}>
            <RefreshCw size={14} /> Retry
          </button>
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
            showTitle={`Show the newest ${topSeverity.toLowerCase()} activity`}
          />
          <KeyNumber label="Activities" value={grouped.length} />
          <KeyNumber label="Alerts" value={alertCount} />
        </div>
        <dl className="lm-meta">
          <Stat label="Packets" value={counts?.total.toLocaleString()} />
          <Stat label="Suspicious" value={counts?.suspicious.toLocaleString()} />
          <Stat label="Benign" value={counts?.benign.toLocaleString()} />
          {/* The entity list is cleared on stop, so a stopped run has no figure to show. */}
          <Stat label="Entities" value={!isRunning && trafficSummary.total > 0 ? undefined : session?.active_entities.length.toString()} />
          <Stat label="Window" value={session ? `${session.window_seconds}s` : undefined} />
          <Stat label="Session" value={session ? runId ?? session.session_id : undefined} title={session ? runId ?? session.session_id : undefined} />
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

function KeyNumber({ label, value, tone, onShow, showTitle }: {
  label: string;
  value: number;
  tone?: 'critical' | 'high';
  /** Makes the figure a button that leads to the rows it counts. */
  onShow?: () => void;
  showTitle?: string;
}) {
  const figure = (
    <>
      <span className="lm-key__label">{label}</span>
      <span className={`lm-key__value${tone ? ` lm-key__value--${tone}` : ''}`}>{value.toLocaleString()}</span>
    </>
  );
  return onShow
    ? <button type="button" className="lm-key lm-key--link" onClick={onShow} title={showTitle}>{figure}</button>
    : <div className="lm-key">{figure}</div>;
}

/** A session figure; shows a dash until the backend has reported a session. */
function Stat({ label, value, title }: { label: string; value?: string; title?: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd title={title}>{value ?? '—'}</dd>
    </div>
  );
}
