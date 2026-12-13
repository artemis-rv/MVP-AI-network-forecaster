// NEXTRACE AI — Attack Path Forecaster Simulator (FORECAST SIMULATION)
import { useState, useEffect, useId, useRef } from 'react';
import { Play, Pause, SkipForward, SkipBack, RotateCcw, ChevronDown, ChevronRight, X, Copy, Check } from 'lucide-react';
import { useSimplifiedSimulatorStore, AttackStep, TopologyNode } from '@/store/simplifiedSimulatorStore';
import { SimplifiedWholeNetworkGraph } from '@/components/simulation/SimplifiedWholeNetworkGraph';
import { MitreMappingView } from '@/components/simulation/MitreMappingView';
import { scoreTone, severityTone, toneColor, toneTint, type RiskTone } from '@/lib/riskTone';
import '@/components/simulation/forecaster.css';

/** The step the decision panel is about: the next predicted one, or the latest confirmed one. */
interface Subject {
  kind: 'candidate' | 'confirmed';
  sourceId: string;
  targetId: string;
  technique: string;
  tactic: string;
  priority: number;
  confidence: number;
  reason: string;
  mitigation: string;
}

export function SimulationPage() {
  const {
    k,
    setK,
    status,
    currentStep,
    attackChain,
    start,
    reset,
    nextStep,
    prevStep,
    toggleAutoPlay,
    isPlaying,
    snapshotNodes,
    snapshotTime,
    candidateEdges,
    compromisedNodes,
    captureSnapshot,
  } = useSimplifiedSimulatorStore();

  const [selectedNode, setSelectedNode] = useState<TopologyNode | null>(null);
  const [activeTab, setActiveTab] = useState<'topology' | 'mitre'>('topology');

  // Immediately ensure topology is initialized on mount
  useEffect(() => {
    if (snapshotNodes.length === 0) {
      captureSnapshot();
    }
  }, [snapshotNodes.length, captureSnapshot]);

  const isIdle = status === 'idle';
  const isCompleted = status === 'completed' || currentStep >= k;
  const bestCandidate = candidateEdges.length > 0 ? candidateEdges[0] : null;
  const latestStep = attackChain.length > 0 ? attackChain[attackChain.length - 1] : null;

  let subject: Subject | null = null;
  if (bestCandidate && (!isCompleted || !latestStep)) {
    subject = { ...bestCandidate, kind: 'candidate', sourceId: bestCandidate.source, targetId: bestCandidate.target };
  } else if (latestStep) {
    subject = { ...latestStep, kind: 'confirmed' };
  }

  // The store says 'running' after Start or a manual step, so "Running" follows auto play instead.
  const statusKey = isIdle ? 'idle' : isCompleted ? 'completed' : isPlaying ? 'running' : status === 'paused' ? 'paused' : 'stepping';
  const statusText = { idle: 'Idle', running: 'Running', paused: 'Paused', stepping: 'Manual stepping', completed: 'Completed' }[statusKey];
  const percent = Math.round((currentStep / k) * 100);

  return (
    <div className="forecaster-sim">
      {/* ── Page Header ── */}
      <header className="fs-header">
        <div>
          <div className="fs-header__row">
            <h1 className="fs-title">Attack Path Forecaster Simulator</h1>
            <span className="fs-badge fs-badge--outline">Forecast simulation</span>
            <span className="fs-badge fs-badge--open">Simulation only</span>
          </div>
          <p className="fs-meta fs-header__help">
            Deterministic forecast, <strong>K={k} steps forward</strong>
            {snapshotTime && (
              <> · Enterprise topology snapshot {snapshotTime} · {snapshotNodes.length} assets · {candidateEdges.length} {isCompleted ? 'paths beyond horizon' : 'active forecast vectors'}</>
            )}
          </p>
        </div>

        <div className="fs-tabs" role="tablist" aria-label="Forecaster view">
          <button type="button" role="tab" className="fs-tab" aria-selected={activeTab === 'topology'} onClick={() => setActiveTab('topology')}>
            Topology
          </button>
          <button type="button" role="tab" className="fs-tab" aria-selected={activeTab === 'mitre'} onClick={() => setActiveTab('mitre')}>
            MITRE ATT&CK
          </button>
        </div>
      </header>

      <div className="fs-layout">
        {/* ── Control rail ── */}
        <aside className="fs-rail" aria-label="Simulation controls">
          <div className="fs-card fs-controls">
            <div className="fs-row">
              <h2 className="fs-label">Simulation</h2>
              <span className={`fs-status fs-status--${statusKey}`} role="status">
                <span className="fs-status__dot" />
                {statusText}
              </span>
            </div>

            {/* K Horizon Slider */}
            <label>
              <span className="fs-row fs-meta">
                <span>Forecast horizon (K steps)</span>
                <span className="fs-item-title">K = {k}</span>
              </span>
              <input
                type="range"
                className="fs-range"
                min={1}
                max={8}
                step={1}
                value={k}
                onChange={e => setK(Number(e.target.value))}
                disabled={!isIdle}
              />
              <span className="fs-row fs-meta">
                <span>1</span>
                <span>4</span>
                <span>8</span>
              </span>
            </label>

            {/* Progress */}
            <div>
              <div className="fs-row fs-meta">
                <span>Progress: step {currentStep} of {k}</span>
                <span>{percent}%</span>
              </div>
              <div className="fs-progress" role="progressbar" aria-label="Simulation progress" aria-valuemin={0} aria-valuemax={k} aria-valuenow={currentStep}>
                <div className="fs-progress__fill" style={{ width: `${(currentStep / k) * 100}%` }} />
              </div>
            </div>

            {/* Step controls */}
            {isIdle ? (
              <button type="button" className="fs-btn fs-btn--primary fs-btn--lg fs-btn--block" onClick={start}>
                <Play size={14} /> Start simulation (K={k})
              </button>
            ) : (
              <div className="fs-steps">
                <button type="button" className="fs-btn fs-btn--primary fs-btn--lg" onClick={nextStep} disabled={isCompleted}>
                  <SkipForward size={14} /> Next step
                </button>
                <button type="button" className="fs-btn" onClick={prevStep} disabled={currentStep === 0}>
                  <SkipBack size={13} /> Previous
                </button>
                <button type="button" className="fs-btn" onClick={toggleAutoPlay}>
                  {isPlaying ? <Pause size={13} /> : <Play size={13} />}
                  {isPlaying ? 'Pause' : 'Auto play'}
                </button>
                <button type="button" className="fs-btn" style={{ gridColumn: '1 / -1' }} onClick={reset}>
                  <RotateCcw size={13} /> Reset
                </button>
              </div>
            )}
          </div>

          <div className="fs-card fs-metrics">
            <Metric label="Step" value={currentStep} unit={`/ ${k}`} />
            <Metric label="Compromised assets" value={compromisedNodes.size} />
            <Metric label={isCompleted ? 'Paths beyond horizon' : 'Forecast vectors'} value={candidateEdges.length} />
            <Metric label="Horizon (K)" value={k} />
          </div>

          {attackChain.length > 0 && (
            <Disclosure title={`Confirmed attack chain (${attackChain.length})`}>
              <ol className="fs-chain">
                {attackChain.map(step => (
                  <ChainItem key={step.step} step={step} nodes={snapshotNodes} />
                ))}
              </ol>
            </Disclosure>
          )}
        </aside>

        {/* ── Main: active tab, then decision support ── */}
        <div className="fs-main">
          {activeTab === 'topology' ? (
            <SimplifiedWholeNetworkGraph onNodeClick={setSelectedNode} selectedId={selectedNode?.id} />
          ) : (
            <MitreMappingView />
          )}

          {subject && (
            <DecisionSupport
              subject={subject}
              latestStep={latestStep}
              nodes={snapshotNodes}
              k={k}
              currentStep={currentStep}
              isCompleted={isCompleted}
              hasCandidate={!!bestCandidate}
              onInspect={setSelectedNode}
            />
          )}
        </div>
      </div>

      {selectedNode && (
        <NodeInspector
          node={selectedNode}
          compromised={compromisedNodes.has(selectedNode.id)}
          onClose={() => setSelectedNode(null)}
        />
      )}
    </div>
  );
}

// ── Decision support ──

function DecisionSupport({
  subject, latestStep, nodes, k, currentStep, isCompleted, hasCandidate, onInspect,
}: {
  subject: Subject;
  latestStep: AttackStep | null;
  nodes: TopologyNode[];
  k: number;
  currentStep: number;
  isCompleted: boolean;
  hasCandidate: boolean;
  onInspect: (node: TopologyNode) => void;
}) {
  const source = nodes.find(n => n.id === subject.sourceId);
  const target = nodes.find(n => n.id === subject.targetId);
  const sourceName = source?.name ?? subject.sourceId;
  const targetName = target?.name ?? subject.targetId;
  const isCandidate = subject.kind === 'candidate';
  // Candidates can run out before K, so state whichever actually ended the run.
  const note = currentStep >= k
    ? `Simulation completed: reached the maximum forecast horizon (K=${k} steps).`
    : !hasCandidate
      ? `All target paths mapped in current scope (${currentStep} of ${k} steps).`
      : null;
  const latestSource = latestStep ? nodes.find(n => n.id === latestStep.sourceId) : undefined;
  const latestTarget = latestStep ? nodes.find(n => n.id === latestStep.targetId) : undefined;
  const lead = isCandidate
    ? 'Stop the next predicted step'
    : isCompleted
      ? 'Simulation complete. Contain the latest confirmed step'
      : 'No further candidate. Contain the latest confirmed step';

  return (
    <>
      <section className="fs-primary" aria-label="Recommended defensive action"
        style={{ '--subject-tone': toneColor(scoreTone(subject.priority)), '--subject-tint': toneTint(scoreTone(subject.priority)) } as React.CSSProperties}>
        <div className="fs-primary__top">
          <h2 className="fs-label">Recommended defensive action</h2>
          <p className="fs-primary__context">
            {lead}: {sourceName} → <strong>{targetName}</strong>
          </p>
        </div>
        <p className="fs-primary__action">{subject.mitigation}</p>
        <div className="fs-primary__buttons">
          {target && (
            <button type="button" className="fs-btn fs-btn--primary fs-btn--lg" onClick={() => onInspect(target)}>
              Inspect {target.name}
            </button>
          )}
          <CopyButton key={subject.mitigation} text={subject.mitigation} />
          <span className="fs-meta">Simulated guidance. Nothing is executed from this page.</span>
        </div>
      </section>

      <section className="fs-card fs-facts" aria-label="Forecast facts">
        <div>
          <span className="fs-label">{isCandidate ? 'Predicted next target' : 'Latest confirmed target'}</span>
          <span className="fs-item-title">{targetName}</span>
          {target && <span className="fs-meta">{target.ip} · {target.role}</span>}
        </div>
        <div>
          <span className="fs-label">Confidence</span>
          <span className="fs-metric" style={{ color: toneColor(scoreTone(subject.confidence)) }}><AnimatedNumber value={subject.confidence} /><small>%</small></span>
          <span className="fs-meta">Simulated</span>
        </div>
        <div>
          <span className="fs-label">Risk score</span>
          <span className="fs-metric" style={{ color: toneColor(scoreTone(subject.priority)) }}><AnimatedNumber value={subject.priority} /><small>/ 100</small></span>
          <span className="fs-meta">Simulated adversary priority</span>
        </div>
        <div>
          <span className="fs-label">MITRE technique</span>
          <span className="fs-item-title">{subject.technique}</span>
          <span className="fs-meta">Tactic: {subject.tactic}</span>
        </div>
        {note && <div className="fs-meta fs-facts__note">{note}</div>}
      </section>

      <Disclosure title="Why this path">
        {source && target ? (
          <dl className="fs-kv">
            <StepFacts reason={subject.reason} technique={subject.technique} source={source} target={target} />
          </dl>
        ) : (
          <p className="fs-meta">{subject.reason}</p>
        )}

        {isCandidate && latestStep && (
          <div className="fs-subblock">
            <h3 className="fs-label">Latest confirmed step</h3>
            <dl className="fs-kv">
              {latestSource && latestTarget && (
                <StepFacts reason={latestStep.reason} technique={latestStep.technique} source={latestSource} target={latestTarget} />
              )}
              <Kv label="Risk score" value={`${latestStep.priority} / 100`} tone={scoreTone(latestStep.priority)} />
              <Kv label="Mitigation" value={latestStep.mitigation} />
            </dl>
          </div>
        )}
      </Disclosure>
    </>
  );
}

function StepFacts({ reason, technique, source, target }: { reason: string; technique: string; source: TopologyNode; target: TopologyNode }) {
  return (
    <>
      <Kv label="Reason" value={reason} />
      <Kv label="Active attacker compromise" value={`${source.name} (${source.ip})`} />
      <Kv label="Target entity under threat" value={`${target.name} (${target.ip})`} />
      <Kv label="Asset criticality" value={target.observedOnly ? NO_RECORD : target.criticality} tone={target.observedOnly ? undefined : criticalityTone(target.criticality)} />
      <Kv label="MITRE attack vector" value={target.ports ? `${technique} (target ports: ${target.ports})` : technique} />
      <Kv label="Network reachability" value={`Reachable across ${source.zone} to ${target.zone}`} />
      <Kv label="Vulnerability / exposure" value={target.vulnerabilities[0] ?? (target.observedOnly ? 'No vulnerability record for this host' : 'No CVE recorded')} tone={target.vulnerabilities.length > 0 ? 'critical' : undefined} />
    </>
  );
}

function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => setState('idle'), 2500);
    return () => clearTimeout(timer);
  }, [state]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('failed');
    }
  };

  return (
    <button type="button" className="fs-btn fs-btn--lg" onClick={copy} aria-live="polite">
      {state === 'copied' ? <Check size={14} /> : <Copy size={14} />}
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy action text'}
    </button>
  );
}

// ── Node inspector ──

function NodeInspector({ node, compromised, onClose }: { node: TopologyNode; compromised: boolean; onClose: () => void }) {
  const titleId = useId();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fs-backdrop" onClick={onClose}>
      <div className="fs-modal" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={e => e.stopPropagation()}>
        <div className="fs-modal__head">
          <div className="fs-modal__heading">
            <h3 className="fs-item-title" id={titleId}>SOC entity profile: {node.name}</h3>
            <span className="fs-badge fs-badge--outline">Simulation data</span>
          </div>
          <button type="button" className="fs-icon-btn" onClick={onClose} aria-label="Close inspector">
            <X size={16} />
          </button>
        </div>

        <div className="fs-modal__body">
          <dl className="fs-kv">
            <Kv label="Hostname" value={node.name} />
            <Kv label="IP address" value={node.ip} />
            <Kv label="Role / category" value={`${node.role} (${node.category})`} />
            <Kv label="Security zone" value={node.zone} />
            <Kv label="Operating system" value={node.os || NO_RECORD} />
            <Kv label={node.observedOnly ? 'Service ports seen in traffic' : 'Open listening ports'} value={node.ports || NO_RECORD} />
            <Kv label="Criticality" value={node.observedOnly ? NO_RECORD : node.criticality} tone={node.observedOnly ? undefined : criticalityTone(node.criticality)} />
            <Kv label="Compromise status" value={compromised ? 'Compromised by adversary' : 'Normal / monitored'} tone={compromised ? 'critical' : undefined} />
          </dl>

          <div className="fs-subblock" style={{ marginTop: 0 }}>
            <h4 className="fs-label">CVE vulnerabilities</h4>
            {node.vulnerabilities.length > 0 ? (
              <div className="fs-tags">
                {node.vulnerabilities.map(v => (
                  <span key={v} className="fs-badge fs-badge--outline">{v}</span>
                ))}
              </div>
            ) : (
              <p className="fs-meta">{node.observedOnly ? 'No vulnerability record for this host.' : 'No high-severity CVEs recorded'}</p>
            )}
          </div>
        </div>

        <div className="fs-modal__foot">
          <button type="button" className="fs-btn" onClick={onClose} autoFocus>
            Close inspector
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Small pieces ──

function Disclosure({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <div className="fs-card fs-disclosure">
      <button type="button" className="fs-disclosure__toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(v => !v)}>
        <span className="fs-label">{title}</span>
        {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
      </button>
      <div id={bodyId} className={`fs-disclosure__body${open ? ' fs-disclosure__body--open' : ''}`}>
        <div className="fs-disclosure__clip">
          <div className="fs-disclosure__content">{children}</div>
        </div>
      </div>
    </div>
  );
}

function ChainItem({ step, nodes }: { step: AttackStep; nodes: TopologyNode[] }) {
  return (
    <li>
      <span className="fs-chain__num">{step.step}</span>
      <div>
        <div className="fs-item-title">
          {nodes.find(n => n.id === step.sourceId)?.name || step.sourceId}
          {' → '}
          {nodes.find(n => n.id === step.targetId)?.name || step.targetId}
        </div>
        <div className="fs-meta">{step.technique}</div>
      </div>
    </li>
  );
}

function Metric({ label, value, unit }: { label: string; value: number; unit?: string }) {
  return (
    <div>
      <div className="fs-metric">{value}{unit && <small> {unit}</small>}</div>
      <div className="fs-meta">{label}</div>
    </div>
  );
}

// Asset criticality is a level, so it takes the severity colour of the same name.
function criticalityTone(level: TopologyNode['criticality']): RiskTone {
  return severityTone(level);
}

// Live hosts have no asset record: their OS, CVEs and criticality are unknown, not guessed.
const NO_RECORD = 'No record';

function Kv({ label, value, tone }: { label: string; value: string; tone?: RiskTone }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className={tone ? `fs-kv--${tone}` : undefined}>{value}</dd>
    </div>
  );
}

/** Counts to a new confidence / risk value instead of jumping. */
function AnimatedNumber({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const shownRef = useRef(value);

  useEffect(() => {
    const from = shownRef.current;
    if (from === value) return;
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 450;
    const startedAt = performance.now();
    let frame = requestAnimationFrame(function tick(now: number) {
      const t = duration === 0 ? 1 : Math.min(1, Math.max(0, (now - startedAt) / duration));
      shownRef.current = Math.round(from + (value - from) * t);
      setShown(shownRef.current);
      if (t < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [value]);

  return <>{shown}</>;
}
