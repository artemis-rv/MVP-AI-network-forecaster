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
import { ActivityList } from '@/components/activity/ActivityList';
import { useFocusParam } from '@/hooks/useFocusParam';


const WINDOW_OPTIONS: WindowSecs[] = [5, 10, 15, 30, 60];

const MODE_STYLE: Record<DemoMode, { label: string; color: string; bg: string }> = {
  benign:     { label: 'Benign Traffic',    color: 'var(--color-live)',     bg: 'var(--color-live-light)' },
  suspicious: { label: 'Suspicious Demo',   color: 'var(--color-critical)', bg: 'var(--color-critical-light)' },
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

  return (
    <div className="page-fit">
      {/* ── Page Header ── */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, paddingBottom: 16, borderBottom: '1px solid var(--border-subtle)', flexShrink: 0 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
            <h1 style={{ fontSize: 24, fontWeight: 800, color: 'var(--text-primary)', letterSpacing: '-0.5px' }}>
              Live Monitoring
            </h1>
            <StatusBadge running={isRunning} wsConnected={wsConnected} />
          </div>
          <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            Real-time demo traffic stream · Temporal aggregation · Feature engineering
          </p>
        </div>
        {/* Simulated demo traffic — not real network telemetry. */}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 16, flex: 1, minHeight: 0 }}>
        {/* ── Backend unavailable warning ── */}
        {!backendAvailable && (
          <div style={{ background: 'var(--color-critical-light)', border: '1px solid var(--color-critical)', borderRadius: 12, padding: '14px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <WifiOff size={18} color="var(--color-critical)" />
              <div>
                <div style={{ fontWeight: 700, color: 'var(--color-critical)', fontSize: 13 }}>Backend unavailable</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                  Unable to connect to live demo backend at {import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000'}.
                </div>
              </div>
            </div>
            <button onClick={handleRetry} style={btnStyle('primary')}>
              <RefreshCw size={13} /> Retry
            </button>
          </div>
        )}

        {/* ── Control Panel ── */}
        <div style={{ background: 'var(--bg-card)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-default)', boxShadow: 'var(--shadow-sm)', padding: '18px 20px', flexShrink: 0 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-end' }}>

            {/* Traffic Mode */}
            <div>
              <div style={labelStyle}>Traffic Mode</div>
              <div style={{ display: 'flex', gap: 6 }}>
                {modes.map(m => (
                  <button
                    key={m}
                    disabled={isRunning}
                    onClick={() => setMode(m)}
                    style={{
                      padding: '8px 16px', borderRadius: 8, border: '1px solid',
                      fontSize: 13, fontWeight: 600, cursor: isRunning ? 'not-allowed' : 'pointer',
                      borderColor: mode === m ? MODE_STYLE[m].color : 'var(--border-default)',
                      background: mode === m ? MODE_STYLE[m].bg : 'var(--bg-card)',
                      color: mode === m ? MODE_STYLE[m].color : 'var(--text-secondary)',
                      opacity: isRunning ? 0.6 : 1,
                      transition: 'all var(--transition-fast)',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      {m === 'suspicious' ? <ShieldAlert size={14} /> : <ShieldCheck size={14} />}
                      {MODE_STYLE[m].label}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Temporal Window */}
            <div>
              <div style={labelStyle}>Temporal Window</div>
              <div style={{ display: 'flex', gap: 4 }}>
                {WINDOW_OPTIONS.map(w => (
                  <button
                    key={w}
                    disabled={isRunning}
                    onClick={() => setWindowSeconds(w)}
                    style={{
                      padding: '6px 10px', borderRadius: 6, border: '1px solid', fontSize: 12, fontWeight: 600,
                      cursor: isRunning ? 'not-allowed' : 'pointer',
                      borderColor: windowSeconds === w ? 'var(--primary)' : 'var(--border-default)',
                      background: windowSeconds === w ? 'var(--primary-light)' : 'var(--bg-card)',
                      color: windowSeconds === w ? 'var(--primary)' : 'var(--text-muted)',
                      opacity: isRunning ? 0.6 : 1,
                      transition: 'all var(--transition-fast)',
                    }}
                  >
                    {w}s
                  </button>
                ))}
              </div>
            </div>

            <div style={{ flex: 1 }} />

            {/* Start / Stop */}
            <div data-tour="live-controls" style={{ display: 'flex', gap: 8 }}>
              {!isRunning ? (
                <button
                  onClick={handleStart}
                  disabled={starting || !backendAvailable}
                  style={{
                    ...btnStyle('live'),
                    opacity: (starting || !backendAvailable) ? 0.5 : 1,
                    cursor: (starting || !backendAvailable) ? 'not-allowed' : 'pointer',
                  }}
                >
                  {starting
                    ? <><Spinner /> Starting…</>
                    : <><Play size={14} /> Start Live Demo</>
                  }
                </button>
              ) : (
                <button
                  onClick={handleStop}
                  disabled={stopping}
                  style={{ ...btnStyle('critical'), opacity: stopping ? 0.5 : 1 }}
                >
                  {stopping ? <><Spinner /> Stopping…</> : <><Square size={14} /> Stop</>}
                </button>
              )}
              <button onClick={handleReset} style={btnStyle('ghost-sm')} title="Reset Entities & Session">
                <RotateCcw size={14} /> Reset
              </button>
            </div>
          </div>

          {/* Session stats */}
          {session && (
            <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border-subtle)', display: 'flex', gap: 24, flexWrap: 'wrap' }}>
              <StatChip label="Session" value={runId ?? session.session_id} mono />
              <StatChip label="Packets" value={session.packet_count.toLocaleString()} />
              <StatChip label="Benign" value={session.benign_count.toLocaleString()} color="var(--color-live)" />
              <StatChip label="Suspicious" value={session.suspicious_count.toLocaleString()} color="var(--color-critical)" />
              <StatChip label="Entities" value={session.active_entities.length.toString()} />
              <StatChip label="Window" value={`${session.window_seconds}s`} />
            </div>
          )}
        </div>

        {/* ── Grouped activities ── */}
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <div data-tour="live-activities" style={{ ...panelStyle, flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 20px', borderBottom: '1px solid var(--border-subtle)', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h3 style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>Detected Activities</h3>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                  {trafficSummary.suspicious.toLocaleString()} suspicious packets grouped into {grouped.length} activit{grouped.length === 1 ? 'y' : 'ies'} · {alertCount} alert{alertCount === 1 ? '' : 's'}
                </div>
              </div>
              {isRunning && <PulseDot color="var(--color-live)" label="LIVE" />}
            </div>
            <ActivityList
              activities={grouped}
              live
              onSelect={a => navigate(investigateHref(a))}
              highlight={highlight}
              fill
              emptyText={isRunning ? 'No suspicious activity grouped yet.' : 'Start a live session to group suspicious traffic into activities.'}
            />
          </div>
        </div>

        {/* LIVE NETWORK ACTIVITY CHART — disabled for now; uncomment to restore.
                <div style={{ flexShrink: 0 }}>
          <div style={{ background: 'var(--bg-card)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-default)', boxShadow: 'var(--shadow-sm)', padding: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <h3 style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>Live Network Activity</h3>
                {isRunning && <PulseDot color="var(--color-live)" label="LIVE" />}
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
      </div>

      {/* Traffic comes from the live demo generator (synthetic packets). */}
    </div>
  );
}

const panelStyle: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-default)',
  boxShadow: 'var(--shadow-sm)', overflow: 'hidden', minWidth: 0,
};

// ─── Sub-components ────────────────────────────────────────────────────────────

function StatusBadge({ running, wsConnected }: { running: boolean; wsConnected: boolean }) {
  if (running && wsConnected)
    return <PulseDot color="var(--color-live)" label="LIVE" />;
  if (running && !wsConnected)
    return <PulseDot color="var(--color-warning)" label="RECONNECTING" />;
  return (
    <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 10px', borderRadius: 999, border: '1px solid var(--border-default)', color: 'var(--text-muted)', background: 'var(--bg-input)' }}>
      ● STOPPED
    </span>
  );
}

function PulseDot({ color, label }: { color: string; label: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 10, fontWeight: 700, padding: '2px 10px', borderRadius: 999, border: `1px solid color-mix(in srgb, ${color} 35%, transparent)`, background: `color-mix(in srgb, ${color} 10%, transparent)`, color }}>
      <span className="live-dot" style={{ width: 6, height: 6, background: color }} />
      {label}
    </span>
  );
}

function StatChip({ label, value, color, mono }: { label: string; value: string; color?: string; mono?: boolean }) {
  return (
    <div>
      <div style={{ fontSize: 10, color: 'var(--text-muted)', fontWeight: 500, marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 13, fontWeight: 700, color: color ?? 'var(--text-primary)', fontFamily: mono ? 'var(--font-mono)' : 'var(--font-sans)' }}>{value}</div>
    </div>
  );
}

function Spinner() {
  return <span style={{ display: 'inline-block', width: 12, height: 12, border: '2px solid currentColor', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />;
}

// ─── Style helpers ─────────────────────────────────────────────────────────────
const labelStyle: React.CSSProperties = { fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6 };

function btnStyle(variant: string): React.CSSProperties {
  const base: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 16px', borderRadius: 8, border: '1px solid', fontSize: 13, fontWeight: 600, cursor: 'pointer', transition: 'all var(--transition-fast)', fontFamily: 'var(--font-sans)' };
  if (variant === 'live') return { ...base, background: 'var(--color-live)', color: 'white', borderColor: 'transparent' };
  if (variant === 'critical') return { ...base, background: 'var(--color-critical)', color: 'white', borderColor: 'transparent' };
  if (variant === 'primary') return { ...base, background: 'var(--primary)', color: 'white', borderColor: 'transparent' };
  if (variant === 'secondary-sm') return { ...base, padding: '5px 12px', fontSize: 12, background: 'var(--primary-light)', color: 'var(--primary)', borderColor: 'var(--primary)' };
  if (variant === 'ghost-sm') return { ...base, padding: '5px 12px', fontSize: 12, background: 'var(--bg-card)', color: 'var(--text-secondary)', borderColor: 'var(--border-default)' };
  return base;
}
