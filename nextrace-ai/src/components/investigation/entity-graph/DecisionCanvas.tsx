// NEXTRACE AI — WebGL renderer of the decision graph (Reagraph), loaded lazily by LiveEntityGraph.
//
// Reagraph supplies the canvas, camera, node picking and labels; positions come from decisionLayout
// (handed over through the custom layout, so nothing is simulated here). Links are drawn as this
// component's own meshes: Reagraph's edges share one opacity and cannot trace themselves.
//
// The canvas renders on demand. Frames are requested for a short burst after a change, and while the
// predicted host's glow is breathing; otherwise nothing is redrawn.

import { Suspense, useCallback, useEffect, useImperativeHandle, useMemo, useRef, type RefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { GraphCanvas, Label, darkTheme, type GraphCanvasRef, type InternalGraphPosition, type LayoutOverrides, type NodeRendererProps, type Theme } from 'reagraph';
import { Quaternion, Shape, Vector3, type Group, type Mesh, type MeshBasicMaterial } from 'three';
import monoFontUrl from '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff?url';
import monoBoldUrl from '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff?url';
import { COLORS, type DecisionGraph, type DecisionNode, type LinkStyle, type NodeShape, type NodeStyle } from './decision.ts';
import { ENTITY_SYMBOLS, symbolExtent } from '../../../lib/entitySymbols.ts';
import type { Point } from './decisionLayout.ts';

export type GraphView = '2d' | 'radial' | '3d';
export interface CanvasApi { zoom: (factor: number) => void; recenter: () => void }

export interface DecisionCanvasProps {
  graph: DecisionGraph;
  positions: ReadonlyMap<string, Point>;
  nodeStyles: ReadonlyMap<string, NodeStyle>;
  links: LinkStyle[];
  view: GraphView;
  width: number;
  height: number;
  /** Zone divider x, when external and internal hosts are both shown. */
  divider: number | null;
  /** Extra label line for the hovered or selected node. */
  details: ReadonlyMap<string, string>;
  /** Set once, when the predicted path is first drawn (performance.now): drives the one-time trace and pulse. */
  introRef: RefObject<number | null>;
  glowing: boolean;
  reducedMotion: boolean;
  apiRef: RefObject<CanvasApi | null>;
  onNodeClick: (id: string) => void;
  onNodeHover: (id: string | null) => void;
  onBackgroundClick: () => void;
}

const SETTLE_MS = 360;
const TRACE_DELAY_MS = 380;
const TRACE_MS = 500;
const PULSE_MS = 700;

const THEME: Theme = { ...darkTheme, canvas: { background: COLORS.bg, fog: null } };
const NO_EDGES: never[] = [];
const NONE: string[] = [];
/** Positions travel on the node itself, so the layout needs no state of its own. */
const LAYOUT = {
  getNodePosition: (id: string, args: { graph: { getNodeAttributes: (id: string) => { data: { pos: Point } } } }) =>
    ({ ...args.graph.getNodeAttributes(id).data.pos }) as unknown as InternalGraphPosition,
} as unknown as LayoutOverrides;

const noRaycast = () => null;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** `color` laid over the canvas background at `alpha`, as a solid colour. */
function tint(color: string, alpha: number): string {
  const part = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map(i => Math.round(part(COLORS.bg, i) * (1 - alpha) + part(color, i) * alpha).toString(16).padStart(2, '0')).join('')}`;
}

/** Canvas text stays within the bundled latin font: anything else would make the text engine fetch a fallback. */
function safeText(s: string): string {
  const clean = s.replace(/[^\x20-\x7E\xB7]/g, '?');
  return clean.length > 16 ? `${clean.slice(0, 8)}..${clean.slice(-6)}` : clean;
}

function roundedRect(w: number, h: number, r: number): Shape {
  const s = new Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

/**
 * Unlit and without depth test, so draw order alone decides what covers what: links (-12..-10), node parts
 * (-6..-1), then text (0). No <group> here sets renderOrder: three.js would sort by the group first.
 */
const Paint = ({ color, opacity }: { color: string; opacity: number }) => (
  <meshBasicMaterial color={color} opacity={opacity} transparent depthTest={false} depthWrite={false} />
);

/** Body of a host symbol (lib/entitySymbols.ts): circle radius r, square side 1.7r, diamond half-diagonal 1.3r. */
function Body({ shape, r }: { shape: NodeShape; r: number }) {
  switch (shape) {
    case 'square': return <planeGeometry args={[r * 1.7, r * 1.7]} />;
    case 'diamond': return <circleGeometry args={[r * 1.3, 4]} />;
    default: return <circleGeometry args={[r, 40]} />;
  }
}

/** A ring of short dashes: the mark of a predicted host. */
function DashedRing({ inner, outer, color, opacity, dashes = 18 }: { inner: number; outer: number; color: string; opacity: number; dashes?: number }) {
  const step = (Math.PI * 2) / dashes;
  return (
    <>
      {Array.from({ length: dashes }, (_, i) => (
        <mesh key={i} renderOrder={-5} raycast={noRaycast}>
          <ringGeometry args={[inner, outer, 3, 1, i * step, step * 0.58]} />
          <Paint color={color} opacity={opacity} />
        </mesh>
      ))}
    </>
  );
}

/** A mono label. Drawn at 10 units and scaled, so an address never wraps inside Reagraph's label width. */
function Text({ text, y, size, color, opacity, bold }: { text: string; y: number; size: number; color: string; opacity: number; bold?: boolean }) {
  return (
    <group position={[0, y, 0]} scale={size / 10}>
      <Suspense fallback={null}>
        <Label text={safeText(text)} fontSize={10} fontUrl={bold ? monoBoldUrl : monoFontUrl} color={color} opacity={opacity} stroke={COLORS.bg} />
      </Suspense>
    </group>
  );
}

function NodeGlyph({ node, style, detail, introRef, glowing, reducedMotion, billboard }: {
  node: DecisionNode; style: NodeStyle; detail: string | undefined;
  introRef: RefObject<number | null>; glowing: boolean; reducedMotion: boolean; billboard: boolean;
}) {
  const root = useRef<Group>(null);
  const bornAt = useRef<number | null>(null);
  const halo = useRef<MeshBasicMaterial>(null);
  const pulse = useRef<Mesh>(null);
  const pill = useMemo(() => roundedRect(42, 17, 8.5), []);
  const smallPill = useMemo(() => roundedRect(38, 15, 7.5), []);
  const sym = ENTITY_SYMBOLS[node.symbol];
  const isNext = node.role === 'next';
  const isAfter = node.role === 'afterNext';
  const { radius: r, opacity } = style;
  const extent = symbolExtent(node.shape, r);
  // Outside of the outermost ring: labels, the tag and the selection ring sit beyond it.
  const outer = sym.dashedRing || sym.halo ? extent * 1.45 : extent;
  const dashedBody = sym.faint && node.shape === 'circle';
  const roleColour = node.symbol !== 'internal' && node.symbol !== 'external' && node.symbol !== 'unknown' && node.symbol !== 'group';

  useFrame(({ camera }) => {
    const now = performance.now();
    if (root.current) {
      if (billboard) root.current.quaternion.copy(camera.quaternion);
      bornAt.current ??= now;
      const t = reducedMotion ? 1 : clamp01((now - bornAt.current) / SETTLE_MS);
      root.current.scale.setScalar(0.65 + 0.35 * easeOut(t));
    }
    if (halo.current) {
      // 2.5 s breathing cycle between 0.2 and 0.35, until the analyst does anything.
      const level = glowing ? 0.2 + 0.075 * (1 - Math.cos((now / 2500) * Math.PI * 2)) : 0.22;
      halo.current.opacity = level * opacity;
    }
    if (pulse.current) {
      const at = introRef.current;
      const t = at === null || reducedMotion ? -1 : (now - at - TRACE_DELAY_MS - TRACE_MS * 0.6) / PULSE_MS;
      pulse.current.visible = t >= 0 && t < 1;
      if (pulse.current.visible) {
        pulse.current.scale.setScalar(1 + 1.3 * easeOut(t));
        (pulse.current.material as MeshBasicMaterial).opacity = 0.7 * (1 - t);
      }
    }
  });

  return (
    <group ref={root}>
      {isNext && (
        <>
          <mesh renderOrder={-6} raycast={noRaycast}>
            <ringGeometry args={[extent * 1.2, extent * 2.05, 56]} />
            <meshBasicMaterial ref={halo} color={node.color} opacity={0.22} transparent depthTest={false} depthWrite={false} />
          </mesh>
          <mesh ref={pulse} renderOrder={-5} raycast={noRaycast} visible={false}>
            <ringGeometry args={[extent * 1.34, extent * 1.44, 56]} />
            <Paint color={node.color} opacity={0} />
          </mesh>
        </>
      )}
      {sym.halo && (
        // The victim: a steady glow and a solid ring, so it stands out without moving.
        <>
          <mesh renderOrder={-6} raycast={noRaycast}>
            <ringGeometry args={[extent * 1.05, extent * 1.9, 56]} />
            <Paint color={node.color} opacity={0.24 * opacity} />
          </mesh>
          <mesh renderOrder={-5} raycast={noRaycast}>
            <ringGeometry args={[extent * 1.3, extent * 1.42, 56]} />
            <Paint color={node.color} opacity={0.95 * opacity} />
          </mesh>
        </>
      )}
      {sym.dashedRing && (
        <DashedRing inner={extent * (isAfter ? 1.34 : 1.3)} outer={extent * 1.43} color={node.color}
          opacity={(isAfter ? 0.8 : 0.95) * opacity} dashes={isAfter ? 14 : 18} />
      )}
      {(style.selected || style.hovered) && (
        <mesh renderOrder={-5} raycast={noRaycast}>
          <ringGeometry args={[outer * 1.12, outer * 1.12 + 2, 48]} />
          <Paint color={COLORS.path} opacity={style.selected ? 0.95 : 0.6} />
        </mesh>
      )}

      {/* A faint (after-next) circle gets a dashed outline, like its legend glyph; the full-size body
          stays as an invisible hit area. */}
      <mesh renderOrder={-4}>
        <Body shape={node.shape} r={r} />
        <Paint color={node.color} opacity={dashedBody ? 0 : opacity} />
      </mesh>
      {dashedBody && <DashedRing inner={r - 2.2} outer={r} color={node.color} opacity={opacity} dashes={12} />}
      <mesh renderOrder={-3} scale={(r - (node.role ? 2.6 : 2)) / r}>
        <Body shape={node.shape} r={r} />
        <Paint color={tint(node.color, sym.fill)} opacity={opacity} />
      </mesh>
      {node.members && <Text text={`+${node.members.length}`} y={0} size={11} color={COLORS.text} opacity={opacity} bold />}

      {(isNext || isAfter) && (
        <group position={[0, outer + (isNext ? 14 : 12), 0]}>
          <mesh renderOrder={-1}>
            <shapeGeometry args={[isNext ? pill : smallPill]} />
            <Paint color={node.color} opacity={opacity * (isAfter ? 0.85 : 1)} />
          </mesh>
          <Suspense fallback={null}>
            <Label text={sym.tag ?? ''} fontSize={isNext ? 10 : 9} fontUrl={monoBoldUrl} color={COLORS.bg} opacity={opacity} />
          </Suspense>
        </group>
      )}

      <Text text={node.ip} y={-(outer + 12)} size={isNext ? 12.5 : node.role ? 11.5 : 10.5}
        color={isNext ? node.color : COLORS.text} opacity={opacity < 0.5 ? opacity : Math.max(0.78, opacity)} bold={!!node.role} />
      <Text text={node.caption} y={-(outer + 25)} size={9.5}
        color={roleColour ? node.color : COLORS.textMuted} opacity={opacity < 0.5 ? opacity : Math.max(0.75, opacity)} />
      {detail && <Text text={detail} y={-(outer + 37)} size={9} color={COLORS.path} opacity={1} />}
    </group>
  );
}

const UP = new Vector3(0, 1, 0);

function Link({ link, from, to, fromR, toR, introRef, reducedMotion }: {
  link: LinkStyle; from: Point; to: Point; fromR: number; toR: number; introRef: RefObject<number | null>; reducedMotion: boolean;
}) {
  const group = useRef<Group>(null);
  const head = useRef<Mesh>(null);
  const a = new Vector3(from.x, from.y, from.z);
  const dir = new Vector3(to.x, to.y, to.z).sub(a);
  const distance = dir.length();
  dir.normalize();
  const startGap = fromR * 1.35 + 3;
  const length = distance - startGap - (toR * 1.35 + 6);
  const start = a.addScaledVector(dir, startGap);
  const turn = new Quaternion().setFromUnitVectors(UP, dir);
  const traced = link.predicted && !reducedMotion;

  useFrame(() => {
    if (!group.current) return;
    const at = introRef.current;
    const p = !traced ? 1 : at === null ? 0 : clamp01((performance.now() - at - TRACE_DELAY_MS) / TRACE_MS);
    group.current.scale.set(1, Math.max(0.001, p), 1);
    group.current.visible = p > 0;
    if (head.current) head.current.visible = p > 0.95;
  });

  if (!(length > 4)) return null;
  const headLength = link.predicted ? 15 : 8;
  const headRadius = link.predicted ? 7 : 3.8;
  const shaft = link.arrow ? Math.max(1, length - headLength) : length;
  const dashes = link.dashed ? Math.max(1, Math.floor(shaft / 13)) : 0;

  return (
    <group ref={group} position={start} quaternion={turn}>
      {link.glow && [{ w: 13, o: 0.09 }, { w: 7.5, o: 0.18 }].map(g => (
        <mesh key={g.w} position={[0, shaft / 2, 0]} renderOrder={-12} raycast={noRaycast}>
          <cylinderGeometry args={[g.w / 2, g.w / 2, shaft, 8, 1, true]} />
          <Paint color={link.color} opacity={g.o * link.opacity} />
        </mesh>
      ))}
      {dashes ? Array.from({ length: dashes }, (_, i) => (
        <mesh key={i} position={[0, (i + 0.3) * (shaft / dashes), 0]} renderOrder={-11} raycast={noRaycast}>
          <cylinderGeometry args={[link.width / 2, link.width / 2, (shaft / dashes) * 0.6, 8]} />
          <Paint color={link.color} opacity={link.opacity} />
        </mesh>
      )) : (
        <mesh position={[0, shaft / 2, 0]} renderOrder={link.predicted ? -10 : -11} raycast={noRaycast}>
          <cylinderGeometry args={[link.width / 2, link.width / 2, shaft, 8, 1, true]} />
          <Paint color={link.color} opacity={link.opacity} />
        </mesh>
      )}
      {link.arrow && (
        <mesh ref={head} position={[0, length - headLength / 2, 0]} renderOrder={link.predicted ? -10 : -11} raycast={noRaycast}>
          <coneGeometry args={[headRadius, headLength, 18]} />
          <Paint color={link.color} opacity={link.opacity} />
        </mesh>
      )}
    </group>
  );
}

/** Request frames for `ms`, then stop. */
function burst(invalidate: () => void, ms: number): () => void {
  const until = performance.now() + ms;
  let frame = requestAnimationFrame(function tick() {
    invalidate();
    if (performance.now() < until) frame = requestAnimationFrame(tick);
  });
  return () => cancelAnimationFrame(frame);
}

function Scene({ graphRef, ...p }: DecisionCanvasProps & { graphRef: RefObject<GraphCanvasRef | null> }) {
  const setFrameloop = useThree(s => s.setFrameloop);
  const invalidate = useThree(s => s.invalidate);
  const { view, width, height, reducedMotion, glowing, introRef } = p;
  const redraw = useCallback(() => invalidate(), [invalidate]);

  useEffect(() => { setFrameloop('demand'); return burst(redraw, 1500); }, [setFrameloop, redraw]);
  useEffect(() => burst(redraw, 450), [p.positions, p.nodeStyles, p.links, p.divider, redraw]);
  // Packet counts change with live traffic: one frame each, not a burst (new text asks for its own once ready).
  useEffect(() => redraw(), [p.details, redraw]);
  const hasNext = !!p.graph.nextId;
  useEffect(() => {
    if (!hasNext) return;
    if (introRef.current === null) introRef.current = performance.now();
    const left = introRef.current + TRACE_DELAY_MS + TRACE_MS + PULSE_MS - performance.now();
    return left > 0 ? burst(redraw, left + 60) : undefined;
  }, [hasNext, introRef, redraw]);
  useEffect(() => {
    if (!glowing) { redraw(); return; }
    const timer = window.setInterval(redraw, 40);
    return () => window.clearInterval(timer);
  }, [glowing, redraw]);

  // Set once the analyst has moved the camera: from then on it is not moved for them.
  const analystMoved = useRef(false);

  // Camera moves (drag, zoom, fit) request their own frames.
  useEffect(() => {
    const moved = () => { analystMoved.current = true; };
    let controls: ReturnType<GraphCanvasRef['getControls']> | undefined;
    const events = ['controlstart', 'control', 'update', 'transitionstart', 'wake'] as const;
    // The controls appear a moment after the canvas does.
    const timer = window.setInterval(() => {
      controls = graphRef.current?.getControls();
      if (!controls) return;
      window.clearInterval(timer);
      events.forEach(e => controls!.addEventListener(e, redraw));
      controls.addEventListener('controlstart', moved);
      controls.smoothTime = 0.25; // gentle camera easing
      // The wheel keeps scrolling the page in the flat views.
      if (view !== '3d') controls.mouseButtons.wheel = 0;
    }, 60);
    return () => {
      window.clearInterval(timer);
      events.forEach(e => controls?.removeEventListener(e, redraw));
      controls?.removeEventListener('controlstart', moved);
    };
  }, [graphRef, redraw, view]);

  // Camera: one world unit per pixel. On load it starts slightly wide and eases towards the predicted host.
  // The offset is limited by the outermost hosts, so none of their labels leaves the view.
  const nextAt = p.graph.nextId ? p.positions.get(p.graph.nextId) : undefined;
  let fx = 0;
  if (nextAt && view !== '3d') {
    const xs = [...p.positions.values()].map(q => q.x);
    const spare = width / 2 - 58;
    fx = Math.min(Math.max(0, Math.min(...xs) + spare), Math.max(Math.min(0, Math.max(...xs) - spare), nextAt.x * 0.3));
  }
  // Read when framing: a later change of the offset alone must not undo the analyst's pan and zoom.
  const fxRef = useRef(fx);
  useEffect(() => { fxRef.current = fx; }, [fx]);
  const frameView = useCallback((smooth: boolean) => {
    const controls = graphRef.current?.getControls();
    if (!controls) return;
    if (view === '3d') {
      // A fixed three-quarter view so depth reads; the camera never moves by itself afterwards.
      const d = Math.max(height, 340) * 6.4;
      void controls.setLookAt(d * 0.42, d * 0.22, d * 0.88, 0, 0, 0, smooth);
      void controls.zoomTo(1, smooth);
    } else {
      void controls.setLookAt(fxRef.current, 0, 1000, fxRef.current, 0, 0, smooth);
      void controls.zoomTo(1, smooth);
    }
    redraw();
  }, [graphRef, view, height, redraw]);

  const framed = useRef(false);
  useEffect(() => {
    let stop: (() => void) | undefined;
    const first = !framed.current;
    // On load: replace Reagraph's fit-to-box with the pixel view at once, then focus after the nodes settle.
    const base = first ? window.setTimeout(() => {
      const controls = graphRef.current?.getControls();
      if (view === '3d' || !controls) return;
      void controls.setLookAt(0, 0, 1000, 0, 0, 0, false);
      void controls.zoomTo(reducedMotion ? 1 : 0.94, false);
      redraw();
    }, 40) : undefined;
    const timer = window.setTimeout(() => {
      framed.current = true;
      frameView(!reducedMotion);
      stop = burst(redraw, 1100);
    }, first ? SETTLE_MS + 80 : 60);
    return () => { window.clearTimeout(base); window.clearTimeout(timer); stop?.(); };
  }, [frameView, view, width, reducedMotion, redraw, graphRef]);

  // A prediction that arrives after the first framing gets the same gentle focus, once.
  const focusedNext = useRef(false);
  useEffect(() => {
    if (!hasNext || focusedNext.current) return;
    focusedNext.current = true;
    if (!framed.current || analystMoved.current) return;
    frameView(!reducedMotion);
    return burst(redraw, 1100);
  }, [hasNext, frameView, reducedMotion, redraw]);

  useImperativeHandle(p.apiRef, () => ({
    zoom: (factor: number) => {
      const controls = graphRef.current?.getControls();
      if (!controls) return;
      analystMoved.current = true;
      if (view === '3d') void controls.dolly(controls.distance * (1 - 1 / factor), true);
      else void controls.zoomTo(controls.camera.zoom * factor, true);
      redraw();
    },
    recenter: () => frameView(true),
  }), [graphRef, view, frameView, redraw]);

  return (
    <>
      {p.links.map(l => {
        const from = p.positions.get(l.source), to = p.positions.get(l.target);
        if (!from || !to) return null;
        return <Link key={`${l.id}:${l.predicted}`} link={l} from={from} to={to} introRef={introRef} reducedMotion={reducedMotion}
          fromR={p.nodeStyles.get(l.source)?.radius ?? 12} toR={p.nodeStyles.get(l.target)?.radius ?? 12} />;
      })}
      {p.divider !== null && view === '2d' && (
        <group>
          <mesh position={[p.divider, 0, 0]} renderOrder={-20} raycast={noRaycast}>
            <planeGeometry args={[1, Math.max(0, height - 70)]} />
            <Paint color={COLORS.neutral} opacity={0.16} />
          </mesh>
          <group position={[p.divider - 44, height / 2 - 24, 0]}><Text text="EXTERNAL" y={0} size={9} color={COLORS.textMuted} opacity={0.75} /></group>
          <group position={[p.divider + 44, height / 2 - 24, 0]}><Text text="INTERNAL" y={0} size={9} color={COLORS.textMuted} opacity={0.75} /></group>
        </group>
      )}
    </>
  );
}

export default function DecisionCanvas(props: DecisionCanvasProps) {
  const { graph, positions, nodeStyles, details, view, introRef, glowing, reducedMotion, onNodeClick, onNodeHover, onBackgroundClick } = props;
  const graphRef = useRef<GraphCanvasRef>(null);
  const threeD = view === '3d';

  const nodes = useMemo(
    () => graph.nodes.filter(n => positions.has(n.id)).map(n => ({ id: n.id, data: { pos: positions.get(n.id)! } })),
    [graph, positions],
  );
  const byId = useMemo(() => new Map(graph.nodes.map(n => [n.id, n])), [graph]);
  const renderNode = useCallback(({ id }: NodeRendererProps) => {
    const node = byId.get(id), style = nodeStyles.get(id);
    if (!node || !style) return null;
    return <NodeGlyph node={node} style={style} detail={details.get(id)} introRef={introRef}
      glowing={glowing} reducedMotion={reducedMotion} billboard={threeD} />;
  }, [byId, nodeStyles, details, introRef, glowing, reducedMotion, threeD]);

  return (
    <GraphCanvas
      key={threeD ? '3d' : 'flat'}
      ref={graphRef}
      nodes={nodes}
      edges={NO_EDGES}
      selections={NONE}
      actives={NONE}
      layoutType="custom"
      layoutOverrides={LAYOUT}
      cameraMode={threeD ? 'rotate' : 'orthographic'}
      theme={THEME}
      animated={false}
      draggable={false}
      labelType="none"
      labelFontUrl={monoFontUrl}
      renderNode={renderNode}
      minZoom={0.25}
      maxZoom={4}
      minDistance={200}
      // Without this, one click is reported once for every mesh of the node under the pointer.
      onNodeClick={(n, _props, event) => { event?.stopPropagation(); onNodeClick(n.id); }}
      onNodePointerOver={n => onNodeHover(n.id)}
      onNodePointerOut={() => onNodeHover(null)}
      onCanvasClick={onBackgroundClick}
    >
      <Scene {...props} graphRef={graphRef} />
    </GraphCanvas>
  );
}
