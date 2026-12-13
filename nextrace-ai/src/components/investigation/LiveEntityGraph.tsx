// NEXTRACE AI — Live entity graph (public component): a decision view, not an explorer.
// It answers three things at a glance — the current stage, the predicted next host, and what to
// investigate now. The decisions come from entity-graph/decision.ts (pure, tested); this file holds the
// chrome around the canvas. The WebGL renderer (Reagraph) is loaded only when this graph is shown.

import {
  Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore,
  type CSSProperties, type ErrorInfo, type ReactNode,
} from 'react';
import { ArrowRight, Crosshair, Maximize2, Minus, Plus } from 'lucide-react';
import { AnimateIcon } from '@animate-ui/react/icons';
import { Cancel01 } from '@/components/animate-ui/icons/hugeicons/cancel-01';
import { Search01 } from '@/components/animate-ui/icons/hugeicons/search-01';
import type { LiveNode, LiveEdge } from '@/types/live';
import type { ForecastResult } from '@/types/forecast';
import { forecastTone, toneColor, toneMix, toneTint } from '@/lib/riskTone';
import { ENTITY_SYMBOLS, LEGEND_KINDS, symbolText, type SymbolKind } from '@/lib/entitySymbols';
import { EntitySymbolIcon, EntitySymbolLegend } from '@/components/ui/EntitySymbol';
import type { AttackRoles } from '@/components/prediction/attackRoles';
import { isUnicastHost } from '@/lib/hosts';
import {
  buildDecisionGraph, COLORS, graphSignature, investigateTarget, nextColorOf, predictionNotice, stageStatus, viewStyle,
  type DecisionGraph, type DecisionNode,
} from './entity-graph/decision';
import { externalCapacity, layoutGraph, zoneSplit, type Point } from './entity-graph/decisionLayout';
import type { CanvasApi, GraphView } from './entity-graph/DecisionCanvas';
import type { GraphOverlays, RiskLevel } from './entity-graph/types';

const DecisionCanvas = lazy(() => import('./entity-graph/DecisionCanvas'));

export interface LiveEntityGraphProps {
  nodes: LiveNode[];
  edges: LiveEdge[];
  running: boolean;
  /** Stopped with Stop and resumable (only changes the wording of the notice). */
  paused?: boolean;
  forecast: ForecastResult | null;
  /** Selected host (from the URL). */
  focusIp?: string;
  /** Called with the selected host's IP, or '' when the selection is cleared. */
  onNodeSelect?: (ip: string) => void;
  roles?: AttackRoles;
  riskByIp?: Readonly<Record<string, RiskLevel>>;
  /** Forecast / inferred / mitigation overlays. Drawn only when supplied. */
  overlays?: GraphOverlays;
  /** Host hovered elsewhere on the page (stage card chip). */
  hoverIp?: string | null;
  onHoverIp?: (ip: string | null) => void;
  /** Temporarily draw forecast hops as dashed links. */
  forwardPreview?: boolean;
}

const VIEW_KEY = 'nextrace.entityGraph.view';
const VIEWS: { id: GraphView; label: string; title: string }[] = [
  { id: '2d', label: '2D', title: 'Flat view: attack path left to right' },
  { id: 'radial', label: 'Radial', title: 'Current host in the middle, others around it' },
  { id: '3d', label: '3D', title: 'Investigation mode: rotate to untangle links' },
];

/** What was drawn last time, so live traffic does not reshuffle the picture. */
function createMemory() {
  let visible: ReadonlySet<string> = new Set();
  const positions: Partial<Record<GraphView, Map<string, Point>>> = {};
  return {
    visible: () => visible,
    positions: (view: GraphView) => positions[view],
    remember(graph: DecisionGraph, view: GraphView, placed: Map<string, Point>) {
      visible = new Set(graph.nodes.map(n => n.id));
      positions[view] = placed;
    },
  };
}

/** 3D is never restored: it is always an explicit choice. */
function readView(): GraphView {
  try { return localStorage.getItem(VIEW_KEY) === 'radial' ? 'radial' : '2d'; } catch { return '2d'; }
}

let webglCache: boolean | null = null;
/** One-time capability probe; the probe context is released immediately. */
function hasWebGL(): boolean {
  if (webglCache !== null) return webglCache;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    webglCache = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    webglCache = false;
  }
  return webglCache;
}

const REDUCED = '(prefers-reduced-motion: reduce)';
function useReducedMotion(): boolean {
  return useSyncExternalStore(
    cb => { const q = window.matchMedia(REDUCED); q.addEventListener('change', cb); return () => q.removeEventListener('change', cb); },
    () => window.matchMedia(REDUCED).matches,
  );
}

class GraphErrorBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[EntityGraph] WebGL renderer failed, showing the host list:', error, info.componentStack);
  }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export function LiveEntityGraph({
  nodes, edges, running, paused = false, forecast, focusIp, onNodeSelect, roles, riskByIp, overlays, hoverIp, onHoverIp, forwardPreview,
}: LiveEntityGraphProps) {
  const [view, setViewState] = useState<GraphView>(readView);
  const [webgl] = useState(hasWebGL);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [interacted, setInteracted] = useState(false);
  const reducedMotion = useReducedMotion();
  const apiRef = useRef<CanvasApi | null>(null);
  const introRef = useRef<number | null>(null);
  const [memory] = useState(createMemory);

  const setView = (v: GraphView) => {
    setViewState(v);
    try { if (v !== '3d') localStorage.setItem(VIEW_KEY, v); } catch { /* storage unavailable: keep in memory */ }
  };

  const tone = forecastTone(forecast, running);
  const raw = useMemo(
    () => buildDecisionGraph({
      nodes, edges, roles, forecast, running, riskByIp, overlays, selectedIp: focusIp,
      previousVisible: memory.visible(),
      maxExternal: size.height ? externalCapacity(size.height) : undefined,
    }),
    [nodes, edges, roles, forecast, running, riskByIp, overlays, focusIp, size.height, memory],
  );
  // Live traffic updates several times a second; redraw only when something visible changes.
  const signature = graphSignature(raw);
  const [held, setHeld] = useState(() => ({ signature, graph: raw }));
  if (held.signature !== signature) setHeld({ signature, graph: raw });
  const graph = held.signature === signature ? held.graph : raw;

  // Nothing is placed (or remembered) before the canvas is measured: hosts would keep the places of a guessed size.
  const measured = size.width > 0 && size.height > 0;
  const positions = useMemo(
    () => (measured
      ? layoutGraph(graph, { ...size, mode: view === '2d' ? 'force' : view, previous: memory.positions(view) })
      : new Map<string, Point>()),
    [graph, size, measured, view, memory],
  );
  useEffect(() => { if (measured) memory.remember(graph, view, positions); }, [graph, measured, positions, view, memory]);

  const chipId = hoverIp ? graph.nodes.find(n => n.ip === hoverIp)?.id ?? null : null;
  const activeHover = hoverId ?? chipId;
  const selectedId = focusIp ? graph.nodes.find(n => n.ip === focusIp)?.id ?? null : null;
  const style = useMemo(
    () => viewStyle(graph, { hoverId: activeHover, selectedIp: focusIp, forwardPreview }),
    [graph, activeHover, focusIp, forwardPreview],
  );
  const detailKey = [activeHover, selectedId].map(id => {
    const n = raw.nodes.find(x => x.id === id);
    return n ? `${n.id}\t${n.members ? 'click to list' : `${n.packets.toLocaleString('en-US')} pkts`}` : '';
  }).join('\n');
  const details = useMemo(
    () => new Map(detailKey.split('\n').filter(Boolean).map(line => line.split('\t') as [string, string])),
    [detailKey],
  );

  // The breathing glow ends for good at the first thing the analyst does.
  if (hoverIp && !interacted) setInteracted(true);
  useEffect(() => {
    if (interacted) return;
    const stop = () => setInteracted(true);
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    events.forEach(e => window.addEventListener(e, stop, { capture: true, passive: true }));
    return () => events.forEach(e => window.removeEventListener(e, stop, { capture: true }));
  }, [interacted]);

  const onNodeHover = useCallback((id: string | null) => {
    if (id) setInteracted(true);
    setHoverId(id);
    onHoverIp?.(id ? graph.nodes.find(n => n.id === id && !n.members)?.ip ?? null : null);
  }, [graph, onHoverIp]);

  const onNodeClick = useCallback((id: string) => {
    const n = graph.nodes.find(x => x.id === id);
    if (!n) return;
    if (n.members) { setGroupId(id); return; }
    setGroupId(null);
    // Selecting the open host again would only add a duplicate entry to the browser history.
    if (n.ip !== focusIp) onNodeSelect?.(n.ip);
  }, [graph, focusIp, onNodeSelect]);

  const sizeRef = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const measure = () => {
      const width = Math.round(el.clientWidth / 8) * 8, height = Math.round(el.clientHeight / 8) * 8;
      setSize(s => (s.width === width && s.height === height ? s : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const stage = stageStatus(forecast, running);
  const notice = predictionNotice(forecast, running, graph.nextId ? roles?.next ?? null : null, paused);
  const next = graph.nodes.find(n => n.id === graph.nextId);
  const afterNext = graph.nodes.find(n => n.id === graph.afterNextId);
  // Legend of the symbols on screen, in the fixed legend order.
  const present = new Set<SymbolKind>(graph.nodes.map(n => n.symbol));
  const legendKinds = [...LEGEND_KINDS, 'group' as const].filter(k => present.has(k));
  const cue = investigateTarget(graph, focusIp, running && !!forecast && !forecast.is_benign);
  const group = groupId ? graph.nodes.find(n => n.id === groupId) : undefined;
  const unreachable = !!selectedId && !!graph.currentId && selectedId !== graph.currentId && graph.path.length === 0;
  // A broadcast or multicast peer can be picked from a host's peer list or a link; say why it is not drawn.
  const notHost = focusIp && !isUnicastHost(focusIp) ? focusIp : null;
  const nextColor = nextColorOf(graph);
  const split = view === '2d' ? zoneSplit(graph.nodes, size.width) : null;

  const list = (reason: string) => (
    <HostList graph={graph} reason={reason} selectedIp={focusIp} onSelect={ip => onNodeSelect?.(ip)} />
  );

  return (
    <div style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {/* ── The three answers ── */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '8px 12px', borderBottom: '1px solid var(--border-subtle)' }}>
        <h3 style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>Entity Graph</h3>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '3px 10px', borderRadius: 999, background: toneTint(tone), border: `1px solid ${toneMix(tone, 40)}`, color: toneColor(tone) }}>
          <span style={{ fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.4px', }}>{stage.label}</span>
          <strong>{stage.stage}</strong>
        </span>
        <span role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-muted)' }}>
          {next ? (
            <>
              <ArrowRight size={13} />
              Likely next host
              <EntitySymbolIcon kind="next" size={14} />
              <strong style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: symbolText(ENTITY_SYMBOLS.next.color) }}>{next.ip}</strong>
              {afterNext && (
                <>
                  <span>then</span>
                  <EntitySymbolIcon kind="afterNext" size={14} />
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, fontWeight: 600, color: symbolText(ENTITY_SYMBOLS.afterNext.color) }}>{afterNext.ip}</span>
                </>
              )}
            </>
          ) : notice}
        </span>
        <div role="group" aria-label="Graph view" style={{ marginLeft: 'auto', display: 'inline-flex', borderRadius: 7, overflow: 'hidden', border: '1px solid var(--border-default)' }}>
          {VIEWS.map(v => (
            <button key={v.id} type="button" aria-pressed={view === v.id} title={v.title} disabled={!webgl} onClick={() => setView(v.id)}
              style={{
                border: 'none', height: 26, padding: '0 10px', fontSize: 11, fontWeight: 700, cursor: webgl ? 'pointer' : 'not-allowed',
                background: view === v.id ? 'var(--primary-light)' : 'transparent', color: view === v.id ? 'var(--primary)' : 'var(--text-muted)',
              }}>
              {v.label}
            </button>
          ))}
        </div>
      </div>

      {/* ── Canvas (dark in both themes) ── */}
      <div ref={sizeRef} style={{ position: 'relative', flex: 1, minHeight: 0, background: COLORS.bg, overflow: 'hidden' }}>
        {graph.nodes.length === 0 ? (
          <div style={centred}>
            {running ? 'Waiting for traffic. Hosts appear as packets are captured.' : 'No hosts to show. Start a live session to see the graph.'}
          </div>
        ) : !webgl ? (
          list('WebGL is not available in this browser, so the hosts are listed instead.')
        ) : size.width > 0 && (
          <GraphErrorBoundary fallback={list('The graph could not be drawn, so the hosts are listed instead.')}>
            <Suspense fallback={<div style={centred}>Loading graph…</div>}>
              <DecisionCanvas
                graph={graph}
                positions={positions}
                nodeStyles={style.nodes}
                links={style.links}
                view={view}
                width={size.width}
                height={size.height}
                divider={split?.divider ?? null}
                details={details}
                introRef={introRef}
                glowing={!!graph.nextId && !interacted && !reducedMotion}
                reducedMotion={reducedMotion}
                apiRef={apiRef}
                onNodeClick={onNodeClick}
                onNodeHover={onNodeHover}
                onBackgroundClick={() => { setGroupId(null); if (focusIp) onNodeSelect?.(''); }}
              />
            </Suspense>
          </GraphErrorBoundary>
        )}

        {webgl && graph.nodes.length > 0 && (
          <>
            {legendKinds.length > 0 && (
              <div style={{ ...canvasNote, right: 10, top: 10, zIndex: 4, maxWidth: '46%', padding: '5px 9px', background: 'rgba(18,18,18,0.82)', pointerEvents: 'none' }}>
                <EntitySymbolLegend kinds={legendKinds} onDark style={{ gap: '3px 11px', justifyContent: 'flex-end' }} />
              </div>
            )}
            <div style={{ position: 'absolute', left: 10, bottom: 10, display: 'flex', gap: 4, zIndex: 5 }}>
              <button type="button" aria-label="Zoom in" title="Zoom in" style={canvasButton} onClick={() => apiRef.current?.zoom(1.25)}><Plus size={14} /></button>
              <button type="button" aria-label="Zoom out" title="Zoom out" style={canvasButton} onClick={() => apiRef.current?.zoom(0.8)}><Minus size={14} /></button>
              <button type="button" aria-label="Recentre" title="Recentre" style={canvasButton} onClick={() => apiRef.current?.recenter()}><Maximize2 size={13} /></button>
              {focusIp && (
                <AnimateIcon animateOnHover asChild>
                  <button type="button" style={{ ...canvasButton, width: 'auto', padding: '0 9px', gap: 5 }} onClick={() => onNodeSelect?.('')}>
                    <Cancel01 size={13} aria-hidden="true" />Clear selection
                  </button>
                </AnimateIcon>
              )}
            </div>

            {cue && (
              // Clicking retargets or removes this button under the pointer, so no mouseleave follows: end the hover here.
              <AnimateIcon animateOnHover asChild>
                <button type="button" onClick={() => { onNodeHover(null); onNodeSelect?.(cue.ip); }}
                  onMouseEnter={() => onNodeHover(cue.id)} onMouseLeave={() => onNodeHover(null)}
                  style={{
                    position: 'absolute', right: 10, bottom: 10, zIndex: 5, display: 'flex', alignItems: 'center', gap: 9,
                    padding: '8px 14px', borderRadius: 10, cursor: 'pointer', textAlign: 'left',
                    background: cue.id === graph.nextId ? nextColor : '#212121',
                    color: cue.id === graph.nextId ? '#0C0C0C' : COLORS.text,
                    border: `1px solid ${cue.id === graph.nextId ? nextColor : '#4d4d4d'}`,
                  }}>
                  <Search01 size={16} aria-hidden="true" />
                  <span>
                    <span style={{ display: 'block', fontSize: 13, fontWeight: 800 }}>
                      Investigate <span style={{ fontFamily: 'var(--font-mono)' }}>{cue.ip}</span>
                    </span>
                    <span style={{ display: 'block', fontSize: 10, fontWeight: 600, opacity: 0.8 }}>{cue.reason}</span>
                  </span>
                </button>
              </AnimateIcon>
            )}

            {(notHost || unreachable || (forwardPreview && !graph.links.some(l => l.kind === 'forward'))) && (
              <div role="status" style={{ ...canvasNote, left: '50%', top: 10, transform: 'translateX(-50%)', whiteSpace: 'nowrap' }}>
                {notHost
                  ? `${notHost} is a broadcast or multicast address, not a host.`
                  : unreachable
                  ? 'No observed connection from the current host to the selected one.'
                  : next ? (afterNext
                    ? 'The forecast names one hop. The host after next comes from observed connections.'
                    : 'The forecast names one hop only. No further path to preview.')
                  : 'No forecast path to preview.'}
              </div>
            )}
          </>
        )}

        {group?.members && (
          <div role="dialog" aria-label={`Hosts in ${group.ip}`} style={{ ...canvasNote, right: 10, top: 10, maxHeight: '60%', overflowY: 'auto', zIndex: 6, minWidth: 170 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <strong style={{ color: COLORS.text }}>{group.ip}</strong>
              <AnimateIcon animateOnHover asChild>
                <button type="button" aria-label="Close host list" style={{ ...canvasButton, marginLeft: 'auto', width: 22, height: 22 }} onClick={() => setGroupId(null)}><Cancel01 size={12} aria-hidden="true" /></button>
              </AnimateIcon>
            </div>
            {group.members.map(ip => (
              <button key={ip} type="button" onClick={() => { setGroupId(null); onNodeSelect?.(ip); }} style={rowButton}>{ip}</button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const ROLE_TEXT: Record<NonNullable<DecisionNode['role']>, string> = { next: 'Predicted next', afterNext: 'Then (after next)', victim: 'Victim', attacker: 'Suspicious', compromised: 'Compromised earlier' };

/** Plain list used when the canvas cannot be drawn. */
function HostList({ graph, reason, selectedIp, onSelect }: {
  graph: DecisionGraph; reason: string; selectedIp: string | undefined; onSelect: (ip: string) => void;
}) {
  const order = { next: 0, afterNext: 1, victim: 2, attacker: 3, compromised: 4 };
  const hosts = graph.nodes
    .flatMap(n => n.members ? n.members.map(ip => ({ ip, role: null, caption: 'Host' })) : [{ ip: n.ip, role: n.role, caption: n.caption }])
    .sort((a, b) => (a.role ? order[a.role] : 5) - (b.role ? order[b.role] : 5) || a.ip.localeCompare(b.ip, undefined, { numeric: true }));
  return (
    <div style={{ position: 'absolute', inset: 0, overflowY: 'auto', padding: 14, color: COLORS.textMuted, fontSize: 12 }}>
      <p role="status" style={{ marginTop: 0 }}>{reason}</p>
      {hosts.map(h => (
        <button key={h.ip} type="button" aria-pressed={h.ip === selectedIp} onClick={() => onSelect(h.ip)}
          style={{ ...rowButton, display: 'flex', justifyContent: 'space-between', gap: 12, background: h.ip === selectedIp ? '#212121' : 'transparent' }}>
          <span>{h.ip}</span>
          <span style={{ color: h.role === 'next' || h.role === 'afterNext' ? nextColorOf(graph) : h.role === 'victim' || h.role === 'compromised' ? COLORS.victim : h.role === 'attacker' ? COLORS.suspicious : COLORS.textMuted }}>
            {h.role === 'next' && <Crosshair size={11} style={{ marginRight: 4, verticalAlign: -1 }} />}
            {h.role ? ROLE_TEXT[h.role] : h.caption}
          </span>
        </button>
      ))}
    </div>
  );
}

const centred: CSSProperties = {
  position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 24, fontSize: 12, color: COLORS.textMuted,
};
const canvasButton: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, borderRadius: 7, cursor: 'pointer',
  border: '1px solid #363636', background: 'rgba(18,18,18,0.9)', color: '#D4D4D4', fontSize: 11,
};
const canvasNote: CSSProperties = {
  position: 'absolute', padding: '7px 10px', borderRadius: 8, border: '1px solid #363636', background: 'rgba(18,18,18,0.94)', color: '#D4D4D4', fontSize: 11,
};
const rowButton: CSSProperties = {
  display: 'block', width: '100%', textAlign: 'left', padding: '4px 6px', borderRadius: 5, border: 'none', cursor: 'pointer',
  background: 'transparent', color: '#E5E5E5', fontSize: 12, fontFamily: 'var(--font-mono)',
};
