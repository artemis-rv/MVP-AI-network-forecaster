// NEXTRACE AI — Radial (circular) 2D entity graph.
// Every host observed in the session sits on one ring, ordered by logical group (address prefix) and
// address; each group has its own colour. Observed traffic is drawn as chords bent toward the centre,
// thicker for more packets. Forecast roles (suspicious / victim / next) are marked with the same colours
// as the other graph views, and the forecast's attack path and predicted step are highlighted.
// Hovering or selecting a host keeps its traffic in colour and fades the rest.
// Everything shown comes from the live session; labels and metadata are rendered as React text only.

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { Maximize, Layers } from 'lucide-react';
import { buildGraphModel, neighbourIndex } from './adapter.ts';
import { EDGE_COLOR, KIND_LABEL, ROLE_COLOR, ROLE_LABEL, THREAT_COLOR, THREAT_LABEL, groupColor } from './palette.ts';
import { arcPath, chordPath, labelOrientation, nodeSize, radialLayout } from './radialLayout.ts';
import { compactCount, isAttackPath } from './overlayLayout.ts';
import type { AdapterRoles, GraphEntity, RiskLevel } from './types.ts';
import type { LiveEdge, LiveNode } from '@/types/live';

/** Above this many hosts only the busiest (plus every host with a role or finding) are drawn. */
const MAX_RADIAL_HOSTS = 600;

export interface RadialEntityGraphProps {
  nodes: LiveNode[];
  edges: LiveEdge[];
  running: boolean;
  focusIp?: string;
  onNodeSelect?: (ip: string) => void;
  roles?: AdapterRoles;
  riskByIp?: Readonly<Record<string, RiskLevel>>;
  /** Rendered in the bottom-left corner (the 3D / 2D / Radial switch). */
  toolbarExtra?: ReactNode;
}

interface Chord {
  key: string;
  a: string;
  b: string;
  packets: number;
  protocols: string[];
  suspicious: boolean;
  attack: boolean;
  predicted: boolean;
}

interface View { k: number; tx: number; ty: number }
/** Pointer position relative to the graph box, plus the box size (for tooltip placement). */
interface Hover { id: string; x: number; y: number; w: number; h: number }
const IDENTITY: View = { k: 1, tx: 0, ty: 0 };

export default function RadialEntityGraph({ nodes, edges, running, focusIp, onNodeSelect, roles, riskByIp, toolbarExtra }: RadialEntityGraphProps) {
  const model = useMemo(() => buildGraphModel({ nodes, edges, roles, riskByIp }), [nodes, edges, roles, riskByIp]);

  // ── Which hosts are drawn ─────────────────────────────────────────────────
  const { shown, weight, hiddenCount } = useMemo(() => {
    const w = new Map<string, number>();
    for (const e of model.edges) {
      if (e.kind === 'predicted') continue;
      w.set(e.source, (w.get(e.source) ?? 0) + e.packetCount);
      w.set(e.target, (w.get(e.target) ?? 0) + e.packetCount);
    }
    let list: GraphEntity[] = model.entities;
    if (list.length > MAX_RADIAL_HOSTS) {
      const keep = list.filter(e => e.role || e.threat !== 'none');
      const rest = list.filter(e => !e.role && e.threat === 'none').sort((x, y) => (w.get(y.id) ?? 0) - (w.get(x.id) ?? 0));
      list = [...keep, ...rest.slice(0, Math.max(0, MAX_RADIAL_HOSTS - keep.length))];
    }
    return { shown: list, weight: w, hiddenCount: model.entities.length - list.length };
  }, [model]);

  const byId = useMemo(() => new Map(shown.map(e => [e.id, e])), [shown]);

  // ── Layout and group colours ──────────────────────────────────────────────
  const layout = useMemo(() => {
    const present = new Set(shown.map(e => e.clusterId));
    const clusters = model.clusters.filter(c => present.has(c.id));
    return radialLayout(shown.map(e => ({ id: e.id, clusterId: e.clusterId, ip: e.ip })), clusters);
  }, [shown, model.clusters]);

  const clusterById = useMemo(() => new Map(model.clusters.map(c => [c.id, c])), [model.clusters]);
  const colourOf = useMemo(() => {
    const m = new Map<string, string>();
    let internal = 0;
    for (const arc of layout.arcs) {
      const c = clusterById.get(arc.clusterId);
      const scope = c?.scope ?? 'unknown';
      m.set(arc.clusterId, groupColor(scope, scope === 'internal' ? internal++ : 0));
    }
    return m;
  }, [layout.arcs, clusterById]);

  // ── Chords: one per host pair (both directions merged), predicted step kept apart ──
  const chords = useMemo(() => {
    const map = new Map<string, Chord>();
    for (const e of model.edges) {
      if (!byId.has(e.source) || !byId.has(e.target) || e.source === e.target) continue;
      const predicted = e.kind === 'predicted';
      const [a, b] = predicted ? [e.source, e.target] : e.source < e.target ? [e.source, e.target] : [e.target, e.source];
      const key = `${predicted ? 'p' : 'o'}|${a}|${b}`;
      let c = map.get(key);
      if (!c) {
        c = { key, a, b, packets: 0, protocols: [], suspicious: false, predicted, attack: !predicted && isAttackPath(byId.get(a)?.role ?? null, byId.get(b)?.role ?? null) };
        map.set(key, c);
      }
      c.packets += e.packetCount;
      c.suspicious ||= e.suspicious;
      if (e.protocol && !c.protocols.includes(e.protocol)) c.protocols.push(e.protocol);
    }
    // Draw quiet traffic first so findings, the attack path and the forecast sit on top.
    const rank = (c: Chord) => (c.predicted ? 3 : c.attack ? 2 : c.suspicious ? 1 : 0);
    return [...map.values()].sort((x, y) => rank(x) - rank(y) || x.packets - y.packets);
  }, [model.edges, byId]);
  const maxChordPackets = useMemo(() => chords.reduce((m, c) => Math.max(m, c.packets), 0), [chords]);
  const maxWeight = useMemo(() => shown.reduce((m, e) => Math.max(m, weight.get(e.id) ?? 0), 0), [shown, weight]);
  const neighbours = useMemo(() => neighbourIndex(model.edges), [model.edges]);

  // ── Selection / hover ─────────────────────────────────────────────────────
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);
  // Follow the page's focused host (stage card, search, URL) — adjusted during render, not in an effect.
  const [lastFocusIp, setLastFocusIp] = useState(focusIp);
  if (focusIp !== lastFocusIp) {
    setLastFocusIp(focusIp);
    if (focusIp) setSelected(focusIp);
  }
  const focus = hover?.id ?? (selected && byId.has(selected) ? selected : null);
  const focusSet = useMemo(() => {
    if (!focus) return null;
    const s = new Set<string>([focus]);
    for (const n of neighbours.get(focus)?.nodes ?? []) s.add(n);
    return s;
  }, [focus, neighbours]);

  const hoverAt = (id: string, clientX: number, clientY: number): Hover | null => {
    const rect = boxRef.current?.getBoundingClientRect();
    return rect ? { id, x: clientX - rect.left, y: clientY - rect.top, w: rect.width, h: rect.height } : null;
  };

  const select = useCallback((id: string | null) => {
    setSelected(id);
    onNodeSelect?.(id ?? '');
  }, [onNodeSelect]);

  // ── Geometry: text size and the viewBox that fits ring + labels ───────────
  const r = layout.radius;
  const slots = Math.max(1, shown.length + (layout.arcs.length > 1 ? layout.arcs.length : 0));
  const arcSpacing = (2 * Math.PI * r) / slots;
  const font = Math.max(7, Math.min(13, arcSpacing * 0.62));
  // Room outside the ring for the longest label actually drawn (IP plus role badge).
  const longest = shown.reduce((m, e) => Math.max(m, e.ip.length + (e.role ? ROLE_LABEL[e.role].length * 0.85 + 2 : 0)), 7);
  const margin = font * 0.6 * longest + 22;
  const half = r + margin;

  // ── Pan / zoom (wheel zooms toward the cursor, drag pans) ─────────────────
  const svgRef = useRef<SVGSVGElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(IDENTITY);
  const [boxW, setBoxW] = useState(800);
  const drag = useRef<{ x: number; y: number; moved: boolean; view: View } | null>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setBoxW(Math.max(1, Math.min(entry.contentRect.width, entry.contentRect.height))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const toLocal = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    const m = svg?.getScreenCTM();
    if (!svg || !m) return { x: 0, y: 0 };
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  }, []);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const p = toLocal(ev.clientX, ev.clientY);
      setView(v => {
        const k = Math.min(12, Math.max(0.5, v.k * Math.exp(-ev.deltaY * 0.0015)));
        // Keep the point under the cursor fixed: p = t + k·q  ⇒  t' = p − k'·(p − t)/k
        return { k, tx: p.x - (k * (p.x - v.tx)) / v.k, ty: p.y - (k * (p.y - v.ty)) / v.k };
      });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [toLocal]);

  const onPointerDown = (ev: RPointerEvent<SVGSVGElement>) => {
    if (ev.button !== 0) return;
    drag.current = { x: ev.clientX, y: ev.clientY, moved: false, view };
  };
  const onPointerMove = (ev: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = ev.clientX - d.x, dy = ev.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved) { d.moved = true; ev.currentTarget.setPointerCapture(ev.pointerId); }
    const unit = (2 * half) / boxW;
    setView({ ...d.view, tx: d.view.tx + dx * unit, ty: d.view.ty + dy * unit });
  };
  const onPointerUp = (ev: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved && ev.target === ev.currentTarget) select(null);
  };

  // Labels that would be unreadably small on screen are left to hover / selection / roles.
  const screenFont = font * (boxW / (2 * half)) * view.k;
  const labelAll = screenFont >= 6.5;

  const [legendOpen, setLegendOpen] = useState(false);

  // ── Render ────────────────────────────────────────────────────────────────
  const containerStyle: React.CSSProperties = {
    flex: 1, position: 'relative', minHeight: 320, minWidth: 0, borderRadius: 12, overflow: 'hidden',
    background: 'var(--bg-card)', border: '1px solid var(--border-subtle)',
  };

  if (shown.length === 0) {
    return (
      <div ref={boxRef} style={{ ...containerStyle, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{running ? 'Waiting for live traffic…' : 'No hosts in this session yet.'}</span>
        <div style={{ position: 'absolute', left: 10, bottom: 10, zIndex: 11 }}>{toolbarExtra}</div>
      </div>
    );
  }

  const hovered = hover ? byId.get(hover.id) : undefined;
  const ringStroke = 'var(--border-default)';

  return (
    <div ref={boxRef} style={containerStyle} aria-label="Radial network entity graph" role="figure">
      <svg
        ref={svgRef}
        viewBox={`${-half} ${-half} ${2 * half} ${2 * half}`}
        preserveAspectRatio="xMidYMid meet"
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', touchAction: 'none', userSelect: 'none' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <marker id="radial-arrow-predicted" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill={EDGE_COLOR.predicted} />
          </marker>
          <marker id="radial-arrow-attack" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill={EDGE_COLOR.attack} />
          </marker>
        </defs>
        <g transform={`translate(${view.tx} ${view.ty}) scale(${view.k})`}>
          {/* Ring and group arcs */}
          <circle r={r} fill="none" stroke={ringStroke} strokeWidth={0.6} strokeDasharray="2 4" pointerEvents="none" />
          {layout.arcs.map(arc => (
            <path key={arc.clusterId} d={arcPath(r - 7, arc.start, arc.end)} fill="none"
              stroke={colourOf.get(arc.clusterId)} strokeWidth={3} strokeLinecap="round"
              opacity={focusSet ? 0.25 : 0.7} pointerEvents="none" />
          ))}

          {/* Traffic chords */}
          <g fill="none" pointerEvents="none">
            {chords.map(c => {
              const pa = layout.points.get(c.a), pb = layout.points.get(c.b);
              if (!pa || !pb) return null;
              const inFocus = !focus || c.a === focus || c.b === focus;
              const base = c.predicted ? EDGE_COLOR.predicted : c.attack ? EDGE_COLOR.attack : c.suspicious ? EDGE_COLOR.suspicious : EDGE_COLOR.observed;
              const focusColour = focus && inFocus && !c.predicted && !c.attack && !c.suspicious
                ? colourOf.get(byId.get(c.a === focus ? c.b : c.a)?.clusterId ?? '') ?? base : base;
              const w = c.predicted ? 1.8 : 0.5 + 3.2 * Math.sqrt(maxChordPackets > 0 ? c.packets / maxChordPackets : 0) + (c.attack ? 1 : 0);
              const opacity = !focus ? (c.predicted || c.attack ? 0.95 : c.suspicious ? 0.7 : 0.32) : inFocus ? 0.95 : 0.05;
              // Arrowheads stop at the node edge.
              const pullB = c.predicted || c.attack ? shrink(pa, pb, nodeSize(weight.get(c.b) ?? 0, maxWeight) + 2) : pb;
              return (
                <path key={c.key} d={chordPath(pa, pullB)} stroke={focusColour} strokeWidth={w} strokeOpacity={opacity}
                  strokeLinecap="round" strokeDasharray={c.predicted ? '5 4' : undefined}
                  markerEnd={c.predicted ? 'url(#radial-arrow-predicted)' : undefined} />
              );
            })}
          </g>

          {/* Hosts and labels */}
          {shown.map(e => {
            const p = layout.points.get(e.id);
            if (!p) return null;
            const colour = colourOf.get(e.clusterId) ?? '#94a3b8';
            const size = nodeSize(weight.get(e.id) ?? 0, maxWeight);
            const dim = !!focusSet && !focusSet.has(e.id);
            const isSel = selected === e.id;
            const isFocus = focus === e.id;
            const role = e.role;
            const { rotate, anchor } = labelOrientation(p.angle);
            const showLabel = labelAll || !!role || isFocus || isSel || (!!focusSet && focusSet.has(e.id));
            const offset = size + (role ? 7 : 4);
            return (
              <g key={e.id} opacity={dim ? 0.18 : 1}
                onPointerEnter={ev => setHover(hoverAt(e.id, ev.clientX, ev.clientY))}
                onPointerMove={ev => setHover(hoverAt(e.id, ev.clientX, ev.clientY))}
                onPointerLeave={() => setHover(h => (h?.id === e.id ? null : h))}
                onPointerUp={ev => { if (!drag.current?.moved) { ev.stopPropagation(); select(isSel ? null : e.id); } }}
                style={{ cursor: 'pointer' }}
              >
                {role && <circle cx={p.x} cy={p.y} r={size + 4} fill="none" stroke={ROLE_COLOR[role]} strokeWidth={2.4} />}
                {!role && e.threat !== 'none' && <circle cx={p.x} cy={p.y} r={size + 2.5} fill="none" stroke={THREAT_COLOR[e.threat]} strokeWidth={1.4} strokeDasharray="2 1.5" />}
                {isSel && <circle cx={p.x} cy={p.y} r={size + (role ? 8 : 6)} fill="none" stroke="var(--text-primary)" strokeWidth={1.2} />}
                <circle cx={p.x} cy={p.y} r={size} fill={colour} stroke="var(--bg-card)" strokeWidth={1} />
                {/* Invisible hit area so small hosts are easy to point at */}
                <circle cx={p.x} cy={p.y} r={Math.max(size + 4, arcSpacing / 2)} fill="transparent" />
                {showLabel && (
                  <text transform={`translate(${p.x} ${p.y}) rotate(${rotate})`} x={anchor === 'start' ? offset : -offset} dy="0.35em"
                    textAnchor={anchor} fontSize={font} fill={colour}
                    fontWeight={role || isFocus || isSel ? 700 : 500} style={{ fontFamily: 'var(--font-mono)' }}>
                    {e.ip}
                    {role && <tspan fill={ROLE_COLOR[role]} fontWeight={800} fontSize={font * 0.82}>{`  ${ROLE_LABEL[role].toUpperCase()}`}</tspan>}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      {/* Header */}
      <div style={{ position: 'absolute', left: 12, top: 10, fontSize: 11, color: 'var(--text-secondary)', pointerEvents: 'none', lineHeight: 1.5 }}>
        <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
          {shown.length} hosts · {chords.filter(c => !c.predicted).length} links · {layout.arcs.length} groups
          {running && <span style={{ marginLeft: 8, color: 'var(--color-live, #10b981)' }}>● live</span>}
        </div>
        {hiddenCount > 0 && (
          <div style={{ color: 'var(--text-muted)' }}>Showing the {shown.length} busiest hosts and every host with a finding · {hiddenCount} quieter hosts hidden.</div>
        )}
      </div>

      {/* Controls + legend */}
      <div style={{ position: 'absolute', right: 10, top: 10, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6, zIndex: 11 }}>
        <div style={{ display: 'flex', gap: 4 }}>
          <IconButton label="Fit graph" onClick={() => setView(IDENTITY)}><Maximize size={13} /></IconButton>
          <IconButton label={legendOpen ? 'Hide legend' : 'Show legend'} pressed={legendOpen} onClick={() => setLegendOpen(o => !o)}><Layers size={13} /></IconButton>
        </div>
        {legendOpen && (
          <div style={{ width: 210, maxHeight: 'calc(100% - 60px)', overflowY: 'auto', background: 'var(--bg-card)', border: '1px solid var(--border-default)', borderRadius: 8, padding: '8px 10px', fontSize: 11, color: 'var(--text-secondary)', boxShadow: 'var(--shadow-sm)' }}>
            <LegendTitle>Address groups</LegendTitle>
            {layout.arcs.slice(0, 10).map(arc => (
              <LegendRow key={arc.clusterId} swatch={<span style={{ width: 9, height: 9, borderRadius: 9, background: colourOf.get(arc.clusterId) }} />}>
                <span style={{ fontFamily: 'var(--font-mono)' }}>{clusterById.get(arc.clusterId)?.label ?? arc.clusterId}</span>
                <span style={{ marginLeft: 'auto', color: 'var(--text-muted)' }}>{arc.count}</span>
              </LegendRow>
            ))}
            {layout.arcs.length > 10 && <div style={{ color: 'var(--text-muted)', paddingLeft: 16 }}>+{layout.arcs.length - 10} more groups</div>}
            <div style={{ fontSize: 10, color: 'var(--text-muted)', margin: '2px 0 6px' }}>Grouped by address prefix — not verified subnets.</div>
            <LegendTitle>Forecast role</LegendTitle>
            {(['suspicious', 'victim', 'next'] as const).map(k => (
              <LegendRow key={k} swatch={<span style={{ width: 9, height: 9, borderRadius: 9, border: `2px solid ${ROLE_COLOR[k]}` }} />}>{ROLE_LABEL[k]}</LegendRow>
            ))}
            <LegendTitle>Traffic</LegendTitle>
            <LegendRow swatch={<Line colour={EDGE_COLOR.observed} />}>Observed</LegendRow>
            <LegendRow swatch={<Line colour={EDGE_COLOR.suspicious} />}>Suspicious traffic</LegendRow>
            <LegendRow swatch={<Line colour={EDGE_COLOR.attack} />}>Attack path</LegendRow>
            <LegendRow swatch={<Line colour={EDGE_COLOR.predicted} dashed />}>Predicted next step</LegendRow>
            <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>Hosts are ordered around the ring by address group. Chords are observed traffic (thicker = more packets); dot size = traffic volume. Scroll to zoom, drag to pan.</div>
          </div>
        )}
      </div>

      {/* Tooltip */}
      {hover && hovered && (
        <Tooltip entity={hovered} packets={weight.get(hovered.id) ?? 0} peers={neighbours.get(hovered.id)?.nodes.size ?? 0}
          group={clusterById.get(hovered.clusterId)?.label ?? ''} colour={colourOf.get(hovered.clusterId) ?? '#94a3b8'}
          at={hover} />
      )}

      <div style={{ position: 'absolute', left: 10, bottom: 10, zIndex: 11 }}>{toolbarExtra}</div>
    </div>
  );
}

function shrink(from: { x: number; y: number }, to: { x: number; y: number }, by: number) {
  const dx = to.x - from.x, dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len <= by * 2) return to;
  return { x: to.x - (dx / len) * by, y: to.y - (dy / len) * by };
}

function IconButton({ label, onClick, pressed, children }: { label: string; onClick: () => void; pressed?: boolean; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={pressed} onClick={onClick}
      style={{ width: 26, height: 26, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 6, cursor: 'pointer',
        border: '1px solid var(--border-default)', background: pressed ? 'var(--bg-card-hover, var(--bg-card))' : 'var(--bg-card)', color: 'var(--text-secondary)' }}>
      {children}
    </button>
  );
}

const LegendTitle = ({ children }: { children: ReactNode }) => (
  <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: 0.4, textTransform: 'uppercase', color: 'var(--text-muted)', margin: '4px 0 3px' }}>{children}</div>
);

const LegendRow = ({ swatch, children }: { swatch: ReactNode; children: ReactNode }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '1px 0' }}>
    <span style={{ width: 18, display: 'inline-flex', justifyContent: 'center' }}>{swatch}</span>
    {children}
  </div>
);

const Line = ({ colour, dashed }: { colour: string; dashed?: boolean }) => (
  <svg width="18" height="6" aria-hidden><line x1="1" y1="3" x2="17" y2="3" stroke={colour} strokeWidth="2.4" strokeDasharray={dashed ? '4 3' : undefined} /></svg>
);

function Tooltip({ entity, packets, peers, group, colour, at }: {
  entity: GraphEntity; packets: number; peers: number; group: string; colour: string; at: Hover;
}) {
  const left = at.x > at.w - 230 ? at.x - 222 : at.x + 14;
  const top = Math.max(4, Math.min(at.y + 12, at.h - 120));
  return (
    <div role="tooltip" style={{ position: 'absolute', left, top, width: 208, pointerEvents: 'none', zIndex: 12, background: 'var(--bg-card)', border: `1px solid ${colour}`, borderRadius: 8, padding: '7px 9px', fontSize: 11, color: 'var(--text-secondary)', boxShadow: 'var(--shadow-md)' }}>
      <div style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, color: 'var(--text-primary)', fontSize: 12 }}>{entity.ip}</div>
      {entity.role && <div style={{ color: ROLE_COLOR[entity.role], fontWeight: 700 }}>{ROLE_LABEL[entity.role]}</div>}
      <div>{KIND_LABEL[entity.kind]}{entity.threat !== 'none' && <span style={{ color: THREAT_COLOR[entity.threat] }}> · {THREAT_LABEL[entity.threat]}</span>}</div>
      <div style={{ color: 'var(--text-muted)' }}>{group} · {compactCount(packets)} pkts · {peers} peer{peers === 1 ? '' : 's'}</div>
      <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>Click to investigate</div>
    </div>
  );
}
