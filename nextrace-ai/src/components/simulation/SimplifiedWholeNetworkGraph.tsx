import { useMemo, useState, useSyncExternalStore } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  BaseEdge,
  EdgeText,
  getSmoothStepPath,
  type Node,
  type Edge,
  type NodeProps,
  type EdgeProps,
  Handle,
  Position,
  MarkerType,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ShieldAlert, Server, Laptop, Database, Lock, ShieldCheck } from 'lucide-react';
import { useSimplifiedSimulatorStore, TopologyNode } from '@/store/simplifiedSimulatorStore';

type NodeStatus = 'compromised' | 'target' | 'candidate' | 'projected' | 'normal';

const NODE_WIDTH = 224;

// Short viewports get tighter rows and two-line cards (CVE and zone stay in the tooltip and
// inspector), so the graph stays readable while the defensive action stays above the fold.
const ROW_GAP_TALL = 110;
const ROW_GAP_SHORT = 90;
// Topologies with few tiers have room to spare, so the edge label gets its own gap between rows.
const ROW_GAP_SPARSE = 160;
const TALL_QUERY = '(min-height: 960px)';

function subscribeTall(onChange: () => void) {
  const query = window.matchMedia(TALL_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}
const isTallViewport = () => window.matchMedia(TALL_QUERY).matches;

// Fixed top-to-bottom tiers for the default enterprise topology: [x, row].
const FIXED_POSITIONS: Record<string, [number, number]> = {
  '198.51.100.44': [240, 0],  // Attacker
  '10.0.0.1':      [240, 1],  // Gateway
  '10.0.1.10':     [240, 2],  // DMZ Web App
  '10.0.2.15':     [0, 3],    // App Core Server
  '10.0.2.60':     [480, 3],  // HR Workstation
  '10.0.2.55':     [240, 4],  // Admin Workstation
  '10.0.3.20':     [0, 5],    // Production SQL Database
  '10.0.3.5':      [480, 5],  // Domain Controller
};

const CATEGORY_TIER: Record<string, number> = {
  suspicious: 0, external: 0, gateway: 1, server: 2, workstation: 3, internal: 3, database: 4,
};

/** Tiered layout for live topologies that do not match the default one. */
function layoutByCategory(nodes: TopologyNode[], rowGap: number) {
  const tiers: TopologyNode[][] = [[], [], [], [], []];
  nodes.forEach(n => tiers[CATEGORY_TIER[n.category] ?? 3].push(n));

  const positions = new Map<string, { x: number; y: number }>();
  const perRow = 4;
  let row = 0;
  tiers.forEach(tier => {
    for (let i = 0; i < tier.length; i += perRow) {
      const slice = tier.slice(i, i + perRow);
      const offset = ((perRow - slice.length) * (NODE_WIDTH + 24)) / 2;
      slice.forEach((n, col) => positions.set(n.id, { x: offset + col * (NODE_WIDTH + 24), y: row * rowGap }));
      row += 1;
    }
  });
  return positions;
}

function NodeIcon({ node }: { node: TopologyNode }) {
  const props = { size: 15, 'aria-hidden': true } as const;
  if (node.category === 'suspicious') return <ShieldAlert {...props} />;
  if (node.category === 'gateway') return <ShieldCheck {...props} />;
  if (node.category === 'database') return <Database {...props} />;
  if (node.role.includes('Domain Controller') || node.ports.includes('88')) return <Lock {...props} />;
  if (node.category === 'server') return <Server {...props} />;
  return <Laptop {...props} />;
}

function EnterpriseNodeComponent({ data }: NodeProps) {
  const node = data.node as TopologyNode;
  const status = data.status as NodeStatus;
  const isSelected = !!data.isSelected;
  const isSource = node.category === 'suspicious';
  const open = () => (data.onClick as (n: TopologyNode) => void)(node);

  let badge: { label: string; tone: string };
  if (status === 'target') badge = { label: 'Active target', tone: 'critical' };
  else if (status === 'compromised') {
    badge = isSource ? { label: 'Threat source', tone: 'solid' } : { label: 'Compromised', tone: 'critical' };
  } else if (status === 'candidate') badge = { label: 'Next predicted', tone: 'open' };
  else if (status === 'projected') badge = { label: String(data.projectedTag || 'Projected'), tone: 'future' };
  else badge = { label: isSource ? 'Suspicious' : node.criticality || node.role, tone: 'outline' };

  const cve = node.vulnerabilities[0]?.split(' ')[0];
  const meta = [cve, node.zone].filter(Boolean).join(' · ');

  return (
    <div
      className={`fs-node fs-node--${status}${isSource ? ' fs-node--source' : ''}${isSelected ? ' fs-node--selected' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`${node.name}, ${node.ip}, ${badge.label}. Open entity profile`}
      title={`${node.name}\n${node.role}\n${node.zone}${node.vulnerabilities[0] ? `\n${node.vulnerabilities[0]}` : ''}`}
      onClick={open}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      }}
    >
      <Handle id="t-top" type="target" position={Position.Top} />
      <Handle id="t-left" type="target" position={Position.Left} />
      <Handle id="t-right" type="target" position={Position.Right} />
      <Handle id="t-bottom" type="target" position={Position.Bottom} />

      {status === 'candidate' && <span className="fs-node__pulse" aria-hidden="true" />}

      <div className="fs-node__line">
        <NodeIcon node={node} />
        <span className="fs-item-title fs-node__name">{node.name}</span>
      </div>
      <div className="fs-node__line">
        <span className={`fs-badge fs-badge--${badge.tone}`}>{badge.label}</span>
        <span className="fs-mono fs-node__ip">{node.ip}</span>
      </div>
      {!!data.showMeta && <div className="fs-node__meta">{meta}</div>}

      <Handle id="s-top" type="source" position={Position.Top} />
      <Handle id="s-left" type="source" position={Position.Left} />
      <Handle id="s-right" type="source" position={Position.Right} />
      <Handle id="s-bottom" type="source" position={Position.Bottom} />
    </div>
  );
}

/** Smooth-step edge that can carry the thin "forecast in progress" highlight. */
function ForecastEdge({
  id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition,
  style, markerEnd, label, labelStyle, labelBgStyle, data,
}: EdgeProps) {
  // The offset is small so the path does not double back across the short gap between rows.
  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, offset: 10,
  });
  // The label is drawn after the highlight so the moving line never strikes through it.
  return (
    <>
      <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} />
      {data?.highlight ? <path d={path} pathLength={1} className="fs-edge-draw" /> : null}
      {label ? (
        <EdgeText
          x={labelX}
          y={labelY}
          label={label}
          labelStyle={labelStyle}
          labelBgStyle={labelBgStyle}
          labelBgPadding={[6, 3]}
          labelBgBorderRadius={4}
        />
      ) : null}
    </>
  );
}

const nodeTypes = { enterprise: EnterpriseNodeComponent };
const edgeTypes = { forecast: ForecastEdge };
// The zoom floor keeps card text readable; a narrow or short canvas is panned instead.
const fitViewOptions = { padding: 0.02, minZoom: 0.8, maxZoom: 1.1 };

/** Pick the handle pair that matches the relative position of the two cards. */
function handlesFor(from?: { x: number; y: number }, to?: { x: number; y: number }) {
  if (!from || !to) return { sourceHandle: 's-bottom', targetHandle: 't-top' };
  if (Math.abs(to.y - from.y) < 40) {
    return to.x >= from.x
      ? { sourceHandle: 's-right', targetHandle: 't-left' }
      : { sourceHandle: 's-left', targetHandle: 't-right' };
  }
  return to.y > from.y
    ? { sourceHandle: 's-bottom', targetHandle: 't-top' }
    : { sourceHandle: 's-top', targetHandle: 't-bottom' };
}

export function SimplifiedWholeNetworkGraph({
  onNodeClick,
  selectedId,
}: {
  onNodeClick: (node: TopologyNode) => void;
  selectedId?: string | null;
}) {
  const {
    status: simStatus,
    compromisedNodes,
    attackChain,
    candidateEdges,
    projectedPlan,
    snapshotNodes,
    snapshotEdges,
    currentStep
  } = useSimplifiedSimulatorStore();
  const tall = useSyncExternalStore(subscribeTall, isTallViewport);
  const [hoveredEdge, setHoveredEdge] = useState<string | null>(null);

  // A completed run has no next step, even if paths remain beyond the K horizon.
  const openCandidates = useMemo(
    () => (simStatus === 'completed' ? [] : candidateEdges),
    [simStatus, candidateEdges],
  );
  const activeTargetId = attackChain.length > 0 ? attackChain[attackChain.length - 1].targetId : null;
  const bestCandidate = openCandidates.length > 0 ? openCandidates[0] : null;
  const bestCandidateTarget = bestCandidate?.target ?? null;

  const positions = useMemo(() => {
    const fewTiers = new Set(snapshotNodes.map(n => CATEGORY_TIER[n.category] ?? 3)).size <= 3;
    const rowGap = fewTiers ? ROW_GAP_SPARSE : tall ? ROW_GAP_TALL : ROW_GAP_SHORT;
    const allKnown = snapshotNodes.every(n => FIXED_POSITIONS[n.ip]);
    if (!allKnown) return layoutByCategory(snapshotNodes, rowGap);
    return new Map(snapshotNodes.map(n => {
      const [x, row] = FIXED_POSITIONS[n.ip];
      return [n.id, { x, y: row * rowGap }];
    }));
  }, [snapshotNodes, tall]);

  const nodes: Node[] = useMemo(() => {
    return snapshotNodes.map((node) => {
      let status: NodeStatus = 'normal';
      let projectedTag = '';

      if (node.id === activeTargetId && currentStep > 0) {
        status = 'target';
      } else if (compromisedNodes.has(node.id)) {
        status = 'compromised';
      } else if (node.id === bestCandidateTarget) {
        status = 'candidate';
      } else {
        // Check if node is part of future projected plan
        const futureStep = projectedPlan.find(p => p.targetId === node.id && p.status === 'projected');
        if (futureStep) {
          status = 'projected';
          projectedTag = `Projected K+${futureStep.step}`;
        }
      }

      return {
        id: node.id,
        type: 'enterprise',
        position: positions.get(node.id) ?? { x: 0, y: 0 },
        // Cards sit above every link, so a highlighted path never runs across a host's text
        zIndex: 5,
        ariaRole: 'group' as const,
        focusable: false,
        data: {
          node,
          status,
          projectedTag,
          showMeta: tall,
          isSelected: node.id === selectedId,
          onClick: onNodeClick
        },
      };
    });
  }, [snapshotNodes, positions, compromisedNodes, activeTargetId, bestCandidateTarget, projectedPlan, currentStep, selectedId, onNodeClick, tall]);

  const edges: Edge[] = useMemo(() => {
    const samePair = (a: string, b: string, c: string, d: string) => (a === c && b === d) || (a === d && b === c);

    return snapshotEdges.map(edge => {
      // Chain steps are confirmed, and so is an observed attack link between compromised assets
      // (the step-0 entry skips the gateway, so it matches no single link).
      const step = attackChain.find(s => samePair(s.sourceId, s.targetId, edge.source, edge.target));
      const observed = edge.isObservedAttack && compromisedNodes.has(edge.source) && compromisedNodes.has(edge.target);
      const confirmed = step ?? (observed ? { sourceId: edge.source, targetId: edge.target } : undefined);
      const candidate = openCandidates.find(c => samePair(c.source, c.target, edge.source, edge.target));
      const projected = !confirmed && !candidate
        ? projectedPlan.find(p => p.status === 'projected' && samePair(p.sourceId, p.targetId, edge.source, edge.target))
        : undefined;
      const isActiveForecast = !confirmed && !!candidate && !!bestCandidate &&
        samePair(bestCandidate.source, bestCandidate.target, edge.source, edge.target);

      // Attack edges point the way the attack moves, which can be against the link direction.
      let source = edge.source;
      let target = edge.target;
      if (confirmed) { source = confirmed.sourceId; target = confirmed.targetId; }
      else if (candidate) { source = candidate.source; target = candidate.target; }
      else if (projected) { source = projected.sourceId; target = projected.targetId; }

      let color = 'var(--fs-baseline)';
      let width = 1.5;
      let strokeDasharray: string | undefined;
      let label = edge.protocol;
      let labelFill = 'var(--fs-text-secondary)';
      let labelBorder = 'var(--fs-border-subtle)';
      let zIndex = 0;

      if (confirmed) {
        color = 'var(--fs-critical)';
        width = 3.5;
        label = `Compromised (${edge.protocol})`;
        labelFill = 'var(--fs-text-primary)';
        labelBorder = color;
        zIndex = 2;
      } else if (candidate) {
        color = 'var(--fs-open)';
        width = isActiveForecast ? 3 : 1.75;
        strokeDasharray = '8 5';
        label = `${isActiveForecast ? 'Next step' : 'Candidate'}: ${candidate.techniqueId} · risk ${candidate.priority}`;
        labelFill = 'var(--fs-text-primary)';
        labelBorder = color;
        zIndex = isActiveForecast ? 3 : 1;
      } else if (projected) {
        color = 'var(--fs-future)';
        width = 2;
        strokeDasharray = '3 5';
        label = 'Projected vector';
        labelFill = 'var(--fs-text-primary)';
        labelBorder = color;
      }

      return {
        id: edge.id,
        source,
        target,
        ...handlesFor(positions.get(source), positions.get(target)),
        type: 'forecast',
        zIndex,
        data: { highlight: isActiveForecast && simStatus === 'running', primary: isActiveForecast },
        style: { stroke: color, strokeWidth: width, strokeDasharray },
        markerEnd: confirmed || candidate
          ? { type: MarkerType.ArrowClosed, color, width: 14, height: 14, markerUnits: 'userSpaceOnUse' }
          : undefined,
        label,
        labelStyle: { fill: labelFill, fontWeight: 550, fontSize: 11.5 },
        labelBgStyle: { fill: 'var(--fs-bg-card)', stroke: labelBorder, strokeWidth: 1 },
      };
    });
  }, [snapshotEdges, positions, compromisedNodes, attackChain, openCandidates, bestCandidate, projectedPlan, simStatus]);

  // Only the next step is labelled, so labels never stack on each other or on the cards.
  // Every other link shows its label on hover; the legend explains the line styles.
  const labelledEdges = useMemo(
    () => edges.map(e => (
      e.data?.primary || e.id === hoveredEdge ? { ...e, zIndex: e.id === hoveredEdge ? 4 : e.zIndex } : { ...e, label: undefined }
    )),
    [edges, hoveredEdge],
  );

  return (
    <section className="fs-card fs-graph" aria-label="Network topology">
      <ul className="fs-legend fs-meta">
        <li><span className="fs-swatch fs-swatch--confirmed" />Confirmed</li>
        <li><span className="fs-swatch fs-swatch--candidate" />Candidate next step</li>
        <li><span className="fs-swatch fs-swatch--projected" />Projected</li>
        <li><span className="fs-swatch fs-swatch--baseline" />Baseline</li>
      </ul>
      <div className="fs-graph__canvas">
        <ReactFlow
          key={tall ? 'tall' : 'short'}
          nodes={nodes}
          edges={labelledEdges}
          onEdgeMouseEnter={(_, edge) => setHoveredEdge(edge.id)}
          onEdgeMouseLeave={() => setHoveredEdge(null)}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          fitView
          fitViewOptions={fitViewOptions}
          minZoom={0.3}
          proOptions={{ hideAttribution: true }}
          nodesDraggable={true}
          elementsSelectable={true}
        >
          <Background gap={20} size={1} color="var(--fs-border-strong)" />
          <Controls showInteractive={false} position="bottom-right" fitViewOptions={fitViewOptions} />
        </ReactFlow>
      </div>
    </section>
  );
}
