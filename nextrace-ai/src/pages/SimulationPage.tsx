// NEXTRACE AI — Attack Path Forecaster Simulator (FORECAST SIMULATION)
import { useState, useEffect, useId, useRef } from 'react';
import { SkipForward, SkipBack } from 'lucide-react';
import { AnimateIcon } from '@animate-ui/react/icons';
import { Root as Tabs, List as TabsList, Trigger as TabsTrigger, Content as TabsContent } from '@animate-ui/react/primitives/radix-ui/tabs';
import { Root as Collapsible, CollapsibleTrigger, CollapsibleContent } from '@animate-ui/react/primitives/radix-ui/collapsible';
import { ArrowDown01 } from '@/components/animate-ui/icons/hugeicons/arrow-down-01';
import { Cancel01 } from '@/components/animate-ui/icons/hugeicons/cancel-01';
import { CheckmarkCircle02 } from '@/components/animate-ui/icons/hugeicons/checkmark-circle-02';
import { Copy01 } from '@/components/animate-ui/icons/hugeicons/copy-01';
import { Pause } from '@/components/animate-ui/icons/hugeicons/pause';
import { Play } from '@/components/animate-ui/icons/hugeicons/play';
import { Refresh } from '@/components/animate-ui/icons/hugeicons/refresh';
import { HoverFacts, HoverInfo } from '@/components/ui/motion/HoverInfo';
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
  const nodeName = (id: string) => snapshotNodes.find(n => n.id === id)?.name ?? id;

  // Hover cards of the summary figures: only those with something behind the number.
  const stepCard = latestStep && (
    <HoverFacts title={`Latest confirmed: ${latestStep.technique}`} rows={[
      ['Path', `${nodeName(latestStep.sourceId)} → ${nodeName(latestStep.targetId)}`],
      ['Tactic', latestStep.tactic],
      ['Time window', latestStep.timeWindow],
    ]} />
  );
  const compromisedCard = compromisedNodes.size > 0 && (
    <HoverFacts title="Compromised assets (simulated)"
      rows={[...compromisedNodes].map((id): [string, string] => [nodeName(id), snapshotNodes.find(n => n.id === id)?.ip ?? ''])} />
  );
  const vectorCard = candidateEdges.length > 0 && (
    <HoverFacts title="Highest priority vectors"
      rows={candidateEdges.slice(0, 5).map((c): [string, string] => [`${nodeName(c.source)} → ${nodeName(c.target)}`, `${c.confidence}%`])}
      hint={candidateEdges.length > 5 ? `Simulated confidence. ${candidateEdges.length - 5} more not listed.` : 'Simulated confidence.'} />
  );

  return (
    <Tabs className="forecaster-sim" value={activeTab} onValueChange={v => setActiveTab(v as 'topology' | 'mitre')}>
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

        <TabsList className="fs-tabs" aria-label="Forecaster view">
          <TabsTrigger value="topology" className="fs-tab">Topology</TabsTrigger>
          <TabsTrigger value="mitre" className="fs-tab">MITRE ATT&CK</TabsTrigger>
        </TabsList>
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
              <AnimateIcon animateOnHover asChild>
                <button type="button" className="fs-btn fs-btn--primary fs-btn--lg fs-btn--block" onClick={start}>
                  <Play size={14} aria-hidden="true" /> Start simulation (K={k})
                </button>
              </AnimateIcon>
            ) : (
              <div className="fs-steps">
                <button type="button" className="fs-btn fs-btn--primary fs-btn--lg" onClick={nextStep} disabled={isCompleted}>
                  <SkipForward size={14} /> Next step
                </button>
                <button type="button" className="fs-btn" onClick={prevStep} disabled={currentStep === 0}>
                  <SkipBack size={13} /> Previous
                </button>
                <AnimateIcon animateOnHover asChild>
                  <button type="button" className="fs-btn" onClick={toggleAutoPlay}>
                    {isPlaying ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
                    {isPlaying ? 'Pause' : 'Auto play'}
                  </button>
                </AnimateIcon>
                <AnimateIcon animateOnHover asChild>
                  <button type="button" className="fs-btn" style={{ gridColumn: '1 / -1' }} onClick={reset}>
                    <Refresh size={13} aria-hidden="true" /> Reset
                  </button>
                </AnimateIcon>
              </div>
            )}
          </div>

          <div className="fs-card fs-metrics">
            <Metric label="Step" value={currentStep} unit={`/ ${k}`} card={stepCard} />
            <Metric label="Compromised assets" value={compromisedNodes.size} card={compromisedCard} />
            <Metric label={isCompleted ? 'Paths beyond horizon' : 'Forecast vectors'} value={candidateEdges.length} card={vectorCard} />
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
          {/* Keyed so only the open view is mounted: the graph is never laid out while hidden. */}
          <TabsContent key={activeTab} value={activeTab} tabIndex={-1}>
            {activeTab === 'topology' ? (
              <SimplifiedWholeNetworkGraph onNodeClick={setSelectedNode} selectedId={selectedNode?.id} />
            ) : (
              <MitreMappingView />
            )}
          </TabsContent>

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
    </Tabs>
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
        {target ? (
          <HoverInfo content={
            <HoverFacts title={target.name} rows={[
              ['Security zone', target.zone],
              ['Category', target.category],
              [target.observedOnly ? 'Ports seen' : 'Open ports', target.ports || NO_RECORD],
              ['Criticality', target.observedOnly ? NO_RECORD : target.criticality],
            ]} />
          }>
            <div tabIndex={0}>
              <span className="fs-label">{isCandidate ? 'Predicted next target' : 'Latest confirmed target'}</span>
              <span className="fs-item-title">{targetName}</span>
              <span className="fs-meta">{target.ip} · {target.role}</span>
            </div>
          </HoverInfo>
        ) : (
          <div>
            <span className="fs-label">{isCandidate ? 'Predicted next target' : 'Latest confirmed target'}</span>
            <span className="fs-item-title">{targetName}</span>
          </div>
        )}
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
    <AnimateIcon animateOnHover asChild>
      <button type="button" className="fs-btn fs-btn--lg" onClick={copy} aria-live="polite">
        {state === 'copied' ? <CheckmarkCircle02 size={14} aria-hidden="true" /> : <Copy01 size={14} aria-hidden="true" />}
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy action text'}
      </button>
    </AnimateIcon>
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
          <AnimateIcon animateOnHover asChild>
            <button type="button" className="fs-icon-btn" onClick={onClose} aria-label="Close inspector">
              <Cancel01 size={16} aria-hidden="true" />
            </button>
          </AnimateIcon>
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
  return (
    <Collapsible className="fs-card fs-disclosure">
      <AnimateIcon animateOnHover asChild>
        <CollapsibleTrigger type="button" className="fs-disclosure__toggle">
          <span className="fs-label">{title}</span>
          <ArrowDown01 className="fs-disclosure__chevron" size={16} aria-hidden="true" />
        </CollapsibleTrigger>
      </AnimateIcon>
      <CollapsibleContent>
        <div className="fs-disclosure__content">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function ChainItem({ step, nodes }: { step: AttackStep; nodes: TopologyNode[] }) {
  return (
    <HoverInfo side="right" content={
      <HoverFacts title={step.technique} rows={[
        ['Tactic', step.tactic],
        ['Confidence', `${step.confidence}%`],
        ['Risk score', `${step.priority} / 100`],
        ['Time window', step.timeWindow],
      ]} hint={`${step.reason} Simulated values.`} />
    }>
      <li tabIndex={0}>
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
    </HoverInfo>
  );
}

function Metric({ label, value, unit, card }: { label: string; value: number; unit?: string; card?: React.ReactNode }) {
  const figure = (
    <div tabIndex={card ? 0 : undefined}>
      <div className="fs-metric">{value}{unit && <small> {unit}</small>}</div>
      <div className="fs-meta">{label}</div>
    </div>
  );
  return card ? <HoverInfo content={card}>{figure}</HoverInfo> : figure;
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
