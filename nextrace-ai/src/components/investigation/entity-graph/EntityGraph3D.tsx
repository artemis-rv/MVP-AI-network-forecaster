// NEXTRACE AI — 3D entity graph renderer (react-force-graph-3d + three).
// Lazy-loaded by LiveEntityGraph so three.js stays out of the main bundle. Reads only the live
// store's real nodes/edges (via the adapter); never fabricates devices, links or topology.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import ForceGraph3D, { type ForceGraphMethods, type LinkObject, type NodeObject } from 'react-force-graph-3d';
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { Search, Maximize, Minimize, Focus, Sparkles, Zap, ChevronsDownUp, ChevronsUpDown, Radio, Layers, Tag } from 'lucide-react';
import { buildGraphModel } from './adapter.ts';
import {
  buildRenderSpec, clusterAnchors, clusterNodeId, createRenderCache, forceCluster, reconcile,
  type RenderLink, type RenderNode,
} from './clusters.ts';
import { applyNodeState, animateNode, createNodeObject, nodeRadius, syncNode } from './geometry.ts';
import {
  createDashedLink, endpointId, linkArrowLength, linkColor, linkParticleColor, linkParticleSpeed, linkParticleWidth, linkParticles, linkWidth,
  updateDashedLink,
} from './edgeStyle.ts';
import { CANVAS_BG, EDGE_COLOR, EDGE_LABEL, KIND_COLOR, KIND_LABEL, ROLE_COLOR, ROLE_LABEL, THREAT_COLOR } from './palette.ts';
import { fitInView, isAttackPath } from './overlayLayout.ts';
import { LabelLayer, type LabelPassInput } from './labelPass.ts';
import { PERF } from './perf.ts';
import { EntityDetailsPanel } from './EntityDetailsPanel.tsx';
import type { AdapterRoles, EntityKind, GraphOverlays, RiskLevel } from './types.ts';

type GNode = NodeObject<RenderNode>;
type GLink = LinkObject<RenderNode, RenderLink>;
type Api = ForceGraphMethods<GNode, GLink>;

export interface EntityGraph3DProps {
  nodes: readonly unknown[];
  edges: readonly unknown[];
  running: boolean;
  focusIp?: string;
  onNodeSelect?: (ip: string) => void;
  roles?: AdapterRoles;
  riskByIp?: Readonly<Record<string, RiskLevel>>;
  overlays?: GraphOverlays;
  /** Extra controls rendered in the toolbar (the wrapper's 2D/3D switch). */
  toolbarExtra?: ReactNode;
}

/** The library stores each node's Three.js object on the node itself. */
const threeObjOf = (n: RenderNode | undefined) => (n as GNode | undefined)?.__threeObj as THREE.Object3D | undefined;

const KINDS: EntityKind[] = ['workstation', 'server', 'infrastructure', 'external', 'unknown'];
/** Screen padding for zoom-to-fit: leaves room for the labels hanging under the outer nodes. */
const FIT_PADDING = 70;

const btn = (active = false): React.CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', gap: 4, height: 26, padding: '0 8px', borderRadius: 6, fontSize: 11,
  border: `1px solid ${active ? '#38bdf8' : '#334155'}`, background: active ? 'rgba(56,189,248,0.15)' : 'rgba(15,23,42,0.85)',
  color: active ? '#e0f2fe' : '#cbd5e1', cursor: 'pointer', whiteSpace: 'nowrap',
});

export default function EntityGraph3D({ nodes, edges, running, focusIp, onNodeSelect, roles, riskByIp, overlays, toolbarExtra }: EntityGraph3DProps) {
  const fgRef = useRef<Api | undefined>(undefined);
  const wrapRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const cacheRef = useRef(createRenderCache());

  const [size, setSize] = useState({ w: 0, h: 0 });
  const [clusterPref, setClusterPref] = useState<Record<string, boolean>>({});
  const [defaultMode, setDefaultMode] = useState<'auto' | 'expanded' | 'collapsed'>('auto');
  const [hiddenKinds, setHiddenKinds] = useState<ReadonlySet<EntityKind>>(new Set());
  const [threatsOnly, setThreatsOnly] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hover, setHover] = useState<{ kind: 'node'; node: RenderNode } | { kind: 'link'; link: RenderLink } | null>(null);
  const [particlesOn, setParticlesOn] = useState(true);
  const [bloomOn, setBloomOn] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [labelsOn, setLabelsOn] = useState(true);
  const [attrTick, setAttrTick] = useState(0);

  // ── Data → model → render spec ────────────────────────────────────────────
  const model = useMemo(() => buildGraphModel({ nodes, edges, roles, riskByIp, overlays }), [nodes, edges, roles, riskByIp, overlays]);
  const anchors = useMemo(() => clusterAnchors(model.clusters), [model.clusters]);
  const anchorsRef = useRef(anchors);
  anchorsRef.current = anchors;

  const expanded = useMemo(() => {
    const auto = defaultMode === 'expanded' || (defaultMode === 'auto' && model.entities.length <= PERF.autoCollapseAbove);
    return new Set(model.clusters.filter(c => clusterPref[c.id] ?? auto).map(c => c.id));
  }, [model.clusters, model.entities.length, clusterPref, defaultMode]);

  const spec = useMemo(() => buildRenderSpec(model, { expanded, hiddenKinds, threatsOnly }), [model, expanded, hiddenKinds, threatsOnly]);
  const rec = useMemo(() => reconcile(cacheRef.current, spec, anchors), [spec, anchors]);
  const structureKey = cacheRef.current.structureKey;
  // A new graphData object only when the id sets change: live counter updates must not reheat the layout.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const graphData = useMemo(() => ({ nodes: rec.nodes as GNode[], links: rec.links as GLink[] }), [structureKey]);

  // Attribute-only refresh (packet counts, suspicious flags), throttled.
  const lastAttr = useRef(0);
  useEffect(() => {
    if (rec.structureChanged) return;
    const now = performance.now();
    const wait = Math.max(0, PERF.attributeRefreshMs - (now - lastAttr.current));
    const t = window.setTimeout(() => { lastAttr.current = performance.now(); setAttrTick(x => x + 1); }, wait);
    return () => window.clearTimeout(t);
  }, [rec]);

  const nodeCount = graphData.nodes.length;
  const linkCount = graphData.links.length;
  const bloomActive = bloomOn && nodeCount <= PERF.bloomMaxNodes;
  const particlesActive = particlesOn && linkCount <= PERF.particleMaxLinks;

  // ── Selection / hover highlight ───────────────────────────────────────────
  const selectedNode = selectedId ? cacheRef.current.nodes.get(selectedId) ?? null : null;
  const hoverId = hover?.kind === 'node' ? hover.node.id : null;
  /** Hovering previews a host's neighbourhood; otherwise the selection is the focus. */
  const focusId = hoverId ?? selectedId;
  const highlight = useMemo(() => {
    if (!focusId || !cacheRef.current.nodes.has(focusId)) return null;
    const ns = new Set<string>([focusId]);
    const ls = new Set<string>();
    for (const l of rec.links) {
      const s = endpointId(l.source), t = endpointId(l.target);
      if (s === focusId || t === focusId) { ls.add(l.id); ns.add(s); ns.add(t); }
    }
    return { nodes: ns, links: ls };
  }, [focusId, rec]);

  /** Observed links between the forecast's suspicious host and its victim (as the 2D graph draws them). */
  const attack = useMemo(() => {
    const ids = new Set<string>();
    const nodesById = cacheRef.current.nodes;
    for (const l of rec.links) {
      if (l.kind !== 'observed') continue;
      const s = nodesById.get(endpointId(l.source))?.entity?.role ?? null;
      const t = nodesById.get(endpointId(l.target))?.entity?.role ?? null;
      if (isAttackPath(s, t)) ids.add(l.id);
    }
    return ids;
  }, [rec]);
  const highlightRef = useRef(highlight);
  highlightRef.current = highlight;
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const bloomRef = useRef(bloomActive);
  bloomRef.current = bloomActive;

  const stateFor = (id: string) => (!highlightRef.current ? 'normal' : highlightRef.current.nodes.has(id) ? 'focus' : 'dim') as 'normal' | 'focus' | 'dim';
  const roleTargetRadius = (id: string) => nodeRadius(threeObjOf(cacheRef.current.nodes.get(id))) + 3;

  // Node objects are created once per node; highlight and threat are applied to them in place.
  const nodeThreeObject = useCallback((n: GNode) => {
    const obj = createNodeObject(n);
    applyNodeState(obj, stateFor(n.id), n.id === selectedRef.current, bloomRef.current);
    return obj;
  }, []);

  useEffect(() => {
    for (const n of rec.nodes) {
      const obj = threeObjOf(n);
      if (!obj) continue;
      syncNode(obj, n);
      applyNodeState(obj, stateFor(n.id), n.id === selectedId, bloomActive);
    }
  }, [rec, highlight, selectedId, bloomActive, attrTick]);

  // Motion for the selection ring and the forecast-role emblems; runs only while either exists.
  const animatedIds = useMemo(() => {
    const ids = rec.nodes.filter(n => n.entity?.role).map(n => n.id);
    if (selectedId && !ids.includes(selectedId)) ids.push(selectedId);
    return ids.join('\n');
  }, [rec, selectedId]);
  useEffect(() => {
    if (!animatedIds) return;
    const ids = animatedIds.split('\n');
    let raf = 0;
    const loop = (t: number) => {
      const q = fgRef.current?.camera()?.quaternion ?? null;
      for (const id of ids) animateNode(threeObjOf(cacheRef.current.nodes.get(id)), t, q);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [animatedIds]);

  // ── Link accessors (new identity → library re-applies styles, without reheating) ─────────
  // Width does not depend on the focus: a width change makes the library rebuild every link object.
  /* eslint-disable react-hooks/exhaustive-deps */
  const emphasis = useMemo(() => ({ highlighted: highlight?.links ?? null, attack }), [highlight, attack]);
  const accLinkColor = useCallback((l: GLink) => linkColor(l, emphasis), [emphasis, attrTick]);
  const accLinkWidth = useCallback((l: GLink) => linkWidth(l, attack), [attack, attrTick]);
  const accParticles = useCallback((l: GLink) => linkParticles(l, emphasis, particlesActive), [emphasis, particlesActive, attrTick]);
  const accParticleColor = useCallback((l: GLink) => linkParticleColor(l, attack), [attack]);
  const accArrowLength = useCallback((l: GLink) => linkArrowLength(l, attack), [attack]);
  /* eslint-enable react-hooks/exhaustive-deps */
  const accLinkObject = useCallback((l: GLink) => createDashedLink(l) as THREE.Object3D, []);
  const accLinkPosition = useCallback(
    (obj: THREE.Object3D, coords: { start: { x: number; y: number; z: number }; end: { x: number; y: number; z: number } }, l: LinkObject) => {
      const rl = l as unknown as RenderLink;
      return rl.kind === 'predicted' ? updateDashedLink(obj, coords, rl, roleTargetRadius(endpointId(rl.target))) : false;
    },
    [],
  );

  // ── Text overlay (labels, zones) — inputs read by the label pass loop ────
  const labelInput = useRef<Omit<LabelPassInput, 'camera' | 'width' | 'height' | 'reserved'> | null>(null);
  const layerRef = useRef<LabelLayer | null>(null);
  labelInput.current = {
    nodes: rec.nodes,
    links: rec.links,
    clusters: model.clusters,
    selectedId,
    hoverId,
    highlight,
    attack,
    maxNodeLabels: labelsOn ? PERF.maxNodeLabels : 0,
    maxEdgeLabels: PERF.maxEdgeLabels,
    showEdgeLabels: labelsOn && linkCount <= PERF.edgeLabelMaxLinks,
    showZones: true,
  };

  /**
   * Frame every node, label and group zone (the library's zoomToFit only sees node centres, which
   * left zones and labels cut off). Keeps the current viewing direction.
   */
  const frameAll = useCallback((ms: number) => {
    const fg = fgRef.current, ext = layerRef.current?.extents, box = wrapRef.current;
    if (!fg) return;
    if (!ext?.length || !box) { fg.zoomToFit(ms, FIT_PADDING); return; }
    const cam = fg.camera() as THREE.PerspectiveCamera;
    const target = (fg.controls() as { target?: THREE.Vector3 }).target ?? new THREE.Vector3();
    const back = new THREE.Vector3().subVectors(cam.position, target);
    if (back.lengthSq() < 1e-6) back.set(0, 0, 1);
    back.normalize();
    const right = new THREE.Vector3().crossVectors(cam.up, back);
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
    right.normalize();
    const up = new THREE.Vector3().crossVectors(back, right).normalize();
    const pivot = new THREE.Vector3();
    for (const e of ext) pivot.add(new THREE.Vector3(e.center.x, e.center.y, e.center.z));
    pivot.divideScalar(ext.length);
    const rel = new THREE.Vector3();
    const items = ext.map(e => {
      rel.set(e.center.x, e.center.y, e.center.z).sub(pivot);
      return { x: rel.dot(right), y: rel.dot(up), z: rel.dot(back), r: e.radius };
    });
    // The toolbar covers the top ~48px: fit into the area below it.
    const usableH = Math.max(120, box.clientHeight - 52);
    const tanV = Math.tan((cam.fov * Math.PI) / 360) * (usableH / box.clientHeight);
    const tanH = Math.tan((cam.fov * Math.PI) / 360) * (box.clientWidth / box.clientHeight);
    const f = fitInView(items, tanH, tanV, 1.04);
    if (!f) return;
    // Aim slightly above the graph so it centres in the free area below the toolbar (26px = half its height).
    const toolbarShift = (26 / (box.clientHeight / 2)) * Math.tan((cam.fov * Math.PI) / 360) * f.d;
    const center = pivot.clone().addScaledVector(right, f.cx).addScaledVector(up, f.cy + toolbarShift);
    const pos = center.clone().addScaledVector(back, f.d);
    fg.cameraPosition({ x: pos.x, y: pos.y, z: pos.z }, { x: center.x, y: center.y, z: center.z }, ms);
  }, []);

  // ── Engine, forces, bloom ─────────────────────────────────────────────────
  const fitPending = useRef(true);
  /** Auto-fit follows the graph as it grows until the user moves the camera; the Fit button re-enables it. */
  const autoFit = useRef(true);
  const bloomPass = useRef<UnrealBloomPass | null>(null);
  const outputPass = useRef<OutputPass | null>(null);
  const mounted = useRef(false);
  const hasEntities = model.entities.length > 0;
  const ready = hasEntities && size.w > 0 && size.h > 0;

  // Runs when the canvas mounts (and again if it is re-created after the graph empties).
  useEffect(() => {
    const fg = fgRef.current;
    if (!ready || !fg) return;
    mounted.current = true;
    fitPending.current = true;
    fg.d3Force('cluster', forceCluster(() => anchorsRef.current, 0.18));
    const charge = fg.d3Force('charge') as { strength?: (v: number) => unknown } | undefined;
    charge?.strength?.(-90);
    // Links inside a logical group pull normally; links between groups pull weakly, so each group
    // settles around its own anchor and the zones stay apart.
    const link = fg.d3Force('link') as { distance?: (v: unknown) => unknown; strength?: (v: unknown) => unknown } | undefined;
    const sameGroup = (l: GLink) => typeof l.source === 'object' && typeof l.target === 'object' && l.source.clusterId === l.target.clusterId;
    link?.distance?.((l: GLink) => (sameGroup(l) ? 34 : 70));
    link?.strength?.((l: GLink) => (sameGroup(l) ? 0.7 : 0.06));

    const renderer = fg.renderer();
    // Paint the background through the scene: the library's clear colour is not carried correctly
    // through the composer's render target, which showed as a washed-out canvas with bloom on.
    fg.scene().background = new THREE.Color(CANVAS_BG);
    const composer = fg.postProcessingComposer();
    const el = wrapRef.current;
    // Subtle glow: only the selection ring and particles are bright enough to pass the threshold.
    const bloom = new UnrealBloomPass(new THREE.Vector2(el?.clientWidth || 800, el?.clientHeight || 500), 0.35, 0.3, 0.92);
    const output = new OutputPass();
    composer.addPass(bloom);
    composer.addPass(output);
    bloomPass.current = bloom;
    outputPass.current = output;
    // Frame the graph early, then again once the first layout has spread out (live updates may keep the engine warm).
    const firstFit = window.setTimeout(() => { if (autoFit.current) frameAll(300); }, 450);
    const fitTimer = window.setTimeout(() => { if (fitPending.current) { fitPending.current = false; frameAll(700); } }, 1600);

    // Labels / zones: a light pass ~12×/s (projection + declutter), independent of React renders.
    const layer = new LabelLayer(fg.scene());
    layerRef.current = layer;
    let raf = 0, last = 0;
    const pass = (t: number) => {
      raf = requestAnimationFrame(pass);
      if (t - last < 80) return;
      last = t;
      const input = labelInput.current, box = wrapRef.current;
      if (!input || !box) return;
      const origin = box.getBoundingClientRect();
      const reserved = [...box.querySelectorAll('[data-graph-chrome]')].map(el => {
        const r = el.getBoundingClientRect();
        return { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height };
      }).filter(r => r.w > 0 && r.h > 0);
      layer.run({ ...input, reserved, camera: fg.camera() as THREE.PerspectiveCamera, width: box.clientWidth, height: box.clientHeight });
    };
    raf = requestAnimationFrame(pass);
    const controls = fg.controls() as { addEventListener?: (t: string, f: () => void) => void; removeEventListener?: (t: string, f: () => void) => void };
    const onUserCamera = () => { autoFit.current = false; };
    controls.addEventListener?.('start', onUserCamera);

    return () => {
      mounted.current = false;
      window.clearTimeout(fitTimer);
      window.clearTimeout(firstFit);
      cancelAnimationFrame(raf);
      layer.dispose();
      layerRef.current = null;
      controls.removeEventListener?.('start', onUserCamera);
      composer.removePass(bloom);
      composer.removePass(output);
      bloom.dispose();
      output.dispose();
      bloomPass.current = null;
      outputPass.current = null;
      // The library disposes scene, controls, renderer and composer in its own unmount; after that
      // release the GPU context explicitly so repeated mounts never exhaust the browser's context limit.
      // (Skipped when React re-runs the effect without unmounting — StrictMode.)
      window.setTimeout(() => { if (!mounted.current) renderer.forceContextLoss(); }, 0);
    };
  }, [ready, frameAll]);

  useEffect(() => {
    if (bloomPass.current) bloomPass.current.enabled = bloomActive;
    if (outputPass.current) outputPass.current.enabled = bloomActive;
  }, [bloomActive, ready]);

  // ── Size / fullscreen ─────────────────────────────────────────────────────
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize(s => (Math.abs(s.w - width) < 1 && Math.abs(s.h - height) < 1 ? s : { w: Math.floor(width), h: Math.floor(height) }));
    });
    ro.observe(el);
    const onFs = () => setFullscreen(document.fullscreenElement === el);
    document.addEventListener('fullscreenchange', onFs);
    return () => { ro.disconnect(); document.removeEventListener('fullscreenchange', onFs); };
  }, []);

  const toggleFullscreen = () => {
    const el = wrapRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.();
  };

  // ── Camera ────────────────────────────────────────────────────────────────

  const flyTo = useCallback((n: RenderNode) => {
    const fg = fgRef.current;
    if (!fg || n.x === undefined || n.y === undefined || n.z === undefined) return false;
    const dist = n.kind === 'cluster' ? 160 : 90;
    const len = Math.hypot(n.x, n.y, n.z);
    const pos = len < 1 ? { x: 0, y: 0, z: dist } : { x: n.x * (1 + dist / len), y: n.y * (1 + dist / len), z: n.z * (1 + dist / len) };
    fg.cameraPosition(pos, { x: n.x, y: n.y, z: n.z }, 900);
    return true;
  }, []);

  const fit = useCallback(() => { autoFit.current = true; frameAll(700); }, [frameAll]);

  // New hosts or links: refit shortly after the layout has absorbed them (unless the user took the camera).
  useEffect(() => {
    if (!rec.structureChanged || !autoFit.current || selectedRef.current) return;
    const t = window.setTimeout(() => { if (autoFit.current && !selectedRef.current) frameAll(700); }, 1400);
    return () => window.clearTimeout(t);
  }, [rec, frameAll]);

  const pendingFly = useRef<string | null>(null);
  useEffect(() => {
    const id = pendingFly.current;
    if (!id) return;
    const n = cacheRef.current.nodes.get(id);
    if (n && flyTo(n)) pendingFly.current = null;
  }, [rec, flyTo]);

  // ── Selection actions ─────────────────────────────────────────────────────
  const selectEntity = useCallback((entityId: string, notify = true) => {
    const e = model.entities.find(x => x.id === entityId);
    if (!e) return;
    if (!expanded.has(e.clusterId)) setClusterPref(p => ({ ...p, [e.clusterId]: true }));
    if (hiddenKinds.has(e.kind)) setHiddenKinds(s => { const n = new Set(s); n.delete(e.kind); return n; });
    if (threatsOnly && e.threat === 'none' && !e.role) setThreatsOnly(false);
    setSelectedId(e.id);
    const n = cacheRef.current.nodes.get(e.id);
    if (!(n && flyTo(n))) pendingFly.current = e.id;
    if (notify) onNodeSelect?.(e.ip);
  }, [model.entities, expanded, hiddenKinds, threatsOnly, flyTo, onNodeSelect]);

  const clearSelection = useCallback(() => {
    if (!selectedRef.current) return;
    setSelectedId(null);
    onNodeSelect?.('');
  }, [onNodeSelect]);

  // External focus (page selection, URL ?ip=…): select and fly, without echoing back.
  useEffect(() => {
    if (!focusIp) return;
    const e = model.entities.find(x => x.ip === focusIp);
    if (!e || selectedRef.current === e.id) return;
    selectEntity(e.id, false);
  }, [focusIp, model.entities, selectEntity]);

  const onNodeClick = useCallback((n: GNode) => {
    if (n.kind === 'cluster') { setSelectedId(n.id); flyTo(n); return; }
    selectEntity(n.id);
  }, [selectEntity, flyTo]);

  // Layout changes the user asked for (collapse/expand) always refit once the new layout has spread.
  const refitTimer = useRef(0);
  const refitSoon = useCallback(() => {
    window.clearTimeout(refitTimer.current);
    refitTimer.current = window.setTimeout(fit, 1200);
  }, [fit]);
  useEffect(() => () => window.clearTimeout(refitTimer.current), []);

  const toggleCluster = useCallback((clusterId: string) => {
    setClusterPref(p => ({ ...p, [clusterId]: !expanded.has(clusterId) }));
    if (selectedRef.current === clusterNodeId(clusterId)) setSelectedId(null);
    refitSoon();
  }, [expanded, refitSoon]);

  const setAll = (mode: 'expanded' | 'collapsed') => { setDefaultMode(mode); setClusterPref({}); setSelectedId(null); refitSoon(); };

  // ── Search ────────────────────────────────────────────────────────────────
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return model.entities.filter(e => e.ip.toLowerCase().includes(q) || e.label.toLowerCase().includes(q)).slice(0, 8);
  }, [query, model.entities]);

  // ── Hover tooltip (plain text; position updated without re-rendering) ────
  const onPointerMove = (ev: React.PointerEvent) => {
    const tip = tipRef.current, box = wrapRef.current?.getBoundingClientRect();
    if (!tip || !box) return;
    tip.style.transform = `translate(${ev.clientX - box.left + 14}px, ${ev.clientY - box.top + 14}px)`;
  };

  // ── Render ────────────────────────────────────────────────────────────────
  const clusterCount = model.clusters.length;
  return (
    <div
      ref={wrapRef}
      role="region"
      aria-label="3D network entity graph"
      onPointerMove={onPointerMove}
      onPointerLeave={() => setHover(null)}
      style={{ flex: 1, minHeight: 260, position: 'relative', overflow: 'hidden', borderRadius: fullscreen ? 0 : 12, border: '1px solid #1e293b', background: CANVAS_BG }}
    >
      {!hasEntities && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 8 }}>
          <Radio size={28} color="#475569" />
          <span style={{ fontSize: 12, color: '#94a3b8' }}>
            {running ? 'Entities will appear as traffic is observed…' : 'Start a session to discover network entities.'}
          </span>
        </div>
      )}

      {ready && (
        <ForceGraph3D<RenderNode, RenderLink>
          ref={fgRef}
          width={size.w}
          height={size.h}
          graphData={graphData}
          backgroundColor={CANVAS_BG}
          showNavInfo={false}
          controlType="orbit"
          rendererConfig={{ antialias: true, alpha: false, powerPreference: 'high-performance' }}
          nodeId="id"
          nodeThreeObject={nodeThreeObject}
          nodeThreeObjectExtend={false}
          linkColor={accLinkColor}
          linkWidth={accLinkWidth}
          linkOpacity={0.9}
          linkThreeObject={accLinkObject}
          linkThreeObjectExtend={false}
          linkPositionUpdate={accLinkPosition}
          linkDirectionalParticles={accParticles}
          linkDirectionalParticleSpeed={linkParticleSpeed}
          linkDirectionalParticleWidth={linkParticleWidth}
          linkDirectionalParticleColor={accParticleColor}
          linkDirectionalArrowLength={accArrowLength}
          linkDirectionalArrowRelPos={0.78}
          linkDirectionalArrowColor={() => EDGE_COLOR.attack}
          warmupTicks={PERF.warmupTicks}
          d3AlphaDecay={0.045}
          cooldownTicks={PERF.cooldownTicks}
          onEngineStop={() => { if (fitPending.current) { fitPending.current = false; fit(); } }}
          onNodeClick={onNodeClick}
          onNodeHover={(n: GNode | null) => setHover(n ? { kind: 'node', node: n } : null)}
          onLinkHover={(l: GLink | null) => setHover(l ? { kind: 'link', link: l } : null)}
          onBackgroundClick={clearSelection}
        />
      )}

      {/* Toolbar */}
      <div style={{ position: 'absolute', top: 10, left: 10, right: 10, display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', zIndex: 11, pointerEvents: 'none' }}>
        <div data-graph-chrome style={{ position: 'relative', pointerEvents: 'auto' }}>
          <div style={{ ...btn(), padding: '0 6px', cursor: 'text' }}>
            <Search size={12} />
            <input
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && matches[0]) { selectEntity(matches[0].id); setQuery(''); } if (e.key === 'Escape') setQuery(''); }}
              placeholder="Find IP or host…"
              aria-label="Search entities by IP or label"
              maxLength={64}
              style={{ background: 'transparent', border: 'none', outline: 'none', color: '#e2e8f0', fontSize: 11, width: 130 }}
            />
          </div>
          {matches.length > 0 && (
            <div role="listbox" style={{ position: 'absolute', top: 30, left: 0, width: 240, background: '#0f172a', border: '1px solid #334155', borderRadius: 8, padding: 4, zIndex: 20 }}>
              {matches.map(m => (
                <button key={m.id} type="button" role="option" aria-selected={false} onClick={() => { selectEntity(m.id); setQuery(''); }}
                  style={{ display: 'flex', width: '100%', justifyContent: 'space-between', gap: 6, padding: '4px 6px', fontSize: 11, background: 'transparent', border: 'none', color: '#cbd5e1', cursor: 'pointer', textAlign: 'left' }}>
                  <span style={{ fontFamily: 'var(--font-mono)' }}>{m.ip}</span>
                  <span style={{ color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 110 }}>{m.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div data-graph-chrome style={{ display: 'flex', gap: 4, pointerEvents: 'auto', flexWrap: 'wrap' }}>
          {KINDS.map(k => {
            const on = !hiddenKinds.has(k);
            return (
              <button key={k} type="button" aria-pressed={on} title={`${on ? 'Hide' : 'Show'} ${KIND_LABEL[k]}`}
                onClick={() => setHiddenKinds(s => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; })}
                style={{ ...btn(on), opacity: on ? 1 : 0.55 }}>
                <span style={{ width: 8, height: 8, borderRadius: 2, background: KIND_COLOR[k] }} />{KIND_LABEL[k]}
              </button>
            );
          })}
          <button type="button" aria-pressed={threatsOnly} onClick={() => setThreatsOnly(v => !v)} style={btn(threatsOnly)} title="Show only entities with findings or a forecast role">
            <span style={{ width: 8, height: 8, borderRadius: 99, border: `2px solid ${THREAT_COLOR.high}` }} />Threats only
          </button>
        </div>

        <div data-graph-chrome style={{ marginLeft: 'auto', display: 'flex', gap: 4, pointerEvents: 'auto' }}>
          <button type="button" onClick={() => setAll('expanded')} style={btn()} title="Expand all groups" aria-label="Expand all groups"><ChevronsUpDown size={12} /></button>
          <button type="button" onClick={() => setAll('collapsed')} style={btn()} title="Collapse all groups" aria-label="Collapse all groups"><ChevronsDownUp size={12} /></button>
          <button type="button" onClick={fit} style={btn()} title="Fit graph to view" aria-label="Fit graph to view"><Focus size={12} /></button>
          <button type="button" aria-pressed={particlesOn} onClick={() => setParticlesOn(v => !v)} style={btn(particlesActive)}
            title={linkCount > PERF.particleMaxLinks ? `Traffic particles off above ${PERF.particleMaxLinks} links` : 'Traffic particles'} aria-label="Toggle traffic particles"><Zap size={12} /></button>
          <button type="button" aria-pressed={bloomOn} onClick={() => setBloomOn(v => !v)} style={btn(bloomActive)}
            title={nodeCount > PERF.bloomMaxNodes ? `Glow off above ${PERF.bloomMaxNodes} nodes` : 'Glow (bloom)'} aria-label="Toggle glow"><Sparkles size={12} /></button>
          <button type="button" aria-pressed={labelsOn} onClick={() => setLabelsOn(v => !v)} style={btn(labelsOn)} title="Labels" aria-label="Toggle labels"><Tag size={12} /></button>
          <button type="button" aria-pressed={legendOpen} aria-expanded={legendOpen} onClick={() => setLegendOpen(v => !v)} style={btn(legendOpen)} title="Legend" aria-label="Toggle legend"><Layers size={12} /></button>
          <button type="button" onClick={toggleFullscreen} style={btn(fullscreen)} title="Fullscreen" aria-label="Toggle fullscreen">
            {fullscreen ? <Minimize size={12} /> : <Maximize size={12} />}
          </button>
          {toolbarExtra}
        </div>
      </div>

      {/* Status line */}
      <div data-graph-chrome style={{ position: 'absolute', left: 10, bottom: 10, fontSize: 10, color: '#64748b', zIndex: 10, pointerEvents: 'none' }}>
        {model.entities.length} hosts · {model.edges.length} links · {clusterCount} logical group{clusterCount === 1 ? '' : 's'}
        {nodeCount !== model.entities.length && ` · ${nodeCount} shown`}
        {(model.dropped.nodes > 0 || model.dropped.edges > 0) && ` · ${model.dropped.nodes + model.dropped.edges} malformed record(s) skipped`}
        {running && <span style={{ color: 'var(--color-live, #22c55e)', marginLeft: 6 }}>● live</span>}
      </div>

      {/* Legend (opened from the toolbar; compact, closes on demand so it never hides the graph) */}
      {legendOpen && (
        <div data-graph-chrome role="dialog" aria-label="Graph legend" style={{ position: 'absolute', top: 44, right: 10, zIndex: 12, background: 'rgba(15,23,42,0.94)', border: '1px solid #1e293b', borderRadius: 8, padding: '8px 10px', color: '#cbd5e1', fontSize: 10, width: 236, display: 'grid', gap: 6 }}>
          <LegendSection title="Forecast path (only coloured traffic)">
            <LegendRow swatch={<span style={{ color: ROLE_COLOR.suspicious, fontSize: 12, lineHeight: 1 }}>✸</span>} label={ROLE_LABEL.suspicious} hint="red device + spiked marker" />
            <LegendRow swatch={<span style={{ color: ROLE_COLOR.victim, fontSize: 12, lineHeight: 1 }}>◎</span>} label={ROLE_LABEL.victim} hint="orange device + target" />
            <LegendRow swatch={<span style={{ color: ROLE_COLOR.next, fontSize: 12, lineHeight: 1 }}>▼</span>} label={ROLE_LABEL.next} hint="yellow device + arrow" />
            <LegendRow swatch={<span style={{ width: 16, height: 2, background: EDGE_COLOR.attack }} />} label="Attacker → victim" />
            <LegendRow swatch={<span style={{ width: 16, height: 0, borderTop: `2px dashed ${EDGE_COLOR.predicted}` }} />} label="Victim → next (predicted)" />
            <LegendRow swatch={<span style={{ width: 16, height: 1, background: EDGE_COLOR.observed }} />} label="Other observed traffic" />
          </LegendSection>
          <LegendSection title="Device (symbol)">
            {([['workstation', 'laptop'], ['server', 'rack'], ['infrastructure', 'disc + antennas'], ['external', 'globe'], ['unknown', 'sphere'], ['cluster', 'large sphere']] as const).map(([k, shape]) => (
              <LegendRow key={k} swatch={<span style={{ width: 9, height: 9, borderRadius: 2, background: KIND_COLOR[k] }} />} label={KIND_LABEL[k]} hint={shape} />
            ))}
            <span style={{ color: '#64748b', lineHeight: 1.35 }}>Hover a host for its role, kind, findings and traffic.</span>
          </LegendSection>
          <LegendSection title="Logical groups">
            {(['internal', 'external', 'unknown'] as const).map(z => (
              <LegendRow key={z} swatch={<span style={{ width: 10, height: 10, borderRadius: 99, border: '1px dashed #64748b' }} />}
                label={z === 'internal' ? 'Internal /24 prefix' : z === 'external' ? 'External (internet)' : 'Unknown'} />
            ))}
            <span style={{ color: '#64748b', lineHeight: 1.35 }}>Grouped by address prefix — not verified subnets or physical topology.</span>
          </LegendSection>
        </div>
      )}

      {/* Tooltip */}
      <div ref={tipRef} aria-hidden style={{ position: 'absolute', top: 0, left: 0, pointerEvents: 'none', zIndex: 13, display: hover ? 'block' : 'none', background: 'rgba(2,6,23,0.92)', border: '1px solid #334155', borderRadius: 6, padding: '5px 8px', fontSize: 11, color: '#e2e8f0', maxWidth: 260 }}>
        {hover?.kind === 'node' && (
          <>
            <div style={{ fontWeight: 700, fontFamily: hover.node.entity ? 'var(--font-mono)' : undefined }}>{hover.node.entity?.ip ?? hover.node.label}</div>
            <div style={{ color: '#94a3b8' }}>
              {hover.node.entity ? `${hover.node.entity.label || KIND_LABEL[hover.node.kind]}` : `${hover.node.memberCount} hosts · click for details`}
            </div>
          </>
        )}
        {hover?.kind === 'link' && (
          <>
            <div style={{ fontWeight: 700 }}>{hover.link.kind === 'observed' ? hover.link.protocols.join(', ') : EDGE_LABEL[hover.link.kind]}</div>
            <div style={{ color: '#94a3b8' }}>
              {hover.link.kind === 'observed'
                ? `${hover.link.packetCount.toLocaleString()} packets${hover.link.suspicious ? ' · suspicious' : ''}${hover.link.edgeIds.length > 1 ? ` · ${hover.link.edgeIds.length} flows` : ''}`
                : hover.link.note ?? ''}
            </div>
          </>
        )}
      </div>

      {selectedNode && (
        <EntityDetailsPanel
          node={selectedNode}
          model={model}
          onClose={clearSelection}
          onSelectEntity={id => selectEntity(id)}
          onToggleCluster={toggleCluster}
          clusterExpanded={expanded.has(selectedNode.clusterId)}
        />
      )}
    </div>
  );
}

function LegendSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div style={{ display: 'grid', gap: 3 }}>
      <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: 0.6, textTransform: 'uppercase', color: '#64748b' }}>{title}</span>
      {children}
    </div>
  );
}

function LegendRow({ swatch, label, hint }: { swatch: ReactNode; label: string; hint?: string }) {
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <span style={{ width: 16, display: 'inline-flex', justifyContent: 'center' }}>{swatch}</span>
      {label}{hint && <span style={{ color: '#64748b' }}>({hint})</span>}
    </span>
  );
}
