// NEXTRACE AI — Attack Path Forecaster network graph, drawn like the Attack Prediction entity graph's 2D
// view: dark canvas, the shared host symbols (lib/entitySymbols.ts), straight links with the same colours,
// mono labels under each host. The simulator's state is mapped onto those symbols in forecastGraphModel.ts.

import { useMemo, useState, useSyncExternalStore } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  BaseEdge,
  EdgeText,
  Handle,
  Position,
  type Node,
  type Edge,
  type NodeProps,
  type EdgeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useSimplifiedSimulatorStore, type TopologyNode } from '@/store/simplifiedSimulatorStore';
import { ENTITY_SYMBOLS, symbolMix, symbolPath } from '@/lib/entitySymbols';
import { EntitySymbolGlyph, EntitySymbolIcon } from '@/components/ui/EntitySymbol';
import { COLORS, DIMMED } from '@/components/investigation/entity-graph/decision';
import { buildForecastGraph, layoutForecastGraph, type SimGraphLink, type SimGraphNode, type SimLinkKind } from './forecastGraphModel';

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';
function subscribeReduced(onChange: () => void) {
  const query = window.matchMedia(REDUCED_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}
const prefersReduced = () => window.matchMedia(REDUCED_QUERY).matches;

/** Clickable box around a symbol; the symbol, its rings, tag and labels overflow it. */
const BOX = 56;

interface LinkLook { color: string; width: number; opacity: number; dash?: string; arrow: boolean; glow: boolean }

/** Link styles, the same as the entity graph's (decision.ts viewStyle) where the two share a meaning. */
const LINK_LOOK: Record<SimLinkKind, LinkLook> = {
  attackLatest: { color: COLORS.suspicious, width: 2.5, opacity: 1, arrow: true, glow: false },
  attack:       { color: COLORS.suspicious, width: 2, opacity: 0.7, arrow: true, glow: false },
  next:         { color: COLORS.next, width: 3, opacity: 1, arrow: true, glow: true },
  afterNext:    { color: COLORS.next, width: 1.75, opacity: 0.55, dash: '6 5', arrow: true, glow: false },
  candidate:    { color: COLORS.neutral, width: 1.25, opacity: 0.55, dash: '5 5', arrow: true, glow: false },
  projected:    { color: COLORS.next, width: 1.25, opacity: 0.35, dash: '2 5', arrow: true, glow: false },
  baseline:     { color: COLORS.neutral, width: 1, opacity: 0.3, arrow: false, glow: false },
};

const textHalo = `0 0 3px ${COLORS.bg}, 0 0 2px ${COLORS.bg}, 0 0 1px ${COLORS.bg}`;

type HostData = {
  host: SimGraphNode;
  selected: boolean;
  dimmed: boolean;
  running: boolean;
  reduced: boolean;
  /** Changes with every step, so a newly attacked host pulses once. */
  step: number;
  onClick: (n: TopologyNode) => void;
};

function HostNode({ data }: NodeProps) {
  const { host, selected, dimmed, running, reduced, step, onClick } = data as unknown as HostData;
  const { node, role, kind, shape, radius: r, extent, roleText } = host;
  const sym = ENTITY_SYMBOLS[kind];
  const ringed = (sym.halo || sym.dashedRing) && role !== 'compromised';
  const outer = ringed ? extent * 1.45 : extent;
  const open = () => onClick(node);
  const opacity = dimmed ? DIMMED : role === 'afterNext' ? 0.85 : role || selected ? 1 : 0.8;
  const roleColour = role && role !== 'projected' ? sym.color : null;
  const ipColour = role === 'next' ? COLORS.next : COLORS.text;
  const name = node.name.length > 26 ? `${node.name.slice(0, 25)}…` : node.name;

  return (
    <div
      className={`fs-host${selected ? ' fs-host--selected' : ''}`}
      style={{ width: BOX, height: BOX, opacity }}
      role="button"
      tabIndex={0}
      aria-label={`${node.name}, ${node.ip}, ${roleText ?? (host.scope === 'external' ? 'External host' : 'Internal host')}. Open entity profile`}
      title={`${node.name}\n${node.role}\n${node.zone}${node.vulnerabilities[0] ? `\n${node.vulnerabilities[0]}` : ''}`}
      onClick={open}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      }}
    >
      <Handle id="c" type="target" position={Position.Top} className="fs-host__handle" />
      <Handle id="c" type="source" position={Position.Top} className="fs-host__handle" />
      <svg className="fs-host__symbol" width={BOX} height={BOX} viewBox={`${-BOX / 2} ${-BOX / 2} ${BOX} ${BOX}`} aria-hidden="true">
        {role === 'next' && (
          // The predicted host's glow, breathing while the simulation runs (entity graph: 0.2 to 0.35).
          <circle r={extent * 1.62} fill="none" stroke={sym.color} strokeWidth={extent * 0.85}
            className={running && !reduced ? 'fs-host__breathe' : undefined} opacity={0.22} />
        )}
        {(role === 'victim' || role === 'next') && !reduced && (
          <circle key={`pulse-${step}`} r={extent * 1.4} fill="none" stroke={sym.color} strokeWidth={2} className="fs-host__pulse" />
        )}
        {role === 'compromised' ? (
          // Attacked earlier in the chain: the victim's orange, without the glow ring of the current victim.
          <g>
            {selected && <circle r={extent * 1.45} fill="none" stroke={COLORS.path} strokeWidth={2} />}
            <path d={symbolPath(shape, r)} fill={COLORS.bg} />
            <path d={symbolPath(shape, r)} fill={sym.color} fillOpacity={0.45} stroke={sym.color} strokeWidth={2} strokeLinejoin="round" />
          </g>
        ) : (
          <EntitySymbolGlyph kind={kind} r={r} shape={shape} selected={selected} showTag background={COLORS.bg} />
        )}
      </svg>
      <div className="fs-host__label" style={{ top: `calc(50% + ${outer + 5}px)`, textShadow: textHalo }}>
        <span className="fs-host__ip" style={{ color: ipColour, fontWeight: role ? 700 : 500, fontSize: role === 'next' ? 12.5 : 11.5 }}>{node.ip}</span>
        {roleText && (
          <span className="fs-host__role" style={{ color: roleColour ?? COLORS.textMuted }}>{roleText}</span>
        )}
        <span className="fs-host__name" style={{ color: COLORS.textMuted }}>{name}</span>
      </div>
    </div>
  );
}

type LinkData = {
  link: SimGraphLink;
  fromExtent: number;
  toExtent: number;
  dimmed: boolean;
  running: boolean;
  reduced: boolean;
  showLabel: boolean;
  step: number;
};

/** Straight link between two symbol centres, trimmed to the symbols, with its own arrowhead. */
function SimLink({ id, sourceX, sourceY, targetX, targetY, data }: EdgeProps) {
  const { link, fromExtent, toExtent, dimmed, running, reduced, showLabel, step } = data as unknown as LinkData;
  const look = LINK_LOOK[link.kind];
  const dx = targetX - sourceX;
  const dy = targetY - sourceY;
  const distance = Math.hypot(dx, dy);
  const startGap = fromExtent * 1.35 + 3;
  const endGap = toExtent * 1.35 + 6;
  const length = distance - startGap - endGap;
  if (!(length > 4)) return null;
  const ux = dx / distance;
  const uy = dy / distance;
  const x1 = sourceX + ux * startGap;
  const y1 = sourceY + uy * startGap;
  const x2 = targetX - ux * endGap;
  const y2 = targetY - uy * endGap;
  const head = look.arrow ? (link.kind === 'next' ? 13 : 8) : 0;
  const half = link.kind === 'next' ? 6 : 3.6;
  const sx = x2 - ux * head;
  const sy = y2 - uy * head;
  const shaft = `M${x1} ${y1}L${sx} ${sy}`;
  const opacity = dimmed ? Math.min(look.opacity, DIMMED) : look.opacity;
  const animate = running && !reduced;

  return (
    <>
      {look.glow && !dimmed && [{ w: 13, o: 0.09 }, { w: 7.5, o: 0.18 }].map(g => (
        <path key={g.w} d={shaft} fill="none" stroke={look.color} strokeWidth={g.w} strokeOpacity={g.o} strokeLinecap="round" />
      ))}
      <BaseEdge
        id={id}
        path={shaft}
        interactionWidth={14}
        style={{ stroke: look.color, strokeWidth: look.width, strokeOpacity: opacity, strokeDasharray: look.dash, strokeLinecap: 'round' }}
      />
      {link.kind === 'attackLatest' && !reduced && (
        // The newest confirmed step traces itself in when the simulation takes it.
        <path key={`trace-${step}`} d={shaft} pathLength={1} className="fs-link-trace" stroke={look.color} strokeWidth={look.width + 1} />
      )}
      {link.kind === 'next' && animate && !dimmed && (
        <>
          <path d={shaft} className="fs-link-flow" stroke={COLORS.bg} strokeWidth={1.5} />
          <circle r={4} fill={look.color}>
            <animateMotion dur="1.6s" repeatCount="indefinite" path={shaft} />
          </circle>
        </>
      )}
      {look.arrow && (
        <polygon
          points={`${x2},${y2} ${sx - uy * half},${sy + ux * half} ${sx + uy * half},${sy - ux * half}`}
          fill={look.color}
          fillOpacity={opacity}
        />
      )}
      {showLabel && (
        <EdgeText
          x={(x1 + x2) / 2}
          y={(y1 + y2) / 2}
          label={link.label}
          labelStyle={{ fill: link.kind === 'next' ? COLORS.next : COLORS.text, fontWeight: 600, fontSize: 11 }}
          labelBgStyle={{ fill: COLORS.bg, stroke: symbolMix(look.color, 80), strokeWidth: 1 }}
          labelBgPadding={[6, 3]}
          labelBgBorderRadius={4}
        />
      )}
    </>
  );
}

const nodeTypes = { host: HostNode };
const edgeTypes = { sim: SimLink };
const fitViewOptions = { padding: 0.14, minZoom: 0.5, maxZoom: 1.2 };
const NODE_ORIGIN: [number, number] = [0.5, 0.5];

/** Small icon of an earlier compromised host for the legend (no shared kind: the victim colour without the glow). */
const LEGEND_TEXT: Partial<Record<string, string>> = {
  suspicious: 'Suspicious (attacker)',
  victim: 'Victim (attacked now)',
  next: 'Next target',
};

function LineSwatch({ kind }: { kind: SimLinkKind }) {
  const look = LINK_LOOK[kind];
  return (
    <svg width={24} height={8} viewBox="0 0 24 8" aria-hidden="true" style={{ flexShrink: 0 }}>
      <line x1={1} y1={4} x2={23} y2={4} stroke={look.color} strokeOpacity={Math.max(0.5, look.opacity)}
        strokeWidth={Math.max(2, look.width)} strokeDasharray={look.dash} strokeLinecap="round" />
    </svg>
  );
}

export function SimplifiedWholeNetworkGraph({
  onNodeClick,
  selectedId,
}: {
  onNodeClick: (node: TopologyNode) => void;
  selectedId?: string | null;
}) {
  const {
    status,
    compromisedNodes,
    attackChain,
    candidateEdges,
    projectedPlan,
    snapshotNodes,
    snapshotEdges,
    snapshotTime,
    currentStep,
  } = useSimplifiedSimulatorStore();
  const reduced = useSyncExternalStore(subscribeReduced, prefersReduced);
  const [hoveredEdge, setHoveredEdge] = useState<string | null>(null);
  const [hoveredNode, setHoveredNode] = useState<string | null>(null);
  const running = status === 'running';

  const graph = useMemo(() => buildForecastGraph({
    status, nodes: snapshotNodes, edges: snapshotEdges, compromised: compromisedNodes,
    attackChain, candidateEdges, projectedPlan,
  }), [status, snapshotNodes, snapshotEdges, compromisedNodes, attackChain, candidateEdges, projectedPlan]);

  const positions = useMemo(() => layoutForecastGraph(snapshotNodes), [snapshotNodes]);
  const byId = useMemo(() => new Map(graph.nodes.map(n => [n.id, n])), [graph.nodes]);

  // Hovering a host keeps it and its direct links bright, as in the entity graph.
  const near = useMemo(() => {
    if (!hoveredNode) return null;
    const out = new Set([hoveredNode]);
    for (const l of graph.links) {
      if (l.source === hoveredNode) out.add(l.target);
      if (l.target === hoveredNode) out.add(l.source);
    }
    return out;
  }, [hoveredNode, graph.links]);

  const nodes: Node[] = useMemo(() => graph.nodes.map(host => ({
    id: host.id,
    type: 'host',
    position: positions.get(host.id) ?? { x: 0, y: 0 },
    // Hovering rebuilds these objects. Without a known size React Flow hides every host and drops every
    // link until it has measured them again, which shows as a blink.
    measured: { width: BOX, height: BOX },
    // Hosts with a role sit above the others, so their rings and labels are never covered.
    zIndex: host.role && host.role !== 'projected' ? 6 : 5,
    ariaRole: 'group' as const,
    focusable: false,
    data: {
      host,
      selected: host.id === selectedId,
      dimmed: !!near && !near.has(host.id),
      running,
      reduced,
      step: currentStep,
      onClick: onNodeClick,
    } satisfies HostData,
  })), [graph.nodes, positions, selectedId, near, running, reduced, currentStep, onNodeClick]);

  const edges: Edge[] = useMemo(() => {
    // Links stay below the hosts (z 5 and 6), so a highlighted link never runs across a host's label.
    const rank: Record<SimLinkKind, number> = { baseline: 0, candidate: 1, projected: 1, afterNext: 2, attack: 2, attackLatest: 3, next: 4 };
    return graph.links.map(link => ({
      id: link.id,
      source: link.source,
      target: link.target,
      sourceHandle: 'c',
      targetHandle: 'c',
      type: 'sim',
      zIndex: link.id === hoveredEdge ? 4 : rank[link.kind],
      selectable: false,
      data: {
        link,
        fromExtent: byId.get(link.source)?.extent ?? 12,
        toExtent: byId.get(link.target)?.extent ?? 12,
        dimmed: !!hoveredNode && link.source !== hoveredNode && link.target !== hoveredNode,
        running,
        reduced,
        // Only the next step is labelled, so labels never stack; every other link shows its label on hover.
        showLabel: link.kind === 'next' || link.id === hoveredEdge,
        step: currentStep,
      } satisfies LinkData,
    }));
  }, [graph.links, byId, hoveredNode, hoveredEdge, running, reduced, currentStep]);

  const linkKinds = useMemo(() => new Set(graph.links.map(l => (l.kind === 'attackLatest' ? 'attack' : l.kind))), [graph.links]);

  return (
    <section className="fs-card fs-graph" aria-label="Network topology">
      <ul className="fs-legend fs-meta" aria-label="Legend">
        {graph.kinds.map(k => (
          <li key={k}><EntitySymbolIcon kind={k} />{LEGEND_TEXT[k] ?? ENTITY_SYMBOLS[k].label}</li>
        ))}
        {graph.hasCompromised && <li><EntitySymbolIcon kind="compromised" />{ENTITY_SYMBOLS.compromised.label}</li>}
        {linkKinds.has('attack') && <li><LineSwatch kind="attack" />Attack step</li>}
        {linkKinds.has('next') && <li><LineSwatch kind="next" />Next step</li>}
        {linkKinds.has('afterNext') && <li><LineSwatch kind="afterNext" />Then</li>}
        {linkKinds.has('candidate') && <li><LineSwatch kind="candidate" />Other candidate</li>}
        {linkKinds.has('projected') && <li><LineSwatch kind="projected" />Projected</li>}
      </ul>
      <div className="fs-graph__canvas" style={{ background: COLORS.bg }}>
        {graph.nodes.length === 0 ? (
          <p className="fs-graph__empty" style={{ color: COLORS.textMuted }}>No network snapshot yet. Start the simulation to capture one.</p>
        ) : (
          <ReactFlow
            key={snapshotTime ?? 'none'}
            nodes={nodes}
            edges={edges}
            nodeOrigin={NODE_ORIGIN}
            onEdgeMouseEnter={(_, edge) => setHoveredEdge(edge.id)}
            onEdgeMouseLeave={() => setHoveredEdge(null)}
            onNodeMouseEnter={(_, node) => setHoveredNode(node.id)}
            onNodeMouseLeave={() => setHoveredNode(null)}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            fitView
            fitViewOptions={fitViewOptions}
            minZoom={0.3}
            proOptions={{ hideAttribution: true }}
            nodesDraggable={true}
            nodesConnectable={false}
            elementsSelectable={false}
            style={{ background: COLORS.bg }}
          >
            <Background gap={24} size={1} color={`${COLORS.neutral}38`} />
            <Controls showInteractive={false} position="bottom-right" fitViewOptions={fitViewOptions} />
          </ReactFlow>
        )}
      </div>
    </section>
  );
}
