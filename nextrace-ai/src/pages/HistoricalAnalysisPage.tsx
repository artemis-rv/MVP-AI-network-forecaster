// NEXTRACE AI — Historical Analysis Page (Step 5)
// Isolated from live monitoring, forecasting, and investigation state.
// No imports from liveStore, forecastStore, or investigationStore. Detector indicators are grouped with
// the same activity engine used for live traffic, so both views and their reports share one vocabulary.

import { useState, useRef, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ReactFlowProvider } from '@xyflow/react';
import {
  Upload, Play, RefreshCw, AlertTriangle, Info, Search, FileText, Users,
  CheckCircle2, UploadCloud, AlertCircle, Clock, ShieldAlert, ShieldCheck, Copy,
  FileSearch, Link2, BarChart2, Calendar, Settings, XCircle, ArrowLeft
} from 'lucide-react';
import {
  AreaChart, Area,
  XAxis, YAxis, Tooltip, ResponsiveContainer, Legend,
} from 'recharts';
import { useHistoricalStore } from '@/store/historicalStore';
import { useFindingsStore } from '@/store/findingsStore';
import type {
  HistoricalResult, SuspiciousEvent,
  TemporalWindow, EvidenceIntegrity,
} from '@/types/historical';
import type { AlertSeverity } from '@/types/alert';
import { HistoricalNetworkGraph } from '@/components/historical/HistoricalNetworkGraph';
import { groupHistoricalEvents, significantActivities, SEVERITY_RANK, type GroupedActivity } from '@/lib/activityGrouping';
import { buildHistoricalReport, nextSteps } from '@/lib/reportBuilder';
import { deriveRiskEntities, type DashboardEntity } from '@/utils/entityRisk';
import { SEVERITY_STYLE } from '@/components/activity/severity';
import { ActivityTimeline } from '@/components/activity/ActivityTimeline';
import { ActivityInspector } from '@/components/activity/ActivityInspector';
import { StageMap } from '@/components/activity/StageMap';
import { toStageMapItems } from '@/components/activity/stageMapItems';
import { HistoricalOverview } from '@/components/historical/HistoricalOverview';
import { INDICATORS_SECTION_ID } from '@/components/historical/overviewIndicators';
import { Tabs } from '@/components/ui/Tabs';
import { useFocusParam } from '@/hooks/useFocusParam';
import { buildStageMap, affectedAssets, recommendedActions } from '@/lib/socPlaybook';

function tsToTime(ts: number): string {
  return new Date(ts * 1000).toLocaleTimeString('en-US', { hour12: false });
}
function formatBytes(b: number): string {
  if (b >= 1_048_576) return `${(b / 1_048_576).toFixed(1)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${b} B`;
}
function formatDuration(s: number): string {
  if (s >= 60) return `${Math.floor(s / 60)}m ${(s % 60).toFixed(0)}s`;
  return `${s.toFixed(1)}s`;
}

// ── Stage labels & icons from current_stage ──────────────────────────────────
const STAGE_LABELS: Record<string, string> = {
  queued: 'Queued…',
  parsing: 'Parsing PCAP…',
  building_flows: 'Building Flows…',
  feature_engineering: 'Feature Engineering…',
  detection: 'Heuristic Detection…',
  timeline: 'Building Timeline…',
  processing: 'Processing…',
  completed: 'Complete',
  failed: 'Failed',
};

const STAGE_ICONS: Record<string, React.ReactNode> = {
  queued: <Clock size={16} color="var(--primary)" />,
  parsing: <FileSearch size={16} color="var(--primary)" />,
  building_flows: <Link2 size={16} color="var(--primary)" />,
  feature_engineering: <BarChart2 size={16} color="var(--primary)" />,
  detection: <Search size={16} color="var(--primary)" />,
  timeline: <Calendar size={16} color="var(--primary)" />,
  processing: <Settings size={16} color="var(--primary)" />,
  completed: <CheckCircle2 size={16} color="var(--color-live)" />,
  failed: <XCircle size={16} color="var(--color-critical)" />,
};

// ═══════════════════════════════════════════════════════════════════════════
// MAIN PAGE COMPONENT
// ═══════════════════════════════════════════════════════════════════════════

export function HistoricalAnalysisPage() {
  const navigate = useNavigate();
  const {
    status, progress, packetsProcessed, flowsDetected, currentStage,
    error, result, integrity, isDemo, currentJobId, jobMeta,
    uploadPcap, loadDemoJob, clearJob,
  } = useHistoricalStore();

  const view =
    status === 'idle' ? 'upload' :
      status === 'completed' ? 'result' :
        status === 'failed' ? 'error' : 'processing';

  const { saveLocalReport } = useFindingsStore();
  function handleGenerateReport() {
    if (!currentJobId || !result) return;
    const report = buildHistoricalReport({
      jobId: currentJobId,
      filename: jobMeta?.filename ?? '',
      isDemo,
      result,
      activities: groupHistoricalEvents(result.suspicious_events),
      integrity,
    });
    navigate(`/reports/${saveLocalReport(report)}`);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 0, flex: 1, minHeight: 0, overflow: 'hidden' }}>
      {/* ── Header ── */}
      <div style={{ paddingBottom: 16, borderBottom: '1px solid var(--border-subtle)', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
            {view !== 'upload' && (
              <button
                onClick={clearJob}
                style={{
                  marginTop: 2, padding: 6, borderRadius: 8, background: 'var(--bg-card)',
                  border: '1px solid var(--border-default)', color: 'var(--text-secondary)',
                  cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center'
                }}
                title="Back to Upload"
              >
                <ArrowLeft size={16} />
              </button>
            )}
            <div>
              <h1 style={{ fontSize: 22, fontWeight: 800, color: 'var(--text-primary)', letterSpacing: '-0.5px', marginBottom: 4 }}>
                Historical PCAP Analysis
              </h1>
              <p style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                Upload a PCAP capture for offline traffic analysis and activity timeline reconstruction.
              </p>
            </div>
          </div>
          {view !== 'upload' && (
            <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
              {currentJobId && (
                <div style={{ fontSize: 11, fontFamily: 'var(--font-mono)', fontWeight: 700, color: 'var(--primary)', background: 'rgba(99,102,241,0.08)', padding: '5px 12px', borderRadius: 999, border: '1px solid rgba(99,102,241,0.2)', display: 'flex', alignItems: 'center' }}>
                  {currentJobId}
                </div>
              )}
              {isDemo && <DemoBadge />}
              {view === 'result' && (
                <>
                  <button
                    id="generate-historical-report-btn"
                    onClick={handleGenerateReport}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 6,
                      fontSize: 12, fontWeight: 700, padding: '7px 16px', borderRadius: 8,
                      background: 'var(--primary)', color: 'white', border: 'none', cursor: 'pointer',
                    }}
                  >
                    <FileText size={12} /> Generate Report
                  </button>
                  <button
                    onClick={clearJob}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 6,
                      fontSize: 12, fontWeight: 600, padding: '7px 16px', borderRadius: 8,
                      background: 'var(--bg-card)', color: 'var(--text-primary)',
                      border: '1px solid var(--border-default)', cursor: 'pointer',
                      transition: 'all 0.15s', boxShadow: 'var(--shadow-sm)'
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-workspace)'}
                    onMouseLeave={(e) => e.currentTarget.style.background = 'var(--bg-card)'}
                  >
                    <RefreshCw size={12} /> New Analysis
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Content ── */}
      <div style={{ flex: 1, paddingTop: 20, overflowY: 'auto' }}>
        {view === 'upload' && <UploadView onUpload={uploadPcap} onDemo={loadDemoJob} />}
        {view === 'processing' && <ProcessingView progress={progress} stage={currentStage} packets={packetsProcessed} flows={flowsDetected} jobId={currentJobId} />}
        {view === 'error' && <ErrorView error={error} onReset={clearJob} />}
        {view === 'result' && result && <ResultView result={result} jobId={currentJobId} filename={jobMeta?.filename ?? ''} isDemo={isDemo} integrity={integrity} />}
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// UPLOAD VIEW
// ═══════════════════════════════════════════════════════════════════════════

function UploadView({ onUpload, onDemo }: { onUpload: (f: File) => void; onDemo: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  function validateFile(file: File): string | null {
    const ext = file.name.toLowerCase().split('.').pop();
    if (!['pcap', 'pcapng', 'cap', 'gz', 'dmp', 'zip'].includes(ext ?? ''))
      return `Unsupported format: .${ext}. Accepted: .pcap, .pcapng, .cap, .gz, .dmp, .zip`;
    if (file.size === 0) return 'File is empty.';
    if (file.size > 300 * 1024 * 1024) return 'File too large (max 300 MB).';
    return null;
  }

  function handleFiles(files: FileList | null) {
    if (!files?.length) return;
    const file = files[0];
    const err = validateFile(file);
    setFileError(err);
    setSelectedFile(err ? null : file);
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    handleFiles(e.dataTransfer.files);
  }

  return (
    <div style={{ maxWidth: 620, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Drop zone */}
      <div
        onClick={() => inputRef.current?.click()}
        onDragOver={e => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        style={{
          border: `2px dashed ${dragOver ? 'var(--primary)' : selectedFile ? 'var(--color-live)' : 'var(--border-default)'}`,
          borderRadius: 16, padding: '48px 32px', textAlign: 'center', cursor: 'pointer',
          background: dragOver ? 'rgba(99,102,241,0.04)' : selectedFile ? 'rgba(16,185,129,0.02)' : 'var(--bg-card)',
          transition: 'all 0.2s ease',
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".pcap,.pcapng,.cap,.gz,.dmp,.zip"
          style={{ display: 'none' }}
          onChange={e => handleFiles(e.target.files)}
        />
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
          {selectedFile ? <CheckCircle2 size={38} color="var(--color-live)" /> : <UploadCloud size={38} color="var(--primary)" />}
        </div>
        {selectedFile ? (
          <>
            <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-live)', marginBottom: 4 }}>{selectedFile.name}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{formatBytes(selectedFile.size)}</div>
          </>
        ) : (
          <>
            <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 6 }}>
              Drop a PCAP file here or click to browse
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Supported: .pcap, .pcapng, .cap, .gz, .dmp, .zip · Max 300 MB</div>
          </>
        )}
      </div>

      {fileError && (
        <div style={{ background: '#fee2e2', border: '1px solid #fca5a5', borderRadius: 10, padding: '10px 14px', fontSize: 12, color: '#b91c1c', display: 'flex', gap: 8, alignItems: 'center' }}>
          <AlertTriangle size={14} /> {fileError}
        </div>
      )}

      {/* Actions */}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <button
          onClick={() => selectedFile && onUpload(selectedFile)}
          disabled={!selectedFile || !!fileError}
          style={{
            flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            padding: '12px 20px', borderRadius: 10, fontSize: 14, fontWeight: 700, border: 'none',
            background: selectedFile && !fileError ? 'var(--primary)' : 'var(--border-default)',
            color: selectedFile && !fileError ? 'white' : 'var(--text-muted)',
            cursor: selectedFile && !fileError ? 'pointer' : 'not-allowed',
            transition: 'all 0.15s',
          }}
        >
          <Upload size={15} /> Analyze PCAP
        </button>
        <button
          onClick={onDemo}
          style={{
            flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            padding: '12px 20px', borderRadius: 10, fontSize: 14, fontWeight: 700,
            background: 'linear-gradient(135deg, rgba(99,102,241,0.08), rgba(6,182,212,0.08))',
            border: '1.5px solid rgba(99,102,241,0.3)', color: 'var(--primary)', cursor: 'pointer',
            transition: 'all 0.15s',
          }}
        >
          <Play size={15} /> Load Demo PCAP
        </button>
      </div>

      {/* Info box */}
      <div style={{ background: 'rgba(99,102,241,0.04)', border: '1px solid rgba(99,102,241,0.15)', borderRadius: 12, padding: '14px 16px', fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6 }}>
        <div style={{ fontWeight: 700, color: 'var(--primary)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
          <Info size={12} /> About Historical Analysis
        </div>
        Uploaded PCAP files are processed in an isolated job — completely separate from the live monitoring workflow.
        Analysis extracts flows, computes temporal features, and applies lightweight heuristics to detect suspicious patterns.
        <br /><br />
        <strong>"Load Demo PCAP"</strong> generates a synthetic dataset to demonstrate the full analysis workflow without requiring a real capture.
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 6 }}>
          <AlertTriangle size={12} color="var(--color-warning)" /> All demo data is clearly labeled as simulated.
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// PROCESSING VIEW
// ═══════════════════════════════════════════════════════════════════════════

function ProcessingView({ progress, stage, packets, flows, jobId }: {
  progress: number; stage: string; packets: number; flows: number; jobId: string | null;
}) {
  const stageLabel = STAGE_LABELS[stage] ?? `${stage}…`;
  const stageIcon = STAGE_ICONS[stage] ?? <Settings size={18} />;

  return (
    <div style={{ maxWidth: 560, margin: '40px auto', display: 'flex', flexDirection: 'column', gap: 24, alignItems: 'center', textAlign: 'center' }}>
      {/* Animated ring */}
      <div style={{ position: 'relative', width: 100, height: 100 }}>
        <svg width="100" height="100" style={{ transform: 'rotate(-90deg)' }}>
          <circle cx="50" cy="50" r="42" fill="none" stroke="var(--border-subtle)" strokeWidth="8" />
          <circle
            cx="50" cy="50" r="42" fill="none"
            stroke="var(--primary)" strokeWidth="8"
            strokeDasharray={`${(progress / 100) * 263.9} 263.9`}
            strokeLinecap="round"
            style={{ transition: 'stroke-dasharray 0.5s ease' }}
          />
        </svg>
        <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
          <span style={{ fontSize: 18, fontWeight: 900, color: 'var(--primary)' }}>{Math.round(progress)}%</span>
        </div>
      </div>

      <div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 18, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 6 }}>
          <span style={{ color: 'var(--primary)', display: 'inline-flex' }}>{stageIcon}</span>
          <span>{stageLabel}</span>
        </div>
        {jobId && <div style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>{jobId}</div>}
      </div>

      {/* Progress bar */}
      <div style={{ width: '100%', background: 'var(--border-subtle)', borderRadius: 999, height: 6, overflow: 'hidden' }}>
        <div style={{
          height: '100%', borderRadius: 999,
          background: 'linear-gradient(90deg, var(--primary), var(--secondary))',
          width: `${progress}%`, transition: 'width 0.4s ease',
        }} />
      </div>

      {/* Stats */}
      <div style={{ display: 'flex', gap: 24 }}>
        <div style={statBoxStyle}>
          <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--primary)' }}>{packets.toLocaleString()}</div>
          <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>Packets</div>
        </div>
        <div style={statBoxStyle}>
          <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--secondary)' }}>{flows.toLocaleString()}</div>
          <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>Flows</div>
        </div>
      </div>

      {/* Processing runs in an isolated historical job; live monitoring is unaffected. */}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// ERROR VIEW
// ═══════════════════════════════════════════════════════════════════════════

function ErrorView({ error, onReset }: { error: string | null; onReset: () => void }) {
  return (
    <div style={{ maxWidth: 520, margin: '48px auto', textAlign: 'center' }}>
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}>
        <AlertCircle size={44} color="var(--color-critical)" />
      </div>
      <h2 style={{ fontSize: 18, fontWeight: 700, color: 'var(--color-critical)', marginBottom: 10 }}>Analysis Failed</h2>
      <div style={{ background: '#fee2e2', border: '1px solid #fca5a5', borderRadius: 12, padding: '14px 18px', fontSize: 12, color: '#b91c1c', marginBottom: 20, textAlign: 'left', lineHeight: 1.6 }}>
        {error ?? 'An unknown error occurred during processing.'}
      </div>
      {/* The error is shown exactly as reported; a failed real PCAP parse is never replaced by fake results. Only "Load Demo PCAP" uses synthetic data. */}
      <button onClick={onReset} style={{ ...ghostBtnStyle, fontSize: 13, padding: '10px 24px' }}>
        <RefreshCw size={13} /> Try Again
      </button>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// RESULT VIEW
// Ordered for an incident responder: A summary → B grouped activities (C deep inspection on click)
// → who is involved → D major events → E relationships → F evidence (capture details + hash integrity).
// Normal traffic is summarised statistically instead of being listed.
// ═══════════════════════════════════════════════════════════════════════════

type ResultTab = 'overview' | 'activities' | 'entities' | 'timeline' | 'relationships' | 'evidence';

function ResultView({ result, jobId, filename, isDemo, integrity }: {
  result: HistoricalResult; jobId: string | null; filename: string; isDemo: boolean; integrity: EvidenceIntegrity | null;
}) {
  const activities = useMemo(() => significantActivities(groupHistoricalEvents(result.suspicious_events)), [result]);
  const { entities } = useMemo(() => deriveRiskEntities(activities), [activities]);
  const stageMap = useMemo(() => toStageMapItems(buildStageMap(activities)), [activities]);
  const assets = useMemo(() => affectedAssets(activities), [activities]);
  const actions = useMemo(() => recommendedActions(activities, 6), [activities]);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [tab, setTab] = useState<ResultTab>('overview');
  const [entityIp, setEntityIp] = useState<string | null>(null);
  const [_highlight, setHighlight] = useState<{ id: string; key: string | number } | null>(null);
  const inspected = inspectId ? activities.find(a => a.id === inspectId) ?? null : null;

  // Deep link (?focus=HACT-0003) from alerts, timelines or reports → exact activity row + inspector
  const focus = useFocusParam();
  const [handledFocus, setHandledFocus] = useState<string | null>(null);
  if (focus && focus.key !== handledFocus && activities.some(a => a.id === focus.id)) {
    setHandledFocus(focus.key);
    setTab('entities');
    setHighlight(focus);
    setInspectId(focus.id);
  }

  // KPI "Indicators" → overview tab, then scroll once the section is mounted
  const [scrollReq, setScrollReq] = useState(0);
  useEffect(() => {
    if (!scrollReq) return;
    document.getElementById(INDICATORS_SECTION_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [scrollReq]);

  const mostSevere = activities.reduce<GroupedActivity | null>(
    (w, a) => (!w || SEVERITY_RANK[a.severity] > SEVERITY_RANK[w.severity] ? a : w), null);

  function locate(id: string) {
    setTab('entities');
    setHighlight({ id, key: Date.now() });
  }

  const worst = activities.reduce<AlertSeverity | null>((w, a) => (!w || SEVERITY_RANK[a.severity] > SEVERITY_RANK[w] ? a.severity : w), null);
  const highRisk = entities.filter(e => e.riskLevel === 'High').length;
  const steps = nextSteps(activities);
  const protoTotal = result.protocol_distribution.reduce((sum, pr) => sum + pr.count, 0) || 1;
  const suspiciousRels = useMemo(() => result.entity_relationships.filter(r => r.is_suspicious), [result]);
  const suspiciousPairs = suspiciousRels.length;
  const selectedEntity = entityIp ?? entities[0]?.ip ?? null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingBottom: 32 }}>
      {isDemo && (
        <div style={{ background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.3)', borderRadius: 10, padding: '8px 14px', fontSize: 12, color: '#92400e', display: 'flex', alignItems: 'center', gap: 8 }}>
          <AlertTriangle size={13} /> Built-in demo capture — packets are synthetic, not real network traffic.
        </div>
      )}

      {/* Always visible: headline figures + where the attack is in the kill chain */}
      <div data-tour="hist-kpis" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
        <HistKpi label="Indicators of Compromise Found" value={result.suspicious_events.length.toString()} icon={<ShieldAlert size={16} />}
          color={result.suspicious_events.length ? 'var(--color-warning)' : 'var(--color-live)'} sub={`grouped into ${activities.length} activit${activities.length === 1 ? 'y' : 'ies'}`}
          title="Show the indicators found in this capture"
          onClick={() => { setTab('overview'); setScrollReq(n => n + 1); }} />
        <HistKpi label="Highest Severity" value={worst ?? 'None'} icon={<AlertTriangle size={16} />}
          color={worst ? SEVERITY_STYLE[worst].color : 'var(--color-live)'} sub={`${activities.filter(a => a.severity === 'CRITICAL' || a.severity === 'HIGH').length} high / critical`}
          title={mostSevere ? `Open the most severe activity: ${mostSevere.label}` : 'No activity to open'}
          onClick={mostSevere ? () => setInspectId(mostSevere.id) : undefined} />
        <HistKpi label="Affected Assets" value={assets.length.toString()} icon={<Users size={16} />}
          color="var(--primary)" sub={`${entities.length} suspicious entities · ${highRisk} high risk`}
          title="Show affected assets and entities"
          onClick={() => setTab('entities')} />
      </div>
      <div data-tour="stage-map" style={{ background: 'var(--bg-card)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-default)', padding: '12px 14px' }}>
        <div style={{ ...subHeading, marginBottom: 8 }}>Attack stage map</div>
        <StageMap items={stageMap} onSelectActivity={id => setInspectId(id)} compact />
      </div>

      <div style={{ background: 'var(--bg-card)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-default)', boxShadow: 'var(--shadow-sm)', overflow: 'hidden' }}>
        <div style={{ padding: '0 14px' }}>
          <Tabs<ResultTab>
            tourId="hist-tabs"
            active={tab}
            onChange={setTab}
            tabs={[
              { id: 'overview', label: 'Overview' },
              { id: 'entities', label: 'Entities & Activities', count: entities.length },
              { id: 'timeline', label: 'Timeline' },
              { id: 'relationships', label: 'Relationships', count: suspiciousPairs },
              { id: 'evidence', label: 'Evidence' },
            ]}
          />
        </div>

        <div style={{ padding: '14px 18px' }}>
          {tab === 'overview' && (
            activities.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <CheckCircle2 size={16} color="#059669" /> No suspicious activity was detected in this capture.
              </div>
            ) : (
              <HistoricalOverview
                activities={activities}
                events={result.suspicious_events}
                entities={entities}
                assets={assets}
                actions={actions}
                steps={steps}
                onInspect={id => setInspectId(id)}
                onSelectEntity={ip => { setEntityIp(ip); setTab('entities'); }}
              />
            )
          )}

          {tab === 'entities' && (
            <div style={{ height: 500 }}>
              <EntityRiskTable
                entities={entities}
                selectedIp={selectedEntity}
                onSelect={ip => {
                  setEntityIp(ip);
                  const act = activities.find(a => a.sources.includes(ip) || a.targets.includes(ip));
                  if (act) setInspectId(act.id);
                }}
              />
            </div>
          )}

          {tab === 'timeline' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 18 }}>
              <ActivityTimeline activities={activities} onSelect={a => setInspectId(a.id)} onLocate={a => locate(a.id)} maxHeight={420}
                emptyText="No major suspicious events in this capture." />
              <div>
                <div style={subHeading}>Traffic volume per {result.window_seconds}s window</div>
                <TrafficTimelineChart
                  windows={result.temporal_windows}
                  events={result.suspicious_events}
                  onClick={(ts) => {
                    const windowEnd = ts + result.window_seconds;
                    const clickedActivity = activities.find(a =>
                      a.milestones.some(m => m.ts >= ts && m.ts <= windowEnd)
                    );
                    if (clickedActivity) {
                      setInspectId(clickedActivity.id);
                    }
                  }}
                />
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 6, lineHeight: 1.6 }}>
                  Normal traffic: {result.packet_count.toLocaleString()} packets over {result.temporal_windows.length} windows ·
                  protocol mix {result.protocol_distribution.map(pr => `${pr.protocol} ${Math.round((pr.count / protoTotal) * 100)}%`).join(', ')} ·
                  top talkers {result.top_src_ips.slice(0, 3).map(x => x.ip).join(', ')}
                </div>
              </div>
            </div>
          )}

          {tab === 'relationships' && (
            <div style={{ height: 440, borderRadius: 12, overflow: 'hidden', border: '1px solid var(--border-subtle)' }}>
              <ReactFlowProvider>
                <HistoricalNetworkGraph relationships={suspiciousRels} />
              </ReactFlowProvider>
            </div>
          )}

          {tab === 'evidence' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={subHeading}>Capture / source</div>
                {([
                  ['Capture file', filename || '—'],
                  ['Analysis ID', jobId ?? '—'],
                  ['Capture period', `${tsToTime(result.start_timestamp)} — ${tsToTime(result.end_timestamp)}`],
                  ['Duration', formatDuration(result.duration_seconds)],
                  ['Analysis window', `${result.window_seconds}s`],
                  ...(integrity ? [
                    ['File size', formatBytes(integrity.file_size)],
                    ['Uploaded', tsToDateTime(integrity.upload_timestamp)],
                    ['Processing completed', tsToDateTime(integrity.processing_completed)],
                  ] as const : []),
                ] as const).map(([k, v]) => (
                  <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 12, padding: '5px 0', borderBottom: '1px solid var(--border-subtle)' }}>
                    <span style={{ color: 'var(--text-muted)' }}>{k}</span>
                    <span style={{ fontWeight: 700, color: 'var(--text-primary)', fontFamily: 'var(--font-mono)', textAlign: 'right', wordBreak: 'break-all' }}>{v}</span>
                  </div>
                ))}
              </div>
              <EvidenceHashBlock integrity={integrity} />
            </div>
          )}
        </div>
      </div>

      {/* Historical activities group detector indicators; per-indicator packet bytes and payloads are not part of the analysis result. */}
      {inspected && (
        <ActivityInspector
          activity={inspected}
          relationships={result.entity_relationships}
          onClose={() => setInspectId(null)}
        />
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// CHARTS & DATA COMPONENTS
// ═══════════════════════════════════════════════════════════════════════════

function TrafficTimelineChart({ windows, events, onClick }: { windows: TemporalWindow[]; events: SuspiciousEvent[]; onClick?: (ts: number) => void }) {
  const data = windows.map(w => ({
    ts: w.window_start,
    t: tsToTime(w.window_start),
    packets: w.packet_count,
    flows: w.flow_count,
    suspicious: events.filter(e => e.timestamp >= w.window_start && e.timestamp < w.window_end).length,
  }));

  return (
    <ResponsiveContainer width="100%" height={180}>
      {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
      <AreaChart data={data} margin={{ top: 5, right: 10, left: 0, bottom: 0 }} onClick={(e: any) => {
        if (e && e.activePayload && e.activePayload.length > 0 && onClick) {
          onClick(e.activePayload[0].payload.ts);
        }
      }} style={{ cursor: onClick ? 'pointer' : 'default' }}>
        <defs>
          <linearGradient id="grad-pkt" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#6366f1" stopOpacity={0.3} />
            <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
          </linearGradient>
          <linearGradient id="grad-flow" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.3} />
            <stop offset="95%" stopColor="#06b6d4" stopOpacity={0} />
          </linearGradient>
        </defs>
        <XAxis dataKey="t" tick={{ fontSize: 10, fill: 'var(--text-muted)' }} />
        <YAxis tick={{ fontSize: 10, fill: 'var(--text-muted)' }} width={35} />
        <Tooltip
          contentStyle={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)', borderRadius: 8, fontSize: 11 }}
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          formatter={((value: unknown, name: unknown) => [value ?? 0, name === 'packets' ? 'Packets' : name === 'flows' ? 'Flows' : 'Suspicious indicators']) as any}
        />
        <Area type="monotone" dataKey="packets" stroke="#6366f1" fill="url(#grad-pkt)" strokeWidth={2} name="packets" />
        <Area type="monotone" dataKey="flows" stroke="#06b6d4" fill="url(#grad-flow)" strokeWidth={2} name="flows" />
        <Area type="monotone" dataKey="suspicious" stroke="#f97316" fill="none" strokeWidth={2} strokeDasharray="4 2" name="suspicious" />
        <Legend formatter={v => v === 'packets' ? 'Packets' : v === 'flows' ? 'Flows' : 'Suspicious indicators'} wrapperStyle={{ fontSize: 11 }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

function EntityRiskTable({ entities, selectedIp, onSelect }: { entities: DashboardEntity[]; selectedIp: string | null; onSelect: (ip: string) => void }) {
  const [search, setSearch] = useState('');

  if (entities.length === 0) {
    return <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 12, padding: '20px 0' }}>No suspicious entities detected.</div>;
  }

  const filtered = search ? entities.filter(e => e.ip.toLowerCase().includes(search.toLowerCase())) : entities;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div style={{ marginBottom: 10, position: 'relative' }}>
        <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
        <input
          type="text"
          placeholder="Search by IP address..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={{ width: '100%', padding: '6px 12px 6px 30px', fontSize: 12, border: '1px solid var(--border-default)', borderRadius: 4, background: 'var(--bg-workspace)', color: 'var(--text-primary)', outline: 'none' }}
        />
      </div>
      <div style={{ flex: 1, overflowY: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <thead style={{ position: 'sticky', top: 0, zIndex: 1 }}>
            <tr style={{ background: 'var(--bg-workspace)' }}>
              {['Entity', 'Risk', 'Status', 'Activities'].map(c => (
                <th key={c} style={{ padding: '8px 12px', textAlign: 'left', fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map(e => (
              <tr key={e.ip} onClick={() => onSelect(e.ip)} aria-selected={selectedIp === e.ip}
                style={{ borderTop: '1px solid var(--border-subtle)', cursor: 'pointer', background: selectedIp === e.ip ? 'var(--primary-light)' : 'transparent' }}>
                <td style={{ padding: '8px 12px', fontFamily: 'var(--font-mono)', fontWeight: 600, color: 'var(--text-primary)' }}>{e.ip}</td>
                <td style={{ padding: '8px 12px', whiteSpace: 'nowrap' }}>
                  <span style={{ fontWeight: 800, color: e.riskLevel === 'High' ? '#b91c1c' : e.riskLevel === 'Medium' ? '#b45309' : '#047857' }}>{e.riskLevel}</span>
                  <span style={{ marginLeft: 6, fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text-muted)' }}>{e.riskScore}</span>
                </td>
                <td style={{ padding: '8px 12px', color: 'var(--text-secondary)' }}>{e.status}</td>
                <td style={{ padding: '8px 12px', color: 'var(--text-secondary)', fontSize: 11 }}>{e.reasons.join('; ')}</td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={4} style={{ padding: '20px', textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' }}>No IP matches your search.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// UTILITY COMPONENTS
// ═══════════════════════════════════════════════════════════════════════════

const INTEGRITY_STYLE: Record<EvidenceIntegrity['status'], { color: string; bg: string; border: string; icon: React.ReactNode; note: string }> = {
  VERIFIED:    { color: '#059669', bg: '#d1fae5', border: 'rgba(5,150,105,0.35)', icon: <ShieldCheck size={14} />,
                 note: 'SHA-256 computed from the uploaded file on receipt. Re-hash the original capture to confirm it is unchanged.' },
  SIMULATED:   { color: '#d97706', bg: '#fef3c7', border: 'rgba(217,119,6,0.35)', icon: <AlertTriangle size={14} />,
                 note: 'Built-in demo capture: the hash is a labelled placeholder, not a hash of real evidence.' },
  UNAVAILABLE: { color: '#64748b', bg: 'var(--bg-input)', border: 'var(--border-default)', icon: <AlertCircle size={14} />,
                 note: 'No hash was recorded for this capture.' },
};

function tsToDateTime(ts: number | null): string {
  return ts ? new Date(ts * 1000).toLocaleString('en-US', { hour12: false }) : '—';
}

function HistKpi({ label, value, icon, color, sub, title, onClick }: {
  label: string; value: string; icon: React.ReactNode; color: string; sub: string; title?: string; onClick?: () => void;
}) {
  const [hover, setHover] = useState(false);
  const active = !!onClick && hover;
  return (
    <div
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      title={title}
      onClick={onClick}
      onKeyDown={onClick ? e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } } : undefined}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
      style={{
        background: 'var(--bg-workspace)', borderRadius: 'var(--radius-lg)', padding: '14px',
        border: `1px solid ${active ? 'var(--primary)' : 'var(--border-subtle)'}`,
        cursor: onClick ? 'pointer' : 'default', outline: 'none',
        transform: active ? 'translateY(-2px)' : 'none',
        boxShadow: active ? 'var(--shadow-sm)' : 'none',
        transition: 'border-color 0.15s, transform 0.15s, box-shadow 0.15s',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
        <span style={{ color, display: 'flex', alignItems: 'center' }}>{icon}</span>
        <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>{label}</span>
      </div>
      <div style={{ fontSize: 22, fontWeight: 900, color, letterSpacing: '-0.5px', marginBottom: 2 }}>{value}</div>
      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{sub}</div>
    </div>
  );
}

/** SHA-256 of the uploaded capture with its integrity status, shown on the Evidence tab. */
function EvidenceHashBlock({ integrity }: { integrity: EvidenceIntegrity | null }) {
  const [copied, setCopied] = useState(false);
  if (!integrity) {
    return (
      <div>
        <div style={subHeading}>Evidence hash (SHA-256)</div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Hash not available for this capture.</div>
      </div>
    );
  }
  const style = INTEGRITY_STYLE[integrity.status];
  const sha = integrity.sha256;

  function handleCopy() {
    if (!sha) return;
    navigator.clipboard.writeText(sha).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ ...subHeading, marginBottom: 0 }}>Evidence hash (SHA-256)</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 12px', borderRadius: 999, border: `1.5px solid ${style.border}`, background: style.bg, color: style.color, fontWeight: 800, fontSize: 11 }}>
          {style.icon} {integrity.status}
        </span>
        {integrity.is_demo && <span style={{ fontSize: 11, color: '#d97706', fontWeight: 700 }}>Demo placeholder</span>}
      </div>
      <div style={{ background: 'var(--bg-workspace)', border: '1px solid var(--border-default)', borderRadius: 10, padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 10 }}>
        <code style={{ fontSize: 12, fontFamily: 'var(--font-mono)', color: integrity.is_demo ? '#d97706' : 'var(--text-primary)', wordBreak: 'break-all', flex: 1, lineHeight: 1.5 }}>
          {sha ?? 'Hash not available for this capture'}
        </code>
        {sha && (
          <button onClick={handleCopy} title="Copy SHA-256"
            style={{ flexShrink: 0, display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 600, padding: '5px 10px', borderRadius: 8, border: '1px solid var(--border-default)', background: copied ? '#d1fae5' : 'var(--bg-card)', color: copied ? '#059669' : 'var(--text-secondary)', cursor: 'pointer' }}>
            <Copy size={11} /> {copied ? 'Copied!' : 'Copy'}
          </button>
        )}
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.5 }}>{style.note}</div>
    </div>
  );
}

function DemoBadge() {
  return (
    <div style={{ fontSize: 10, fontWeight: 700, padding: '4px 12px', borderRadius: 999, background: 'rgba(245,158,11,0.1)', color: '#92400e', border: '1px solid rgba(245,158,11,0.3)', display: 'flex', alignItems: 'center', gap: 5 }}>
      <AlertTriangle size={11} /> DEMO DATA
    </div>
  );
}

// ── Style constants ──────────────────────────────────────────────────────────

const subHeading: React.CSSProperties = {
  fontSize: 10, fontWeight: 800, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8,
};

const ghostBtnStyle: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 6,
  fontSize: 12, fontWeight: 600, padding: '7px 14px', borderRadius: 8,
  background: 'var(--bg-workspace)', border: '1px solid var(--border-default)',
  color: 'var(--text-secondary)', cursor: 'pointer',
};

const statBoxStyle: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 12,
  border: '1px solid var(--border-default)', padding: '12px 20px',
  textAlign: 'center', minWidth: 120,
};
