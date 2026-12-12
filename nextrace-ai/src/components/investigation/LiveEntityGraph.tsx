// NEXTRACE AI — Live entity graph (public component).
// Renders the 3D graph (lazy-loaded react-force-graph-3d) when WebGL is available, and the original
// SVG graph otherwise — or on demand via the 3D / 2D / Radial switch, or automatically if the 3D view fails.
// The radial view (hosts on a ring, traffic as chords) is SVG too and needs no WebGL.
// Props are backward compatible; riskByIp and overlays are optional additions.

import { Component, lazy, Suspense, useCallback, useState, type ErrorInfo, type ReactNode } from 'react';
import { Box, Square, CircleDot, AlertTriangle } from 'lucide-react';
import type { LiveNode, LiveEdge } from '@/types/live';
import type { AttackRoles } from '@/components/prediction/attackRoles';
import { LiveEntityGraph2D } from './entity-graph/LiveEntityGraph2D';
import type { GraphOverlays, RiskLevel } from './entity-graph/types';

const EntityGraph3D = lazy(() => import('./entity-graph/EntityGraph3D'));
const RadialEntityGraph = lazy(() => import('./entity-graph/RadialEntityGraph'));

export interface LiveEntityGraphProps {
  nodes: LiveNode[];
  edges: LiveEdge[];
  running: boolean;
  isExpanded?: boolean;
  focusIp?: string;
  /** Called with the selected host's IP, or '' when the selection is cleared. */
  onNodeSelect?: (ip: string) => void;
  /** Victim (orange) and next target (yellow) are tinted on top of the node's own type. */
  roles?: AttackRoles;
  /** Optional per-IP risk (from deriveRiskEntities) — drives the high-risk halo in 3D. */
  riskByIp?: Readonly<Record<string, RiskLevel>>;
  /** Optional typed overlays (forecast / inferred / verified mitigation). Drawn only when supplied. */
  overlays?: GraphOverlays;
}

type View = '3d' | '2d' | 'radial';
const VIEW_KEY = 'nextrace.entityGraph.view';

let webglCache: boolean | null = null;
/** One-time capability probe; the probe context is released immediately. */
function hasWebGL(): boolean {
  if (webglCache !== null) return webglCache;
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGLRenderingContext | null;
    webglCache = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    webglCache = false;
  }
  return webglCache;
}

function readView(): View {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return v === '2d' || v === 'radial' ? v : '3d';
  } catch { return '3d'; }
}

class GraphErrorBoundary extends Component<{ onError: (msg: string) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[EntityGraph] 3D renderer failed, falling back to 2D:', error, info.componentStack);
    this.props.onError(error.message || 'renderer error');
  }
  render() { return this.state.failed ? null : this.props.children; }
}

const switchStyle = (active: boolean): React.CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', gap: 4, height: 26, padding: '0 8px', fontSize: 11, cursor: 'pointer',
  border: 'none', background: active ? 'rgba(56,189,248,0.2)' : 'transparent', color: active ? '#e0f2fe' : '#94a3b8',
});

function ViewSwitch({ view, onChange, disabled3d }: { view: View; onChange: (v: View) => void; disabled3d: boolean }) {
  return (
    <div role="group" aria-label="Graph view" style={{ display: 'inline-flex', borderRadius: 6, overflow: 'hidden', border: '1px solid #334155', background: 'rgba(15,23,42,0.85)' }}>
      <button type="button" aria-pressed={view === '3d'} disabled={disabled3d} onClick={() => onChange('3d')}
        title={disabled3d ? '3D view unavailable in this browser' : '3D view'} style={{ ...switchStyle(view === '3d'), opacity: disabled3d ? 0.45 : 1 }}>
        <Box size={12} />3D
      </button>
      <button type="button" aria-pressed={view === '2d'} onClick={() => onChange('2d')} title="2D view" style={switchStyle(view === '2d')}>
        <Square size={12} />2D
      </button>
      <button type="button" aria-pressed={view === 'radial'} onClick={() => onChange('radial')} title="Radial view — hosts on a ring by address group, traffic as chords" style={switchStyle(view === 'radial')}>
        <CircleDot size={12} />Radial
      </button>
    </div>
  );
}

export function LiveEntityGraph(props: LiveEntityGraphProps) {
  const { nodes, edges, running, isExpanded, focusIp, onNodeSelect, roles, riskByIp, overlays } = props;
  const [webgl] = useState(hasWebGL);
  const [failure, setFailure] = useState<string | null>(null);
  const [view, setViewState] = useState<View>(readView);

  const setView = useCallback((v: View) => {
    setViewState(v);
    if (v === '3d') setFailure(null);
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* storage unavailable: keep in memory */ }
  }, []);

  const use3d = view === '3d' && webgl && !failure;
  const useRadial = view === 'radial';
  const notice = useRadial || view === '2d' ? null
    : !webgl ? 'WebGL is not available in this browser — showing the 2D view.'
    : failure ? '3D view failed to start — showing the 2D view.' : null;
  const toggle = <ViewSwitch view={use3d ? '3d' : useRadial ? 'radial' : '2d'} onChange={setView} disabled3d={!webgl} />;

  if (useRadial) {
    return (
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', position: 'relative', minHeight: isExpanded ? 0 : 320, minWidth: 0 }}>
        <Suspense fallback={<div style={{ flex: 1, borderRadius: 12, background: 'var(--bg-card)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: 12 }}>Loading radial view…</div>}>
          <RadialEntityGraph nodes={nodes} edges={edges} running={running} focusIp={focusIp} onNodeSelect={onNodeSelect} roles={roles} riskByIp={riskByIp} toolbarExtra={toggle} />
        </Suspense>
      </div>
    );
  }

  const fallback2d = (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', position: 'relative', minHeight: 0, minWidth: 0 }}>
      <LiveEntityGraph2D nodes={nodes} edges={edges} running={running} isExpanded={isExpanded} focusIp={focusIp} onNodeSelect={onNodeSelect} roles={roles} />
      <div style={{ position: 'absolute', left: 10, bottom: 10, display: 'flex', gap: 8, alignItems: 'center', zIndex: 11 }}>
        {toggle}
        {notice && (
          <span role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: '#b45309', background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: 6, padding: '3px 8px' }}>
            <AlertTriangle size={12} />{notice}
          </span>
        )}
      </div>
    </div>
  );

  if (!use3d) return fallback2d;

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', position: 'relative', minHeight: isExpanded ? 0 : 320, minWidth: 0 }}>
      <GraphErrorBoundary onError={setFailure}>
        <Suspense fallback={<div style={{ flex: 1, borderRadius: 12, background: '#080F1E', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b', fontSize: 12 }}>Loading 3D view…</div>}>
          <EntityGraph3D
            nodes={nodes}
            edges={edges}
            running={running}
            focusIp={focusIp}
            onNodeSelect={onNodeSelect}
            roles={roles}
            riskByIp={riskByIp}
            overlays={overlays}
            toolbarExtra={toggle}
          />
        </Suspense>
      </GraphErrorBoundary>
    </div>
  );
}
