// NEXTRACE AI — Attack Prediction & Investigation
// One workspace: the forecast (stage card), the selected entity (details + findings) and the
// entity graph side by side; the evidence-based stage map; then timeline / activities / evidence in tabs.
// The selected entity lives in the URL (?ip=…) so links from alerts, the dashboard and the
// activity inspector open it directly and the browser back button steps through selections.

import { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, TrendingUp } from 'lucide-react';
import { AnimateIcon } from '@animate-ui/react/icons';
import { ClipboardList } from '@/components/animate-ui/icons/hugeicons/clipboard-list';
import { RadioTower } from '@/components/animate-ui/icons/hugeicons/radio-tower';
import { Route } from '@/components/animate-ui/icons/hugeicons/route';
import { HoverFacts, HoverInfo } from '@/components/ui/motion/HoverInfo';
import { useForecastStore } from '@/store/forecastStore';
import { useLiveStore } from '@/store/liveStore';
import { useAlertStore } from '@/store/alertStore';
import { useFindingsStore } from '@/store/findingsStore';
import { useInvestigationStore } from '@/store/investigationStore';
import { useAppStore } from '@/store/appStore';
import { apiService } from '@/services/api';
import type { ForecastResult } from '@/types/forecast';
import type { InvestigationContext } from '@/types/investigation';
import { significantActivities, type GroupedActivity } from '@/lib/activityGrouping';
import { buildLiveSessionReport, buildInvestigationReport } from '@/lib/reportBuilder';
import { ActivityInspector } from '@/components/activity/ActivityInspector';
import { LiveEntityGraph } from '@/components/investigation/LiveEntityGraph';
import { predictedNextHost, predictionNotice } from '@/components/investigation/entity-graph/decision';
import { TimelinePanel } from '@/components/investigation/TimelinePanel';
import { StageSummaryCard } from '@/components/prediction/StageSummaryCard';
import { EntityPanel } from '@/components/prediction/EntityPanel';
import { PacketStreamPanel } from '@/components/prediction/PacketStreamPanel';
import { useAttackRoles } from '@/components/prediction/attackRoles';
import { forecastTone, toneColor } from '@/lib/riskTone';
import { isPausedRun } from '@/lib/liveRun';
import { Tabs } from '@/components/ui/Tabs';
import { useFocusParam } from '@/hooks/useFocusParam';
import { deriveRiskEntities } from '@/utils/entityRisk';

type DetailTab = 'timeline' | 'stream' | 'evidence';

// ─────────────────────────────────────────────────────────────────────────────
export function AttackPredictionPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { currentForecast, setForecast, setLoading } = useForecastStore();
  const {
    session, runId, activities, currentTemporal, trafficSummary, windowSeconds, runStartedAt,
    liveNodes, liveEdges, hostEvents, displayEvents,
  } = useLiveStore();
  const { alerts } = useAlertStore();
  const { saveLocalReport } = useFindingsStore();
  const { investigation, findings, openInvestigation, closeInvestigation, generateFindings } = useInvestigationStore();
  const { addToast } = useAppStore();
  const isLive = session?.running ?? false;
  const grouped = useMemo(() => significantActivities(activities), [activities]);
  // Per-IP risk from observed activity (same scoring as the dashboard) — drives the entity graph's high-risk halo.
  const riskByIp = useMemo(() => Object.fromEntries(deriveRiskEntities(activities).entities.map(e => [e.ip, e.riskLevel])), [activities]);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const inspected = inspectId ? grouped.find(a => a.id === inspectId) ?? null : null;
  const requestedSession = searchParams.get('session');
  const [tab, setTab] = useState<DetailTab>('timeline');
  const [streamActivityId, setStreamActivityId] = useState<string | null>(null);
  const streamActivity = streamActivityId ? grouped.find(a => a.id === streamActivityId) ?? null : null;
  const tabsRef = useRef<HTMLDivElement>(null);
  const roles = useAttackRoles(currentForecast, grouped, liveNodes, liveEdges);
  // The predicted host is named only while a live session forecasts an attack (same rule as the graph).
  const nextIp = predictedNextHost(currentForecast, isLive, roles);
  // Stage-card chip and graph node highlight each other.
  const [hoverIp, setHoverIp] = useState<string | null>(null);
  const [graphHoverIp, setGraphHoverIp] = useState<string | null>(null);
  const [forwardPreview, setForwardPreview] = useState(false);

  // ── Selected entity (URL-driven) ─────────────────────────────────────────
  const entityIp = searchParams.get('ip');
  const source = (searchParams.get('source') ?? 'direct') as InvestigationContext['sourceType'];
  const alertId = searchParams.get('alertId') ?? undefined;
  const alertEvent = searchParams.get('event') ?? undefined;

  useEffect(() => {
    if (entityIp) {
      openInvestigation({ ip: entityIp, entityType: '', sourceType: source, alertId, alertEvent });
    } else {
      setStreamActivityId(null);
      closeInvestigation();
    }
  }, [entityIp, source, alertId, alertEvent, openInvestigation, closeInvestigation]);

  const selectEntity = useCallback((ip: string | null) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      ['alertId', 'event', 'focus', 'activity'].forEach(k => next.delete(k));
      if (ip) { next.set('ip', ip); next.set('source', 'entity'); }
      else { next.delete('ip'); next.delete('source'); }
      return next;
    });
  }, [setSearchParams]);

  // Activity chosen in the entity box → highlight its packets in the raw stream tab.
  const showActivityPackets = useCallback((a: GroupedActivity) => {
    setStreamActivityId(a.id);
    setTab('stream');
    requestAnimationFrame(() => tabsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, []);

  // ?activity=ACT-0003 (Live Monitoring row click): highlight that activity's packets for the selected host
  const linkedActivity = searchParams.get('activity');
  const [handledActivity, setHandledActivity] = useState<string | null>(null);
  if (linkedActivity && linkedActivity !== handledActivity && grouped.some(a => a.id === linkedActivity)) {
    setHandledActivity(linkedActivity);
    setStreamActivityId(linkedActivity);
    setTab('stream');
  }
  // The tabs sit below the graph: bring the linked packets into view.
  useEffect(() => {
    if (handledActivity) tabsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [handledActivity]);

  // Deep link (?focus=ACT-0003) → open that activity
  const focus = useFocusParam();
  const [handledFocus, setHandledFocus] = useState<string | null>(null);
  if (focus && focus.key !== handledFocus && grouped.some(a => a.id === focus.id)) {
    setHandledFocus(focus.key);
    setInspectId(focus.id);
  }

  // Fetch forecast on mount (REST fallback before WS fires)
  useEffect(() => {
    setLoading(true);
    apiService.getForecast()
      .then(f => {
        // This endpoint reads the backend's default session, so it usually returns the empty
        // placeholder. That must not replace a forecast already received over the websocket.
        if (f.current_stage !== 'No Active Session' || !useForecastStore.getState().currentForecast) setForecast(f);
      })
      .catch(() => {/* backend may not be up yet – WS will supply it */})
      .finally(() => setLoading(false));
  }, [setForecast, setLoading]);

  // ── Reports / findings ───────────────────────────────────────────────────
  function handleSessionReport() {
    const report = buildLiveSessionReport({
      runId, runStartedAt, session, windowSeconds, activities, alerts,
      forecast: currentForecast, temporal: currentTemporal, traffic: trafficSummary,
    });
    navigate(`/reports/${saveLocalReport(report)}`);
  }

  function handleEntityReport() {
    if (!investigation) return;
    const report = buildInvestigationReport({
      investigationId: investigation.id,
      entityIp: investigation.selectedEntityIp,
      entityRole: investigation.entityType,
      openedAt: investigation.openedAt,
      analystFindings: findings,
      runId, runStartedAt, session, windowSeconds, activities, alerts,
      forecast: currentForecast, temporal: currentTemporal, traffic: trafficSummary,
    });
    navigate(`/reports/${saveLocalReport(report)}`);
  }

  function handleGenerateFindings() {
    generateFindings();
    addToast('Demo findings generated.', 'success');
  }

  // Wireshark-style stream: all recent traffic, plus the selected host's own buffer so its packets
  // stay visible even after newer traffic (or a stop) has pushed them out of the shared buffer.
  const streamEvents = useMemo(() => {
    const own = entityIp ? hostEvents[entityIp] ?? [] : [];
    if (!own.length) return displayEvents;
    const byId = new Map([...displayEvents, ...own].map(e => [(e as { id?: string }).id ?? `${e.timestamp}|${e.src_ip}|${e.src_port}`, e]));
    return [...byId.values()].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  }, [displayEvents, hostEvents, entityIp]);

  const forecast = currentForecast;
  const isBenign = forecast?.is_benign ?? true;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 0, flex: 1, minHeight: 0, overflow: 'hidden' }}>
      {/* ── Page Header ── */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, paddingBottom: 14, borderBottom: '1px solid var(--border-subtle)', flexShrink: 0 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
            <h1 style={{ fontSize: 24, fontWeight: 800, color: 'var(--text-primary)', letterSpacing: '-0.5px' }}>
              Attack Prediction
            </h1>
            {isLive && <LiveBadge />}
          </div>
          <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            Forecast the next stage and investigate the hosts involved · Rule-based temporal analysis
          </p>
        </div>
        <AnimateIcon animateOnHover asChild>
          <button
            id="generate-live-report-btn"
            onClick={handleSessionReport}
            disabled={!runId}
            title={runId ? 'Build a report from the current session state' : 'Start a live session first'}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700,
              padding: '8px 16px', borderRadius: 8, border: 'none', color: 'white',
              background: 'var(--primary)', cursor: runId ? 'pointer' : 'not-allowed', opacity: runId ? 1 : 0.5,
            }}
          >
            <ClipboardList size={13} aria-hidden="true" /> Session Report
          </button>
        </AnimateIcon>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16, paddingTop: 14, paddingBottom: 40 }}>
      {!isLive && !forecast ? (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, color: 'var(--text-muted)', paddingTop: '10vh' }}>
          <AlertTriangle size={64} color="var(--text-muted)" style={{ opacity: 0.8 }} />
          <h2 style={{ fontSize: 24, fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>Live Network Required</h2>
          <p style={{ textAlign: 'center', maxWidth: 450, lineHeight: 1.6, fontSize: 14 }}>
            To view attack predictions, please start the live monitoring network first. The prediction engine requires real-time traffic features to forecast the next stage of an attack.
          </p>
          <button
            onClick={() => navigate('/live-monitoring')}
            style={{ marginTop: 12, padding: '10px 20px', borderRadius: 8, background: 'var(--primary)', color: 'white', fontWeight: 600, border: 'none', cursor: 'pointer' }}
          >
            Go to Live Monitoring
          </button>
        </div>
      ) : (
        <>
          {/* ── Session context + forward-simulation shortcut ── */}
          <div style={{ ...cardStyle, padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', flexShrink: 0 }}>
            <RadioTower size={15} color={isLive ? 'var(--color-live)' : 'var(--text-muted)'} aria-hidden="true" />
            <span style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5, flex: 1, minWidth: 240 }}>
              Session{' '}
              <strong style={{ fontFamily: 'var(--font-mono)' }}>{runId ?? session?.session_id ?? '—'}</strong>
              {isLive ? '' : isPausedRun(session) ? ' (paused)' : ' (stopped)'} · {trafficSummary.total.toLocaleString()} packets ·{' '}
              {grouped.length} grouped activit{grouped.length === 1 ? 'y' : 'ies'}
              {requestedSession && runId && requestedSession !== runId && (
                <span style={{ color: 'var(--color-warning)', fontWeight: 600 }}> · note: opened for {requestedSession}, a newer session is now active</span>
              )}
            </span>
            <AnimateIcon animateOnHover asChild>
              <button
                onClick={() => navigate('/simulation')}
                onMouseEnter={() => setForwardPreview(true)}
                onMouseLeave={() => setForwardPreview(false)}
                onFocus={() => setForwardPreview(true)}
                onBlur={() => setForwardPreview(false)}
                title="Project K steps forward across the whole enterprise topology"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, padding: '6px 12px', borderRadius: 8, background: 'var(--primary-light)', color: 'var(--primary)', border: '1px solid rgba(99,102,241,0.3)', cursor: 'pointer' }}
              >
                <Route size={13} aria-hidden="true" /> Simulate forward paths →
              </button>
            </AnimateIcon>
          </div>

          {/* ── Workspace: stage + entity (left) · graph (right) ── */}
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 300px) minmax(0, 1fr)', gap: 16, alignItems: 'start', flexShrink: 0 }}>
            <div data-tour="prediction-side" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <StageSummaryCard
                forecast={forecast} isLive={isLive} roles={roles} selectedIp={entityIp} onSelectIp={selectEntity}
                nextIp={nextIp} nextNotice={predictionNotice(forecast, isLive, nextIp, isPausedRun(session))}
                hoverIp={hoverIp ?? graphHoverIp} onHoverIp={setHoverIp}
              />
              <EntityPanel
                entityIp={entityIp}
                roles={{ ...roles, next: nextIp }}
                nextTone={forecastTone(forecast, isLive)}
                activeActivityId={streamActivityId}
                onSelectActivity={showActivityPackets}
                onSelectIp={selectEntity}
                onClear={() => selectEntity(null)}
                onGenerateFindings={handleGenerateFindings}
                onEntityReport={handleEntityReport}
              />
            </div>

            <div data-tour="entity-graph" style={{ ...cardStyle, padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column', height: 'clamp(500px, calc(100vh - 250px), 780px)' }}>
              <LiveEntityGraph
                nodes={liveNodes}
                edges={liveEdges}
                running={isLive}
                paused={isPausedRun(session)}
                forecast={forecast}
                focusIp={entityIp ?? undefined}
                roles={roles}
                riskByIp={riskByIp}
                onNodeSelect={ip => selectEntity(ip)}
                hoverIp={hoverIp}
                onHoverIp={setGraphHoverIp}
                forwardPreview={forwardPreview}
              />
            </div>
          </div>

          {/* ── Details in tabs: timeline · raw packet stream · evidence ── */}
          <div ref={tabsRef} data-tour="prediction-tabs" style={{ ...cardStyle, padding: 0, overflow: 'hidden', flexShrink: 0 }}>
            <Tabs<DetailTab>
              active={tab}
              onChange={setTab}
              tabs={[
                { id: 'timeline', label: 'Attack Timeline' },
                { id: 'stream', label: 'Raw Packet Stream' },
                { id: 'evidence', label: 'Why predicted?' },
              ]}
              aside={entityIp && tab === 'timeline' && (
                <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', margin: '0 14px 10px 0', flexShrink: 0 }}>
                  Showing <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-primary)' }}>{entityIp}</span>
                </span>
              )}
            >
            {/* Timeline and stream follow the entity selected for investigation */}
            {tab === 'timeline' && !entityIp ? (
              <div style={{ padding: '28px 18px', textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}>
                Select a host in the stage card or the entity graph to see its attack timeline.
              </div>
            ) : tab === 'stream' ? (
              <PacketStreamPanel
                events={streamEvents}
                entityIp={entityIp}
                activity={streamActivity}
                allActivities={grouped}
                onClearActivity={() => setStreamActivityId(null)}
              />
            ) : (
              <div style={{ padding: '14px 18px' }}>
                {tab === 'timeline' && <TimelinePanel entityIp={entityIp} onInvestigate={ip => selectEntity(ip)} />}
                {tab === 'evidence' && <EvidencePanel forecast={forecast} isBenign={isBenign} running={isLive} />}
              </div>
            )}
            </Tabs>
          </div>
        </>
      )}
      </div>

      {inspected && (
        <ActivityInspector
          activity={inspected}
          live
          onInvestigate={ip => { setInspectId(null); selectEntity(ip); }}
          onClose={() => setInspectId(null)}
        />
      )}
    </div>
  );
}

// ─── Why was this predicted? ───────────────────────────────────────────────────
function EvidencePanel({ forecast, isBenign, running }: { forecast: ForecastResult | null; isBenign: boolean; running: boolean }) {
  const features = forecast?.supporting_features ?? [];
  const contributions = forecast?.feature_contributions ?? [];

  if (!forecast) {
    return (
      <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 12, padding: '24px 0' }}>
        Start a live session to see the model evidence.
      </div>
    );
  }

  const toneOfForecast = toneColor(forecastTone(forecast, running));

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 24 }}>
      <div>
        <div style={sectionLabel}>Supporting Evidence</div>
        {features.length === 0 && <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>No supporting features reported.</div>}
        {features.map((f, i) => (
          <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '5px 0', borderBottom: i < features.length - 1 ? '1px solid var(--border-subtle)' : 'none' }}>
            <span style={{ color: toneOfForecast, display: 'inline-flex', marginTop: 2, flexShrink: 0 }}>
              {isBenign ? <CheckCircle2 size={13} /> : <TrendingUp size={13} />}
            </span>
            <span style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.4 }}>{f}</span>
          </div>
        ))}
      </div>

      {contributions.length > 0 && (
        <div>
          <div style={sectionLabel}>Simulated Feature Contribution</div>
          {/* Demo weights, not SHAP values. */}
          {contributions.slice(0, 6).map((c, i) => (
            <HoverInfo key={i} content={
              <HoverFacts title={c.feature} rows={[
                ['Observed value', c.value.toLocaleString()],
                ['Relative weight', `${Math.round(c.weight * 100)}%`],
              ]} hint="Simulated demo weight, not a SHAP value." />
            }>
            <div tabIndex={0} style={{ marginBottom: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 3 }}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)', fontWeight: 500 }}>{c.feature}</span>
                <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-primary)', fontFamily: 'var(--font-mono)' }}>
                  {Math.round(c.weight * 100)}%
                </span>
              </div>
              <div style={{ height: 6, background: 'var(--bg-input)', borderRadius: 999, overflow: 'hidden' }}>
                <div style={{
                  height: '100%', borderRadius: 999,
                  width: `${(c.weight * 100).toFixed(1)}%`,
                  background: toneOfForecast,
                  transition: 'width 1s ease',
                }} />
              </div>
            </div>
            </HoverInfo>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Helper Components ─────────────────────────────────────────────────────────

function LiveBadge() {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 10, fontWeight: 700, padding: '2px 10px', borderRadius: 999, border: '1px solid rgba(16,185,129,0.3)', background: 'rgba(16,185,129,0.1)', color: 'var(--color-live)' }}>
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--color-live)', display: 'inline-block', animation: 'pulse-dot 1.5s infinite' }} />
      LIVE
    </span>
  );
}

// ─── Style helpers ─────────────────────────────────────────────────────────────
const cardStyle: React.CSSProperties = {
  background: 'var(--bg-card)',
  borderRadius: 'var(--radius-lg)',
  border: '1px solid var(--border-default)',
  boxShadow: 'var(--shadow-sm)',
  padding: 20,
};

const sectionLabel: React.CSSProperties = {
  fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8,
};
