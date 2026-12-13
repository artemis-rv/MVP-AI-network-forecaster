// NEXTRACE AI — Historical Analysis Page (Step 5)
// Isolated from live monitoring, forecasting, and investigation state.
// No imports from liveStore, forecastStore, or investigationStore. Detector indicators are grouped with
// the same activity engine used for live traffic, so both views and their reports share one vocabulary.

import { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, AlertTriangle, CheckCircle2, Upload, UploadCloud } from 'lucide-react';
import { AnimateIcon } from '@animate-ui/react/icons';
import { ArrowLeft01 } from '@/components/animate-ui/icons/hugeicons/arrow-left-01';
import { Play } from '@/components/animate-ui/icons/hugeicons/play';
import { Refresh } from '@/components/animate-ui/icons/hugeicons/refresh';
import { useHistoricalStore } from '@/store/historicalStore';
import { useFindingsStore } from '@/store/findingsStore';
import type { HistoricalResult, EvidenceIntegrity } from '@/types/historical';
import { groupHistoricalEvents, significantActivities } from '@/lib/activityGrouping';
import { buildHistoricalReport, nextSteps } from '@/lib/reportBuilder';
import { deriveRiskEntities } from '@/utils/entityRisk';
import { ActivityInspector } from '@/components/activity/ActivityInspector';
import { useFocusParam } from '@/hooks/useFocusParam';
import { buildStageMap, affectedAssets, recommendedActions, recommendedActionsFor } from '@/lib/socPlaybook';
import { buildOverviewIndicators, INDICATORS_SECTION_ID } from '@/components/historical/overviewIndicators';
import { DecisionStrip } from '@/components/historical/DecisionStrip';
import { IndicatorsSection } from '@/components/historical/IndicatorsSection';
import { TimelineSection } from '@/components/historical/TimelineSection';
import { RelationshipsSection } from '@/components/historical/RelationshipsSection';
import { EvidencePanel } from '@/components/historical/EvidencePanel';
import { activityRowId, HOSTS_ID } from '@/components/historical/ids';
import { formatBytes } from '@/components/historical/format';
import { mostSevere } from '@/components/historical/eventActivity';
import { usePublishFocus } from '@/store/assistantFocusStore';
import '@/components/historical/historical.css';

// ── Stage labels from current_stage ──────────────────────────────────────────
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

// ═══════════════════════════════════════════════════════════════════════════
// MAIN PAGE COMPONENT
// ═══════════════════════════════════════════════════════════════════════════

export function HistoricalAnalysisPage() {
  const {
    status, progress, packetsProcessed, flowsDetected, currentStage,
    error, result, integrity, isDemo, currentJobId, jobMeta,
    uploadPcap, loadDemoJob, clearJob,
  } = useHistoricalStore();

  const view =
    status === 'idle' ? 'upload' :
      status === 'completed' ? 'result' :
        status === 'failed' ? 'error' : 'processing';

  return (
    <div className="hpa">
      <header className="hpa-header">
        <div className="hpa-heading">
          {(view === 'processing' || view === 'error') && (
            <AnimateIcon animateOnHover asChild>
              <button type="button" className="hpa-btn hpa-btn-icon" onClick={clearJob} title="Back to Upload" aria-label="Back to Upload">
                <ArrowLeft01 size={16} aria-hidden="true" />
              </button>
            </AnimateIcon>
          )}
          <div>
            <h1>Historical PCAP Analysis</h1>
            <div className="hpa-subtitle">
              {view === 'result' ? (
                <>
                  {jobMeta?.filename && <span className="hpa-mono">{jobMeta.filename}</span>}
                  {currentJobId && <span className="hpa-mono">{currentJobId}</span>}
                </>
              ) : <span>Upload a PCAP capture for offline traffic analysis and activity timeline reconstruction.</span>}
              {isDemo && view !== 'upload' && (
                <span className="hpa-demo">
                  <AlertTriangle size={12} aria-hidden /> Demo data: packets are synthetic, not real network traffic
                </span>
              )}
            </div>
          </div>
        </div>
        {view === 'result' && (
          <AnimateIcon animateOnHover asChild>
            <button type="button" className="hpa-btn" onClick={clearJob}>
              <Refresh size={14} aria-hidden="true" /> New Analysis
            </button>
          </AnimateIcon>
        )}
      </header>

      <div className="hpa-scroll">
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
    <div className="hpa-narrow">
      {/* Drop zone */}
      <div
        className="hpa-drop"
        role="button"
        tabIndex={0}
        data-over={dragOver}
        data-ready={!!selectedFile}
        onClick={() => inputRef.current?.click()}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inputRef.current?.click(); } }}
        onDragOver={e => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".pcap,.pcapng,.cap,.gz,.dmp,.zip"
          style={{ display: 'none' }}
          onChange={e => handleFiles(e.target.files)}
        />
        {selectedFile ? <CheckCircle2 size={32} aria-hidden /> : <UploadCloud size={32} aria-hidden />}
        {selectedFile ? (
          <>
            <strong className="hpa-mono">{selectedFile.name}</strong>
            <span className="hpa-2">{formatBytes(selectedFile.size)}</span>
          </>
        ) : (
          <>
            <strong>Drop a PCAP file here or click to browse</strong>
            <span className="hpa-2">Supported: .pcap, .pcapng, .cap, .gz, .dmp, .zip · Max 300 MB</span>
          </>
        )}
      </div>

      {fileError && (
        <div className="hpa-alert" role="alert">
          <AlertTriangle size={14} aria-hidden /> {fileError}
        </div>
      )}

      {/* Actions */}
      <div className="hpa-buttons">
        <button type="button" className="hpa-btn hpa-btn-primary" onClick={() => selectedFile && onUpload(selectedFile)} disabled={!selectedFile || !!fileError}>
          <Upload size={15} aria-hidden /> Analyze PCAP
        </button>
        <AnimateIcon animateOnHover asChild>
          <button type="button" className="hpa-btn" onClick={onDemo}>
            <Play size={15} aria-hidden="true" /> Load Demo PCAP
          </button>
        </AnimateIcon>
      </div>

      <div className="hpa-card hpa-note-box">
        Uploaded PCAP files are processed in an isolated job, separate from the live monitoring workflow.
        Analysis extracts flows, computes temporal features and applies lightweight heuristics to detect suspicious patterns.
        {' '}<strong>Load Demo PCAP</strong> generates a synthetic dataset that shows the workflow without a real capture.
        All demo data is labeled as simulated.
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

  // Processing runs in an isolated historical job; live monitoring is unaffected.
  return (
    <div className="hpa-narrow hpa-center">
      <div role="status">
        <h2 className="hpa-title">{stageLabel}</h2>
        {jobId && <div className="hpa-mono hpa-2">{jobId}</div>}
      </div>
      <div className="hpa-progress" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} aria-label="Analysis progress">
        <div style={{ width: `${progress}%` }} />
      </div>
      <div className="hpa-mono hpa-2">{Math.round(progress)}%</div>
      <div className="hpa-counts">
        <div><strong>{packets.toLocaleString()}</strong><span className="hpa-2">Packets</span></div>
        <div><strong>{flows.toLocaleString()}</strong><span className="hpa-2">Flows</span></div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// ERROR VIEW
// ═══════════════════════════════════════════════════════════════════════════

function ErrorView({ error, onReset }: { error: string | null; onReset: () => void }) {
  // The error is shown exactly as reported; a failed real PCAP parse is never replaced by fake results. Only "Load Demo PCAP" uses synthetic data.
  return (
    <div className="hpa-narrow hpa-center">
      <h2 className="hpa-title">Analysis Failed</h2>
      <div className="hpa-alert" role="alert">
        <AlertCircle size={16} aria-hidden />
        {error ?? 'An unknown error occurred during processing.'}
      </div>
      <AnimateIcon animateOnHover asChild>
        <button type="button" className="hpa-btn" onClick={onReset}>
          <Refresh size={14} aria-hidden="true" /> Try Again
        </button>
      </AnimateIcon>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// RESULT VIEW
// Ordered for an incident responder: decision strip (what to do now) → indicators → timeline →
// relationships → evidence. Normal traffic is summarised statistically instead of being listed.
// ═══════════════════════════════════════════════════════════════════════════

function ResultView({ result, jobId, filename, isDemo, integrity }: {
  result: HistoricalResult; jobId: string | null; filename: string; isDemo: boolean; integrity: EvidenceIntegrity | null;
}) {
  const navigate = useNavigate();
  const { saveLocalReport } = useFindingsStore();
  const activities = useMemo(() => significantActivities(groupHistoricalEvents(result.suspicious_events)), [result]);
  const { entities } = useMemo(() => deriveRiskEntities(activities), [activities]);
  const stages = useMemo(() => buildStageMap(activities), [activities]);
  const assets = useMemo(() => affectedAssets(activities), [activities]);
  const actions = useMemo(() => recommendedActions(activities, Infinity), [activities]);
  const steps = useMemo(() => (activities.length ? nextSteps(activities) : []), [activities]);
  const indicators = useMemo(() => buildOverviewIndicators(result.suspicious_events, activities, entities), [result, activities, entities]);
  const suspiciousRels = useMemo(() => result.entity_relationships.filter(r => r.is_suspicious), [result]);

  const [inspectId, setInspectId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<{ id: string; key: string | number } | null>(null);
  const [jump, setJump] = useState<{ id: string; key: string | number; block: ScrollLogicalPosition } | null>(null);
  const [entityIp, setEntityIp] = useState<string | null>(null);
  const [hostsOpen, setHostsOpen] = useState(false);
  const [hostReveal, setHostReveal] = useState<{ ip: string; key: number } | null>(null);
  const [allIndicators, setAllIndicators] = useState(false);
  usePublishFocus('hostIp', entityIp);
  const inspected = inspectId ? activities.find(a => a.id === inspectId) ?? null : null;

  // Deep link (?focus=HACT-0003) from alerts, timelines or reports → exact activity row + inspector
  const focus = useFocusParam();
  const [handledFocus, setHandledFocus] = useState<string | null>(null);
  if (focus && focus.key !== handledFocus && activities.some(a => a.id === focus.id)) {
    setHandledFocus(focus.key);
    setHighlight(focus);
    setJump({ id: activityRowId(focus.id), key: focus.key, block: 'center' });
    setInspectId(focus.id);
  }

  // Scroll after any panel opened by the same click has finished expanding (350ms).
  useEffect(() => {
    if (!jump) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = setTimeout(() => {
      document.getElementById(jump.id)?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: jump.block });
    }, 380);
    return () => clearTimeout(timer);
  }, [jump]);

  // The narrative, the pinned event and the recommended action all describe the most severe activity.
  const lead = useMemo(() => mostSevere(activities), [activities]);
  const leadAction = useMemo(() => (lead ? recommendedActionsFor(lead)[0] ?? null : null), [lead]);

  const showHost = useCallback((ip: string) => {
    setEntityIp(ip);
    setHostReveal({ ip, key: Date.now() });
    setHostsOpen(true);
    setJump({ id: HOSTS_ID, key: Date.now(), block: 'center' });
  }, []);

  function pickHost(ip: string) {
    setEntityIp(ip);
    const act = activities.find(a => a.sources.includes(ip) || a.targets.includes(ip));
    if (act) setInspectId(act.id);
  }

  function locate(id: string) {
    setHighlight({ id, key: Date.now() });
    setJump({ id: activityRowId(id), key: Date.now(), block: 'center' });
  }

  function showIndicators() {
    setAllIndicators(true);
    setJump({ id: INDICATORS_SECTION_ID, key: Date.now(), block: 'start' });
  }

  /** Saves the incident report locally and returns its route. */
  function createReport(): string | null {
    if (!jobId) return null;
    const report = buildHistoricalReport({
      jobId,
      filename,
      isDemo,
      result,
      activities: groupHistoricalEvents(result.suspicious_events),
      integrity,
    });
    return `/reports/${saveLocalReport(report)}`;
  }

  return (
    <div className="hpa-stack">
      <DecisionStrip
        lead={lead}
        leadAction={leadAction}
        activities={activities}
        actions={actions}
        steps={steps}
        assets={assets}
        stages={stages}
        onInspect={setInspectId}
        onShowIndicators={showIndicators}
        onSelectHost={showHost}
        onCreateReport={createReport}
        onOpenReport={navigate}
      />
      <IndicatorsSection
        indicators={indicators}
        events={result.suspicious_events}
        activities={activities}
        open={allIndicators}
        onOpenChange={setAllIndicators}
        onInspect={setInspectId}
        onSelectHost={showHost}
      />
      <TimelineSection
        result={result}
        activities={activities}
        pinned={lead}
        highlight={highlight}
        onInspect={setInspectId}
        onLocate={locate}
      />
      <RelationshipsSection
        activities={activities}
        entities={entities}
        relationships={suspiciousRels}
        selectedIp={entityIp ?? entities[0]?.ip ?? null}
        reveal={hostReveal}
        hostsOpen={hostsOpen}
        onHostsOpenChange={setHostsOpen}
        onPickHost={pickHost}
        onShowHost={showHost}
        onInspect={setInspectId}
      />
      <EvidencePanel result={result} integrity={integrity} filename={filename} jobId={jobId} resources={indicators.resources} />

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
