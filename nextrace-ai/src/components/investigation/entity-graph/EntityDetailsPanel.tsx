// NEXTRACE AI — Entity details panel for the 3D graph. All values are rendered as React text
// (escaped); nothing from traffic metadata is ever injected as HTML.

import { X, Maximize2, Minimize2 } from 'lucide-react';
import type { GraphModel } from './types.ts';
import type { RenderNode } from './clusters.ts';
import { KIND_COLOR, KIND_LABEL, THREAT_COLOR, THREAT_LABEL } from './palette.ts';

const ROLE_TEXT = { suspicious: 'Suspected attacker', victim: 'Current victim', next: 'Predicted next target' } as const;

function fmtBytes(n: number): string {
  if (n >= 1 << 20) return `${(n / (1 << 20)).toFixed(1)} MB`;
  if (n >= 1 << 10) return `${(n / (1 << 10)).toFixed(1)} KB`;
  return `${n} B`;
}

function fmtTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString();
}

const Row = ({ k, v, mono }: { k: string; v: string; mono?: boolean }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 11, padding: '2px 0' }}>
    <span style={{ color: '#a3a3a3' }}>{k}</span>
    <span style={{ color: '#e5e5e5', fontFamily: mono ? 'var(--font-mono)' : undefined, textAlign: 'right', overflowWrap: 'anywhere' }}>{v}</span>
  </div>
);

export interface EntityDetailsPanelProps {
  node: RenderNode;
  model: GraphModel;
  onClose: () => void;
  onSelectEntity: (id: string) => void;
  onToggleCluster: (clusterId: string) => void;
  clusterExpanded: boolean;
}

export function EntityDetailsPanel({ node, model, onClose, onSelectEntity, onToggleCluster, clusterExpanded }: EntityDetailsPanelProps) {
  const e = node.entity;
  const accent = node.threat !== 'none' ? THREAT_COLOR[node.threat] : KIND_COLOR[node.kind];

  const neighbours = e
    ? model.edges
        .filter(ed => ed.source === e.id || ed.target === e.id)
        .map(ed => ({ edge: ed, peer: ed.source === e.id ? ed.target : ed.source, outbound: ed.source === e.id }))
        .sort((a, b) => b.edge.packetCount - a.edge.packetCount)
    : [];

  return (
    <aside data-graph-chrome
      aria-label="Entity details"
      style={{
        position: 'absolute', top: 76, right: 10, width: 260, maxHeight: 'calc(100% - 88px)', overflowY: 'auto',
        background: 'rgba(18, 18, 18, 0.94)', border: `1px solid ${accent}`, borderRadius: 10, padding: 12,
        color: '#e5e5e5', zIndex: 12, boxShadow: '0 10px 30px rgba(0,0,0,0.45)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 700, fontFamily: e ? 'var(--font-mono)' : undefined, overflowWrap: 'anywhere' }}>
            {e ? e.ip : node.label}
          </div>
          <div style={{ fontSize: 11, color: '#a3a3a3', marginTop: 2 }}>{e ? e.label || '—' : `${node.memberCount} hosts (logical group)`}</div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close details"
          style={{ background: 'transparent', border: 'none', color: '#a3a3a3', cursor: 'pointer', padding: 2 }}>
          <X size={14} />
        </button>
      </div>

      <Row k="Kind" v={KIND_LABEL[node.kind]} />
      <Row k="Threat" v={THREAT_LABEL[node.threat]} />
      {e && <Row k="Live classification" v={e.classification} />}
      {e && <Row k="Risk" v={e.risk ?? 'Not scored'} />}
      {e?.role && <Row k="Forecast role" v={ROLE_TEXT[e.role]} />}
      <Row k="Logical group" v={node.cluster?.label ?? node.clusterId} mono />
      <div style={{ fontSize: 10, color: '#757575', margin: '2px 0 8px' }}>
        Grouped by address prefix — not verified subnet or physical topology.
      </div>

      <button type="button" onClick={() => onToggleCluster(node.clusterId)}
        style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontSize: 11, padding: '5px 8px', borderRadius: 6, border: '1px solid #363636', background: '#212121', color: '#e5e5e5', cursor: 'pointer', marginBottom: 8 }}>
        {clusterExpanded ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
        {clusterExpanded ? 'Collapse this group' : 'Expand this group'}
      </button>

      {node.cluster && !e && (
        <>
          <div style={{ fontSize: 11, fontWeight: 700, margin: '4px 0' }}>Hosts</div>
          {node.cluster.memberIds.slice(0, 40).map(id => {
            const m = model.entities.find(x => x.id === id);
            if (!m) return null;
            return (
              <button key={id} type="button" onClick={() => onSelectEntity(id)}
                style={{ display: 'flex', width: '100%', justifyContent: 'space-between', gap: 6, fontSize: 11, padding: '3px 4px', background: 'transparent', border: 'none', color: '#d4d4d4', cursor: 'pointer', textAlign: 'left' }}>
                <span style={{ fontFamily: 'var(--font-mono)' }}>{m.ip}</span>
                <span style={{ color: m.threat === 'none' ? '#757575' : THREAT_COLOR[m.threat] }}>{KIND_LABEL[m.kind]}</span>
              </button>
            );
          })}
          {node.cluster.memberIds.length > 40 && <div style={{ fontSize: 10, color: '#757575' }}>+{node.cluster.memberIds.length - 40} more</div>}
        </>
      )}

      {e && (
        <>
          <div style={{ fontSize: 11, fontWeight: 700, margin: '4px 0' }}>Connections ({neighbours.length})</div>
          {neighbours.length === 0 && <div style={{ fontSize: 11, color: '#757575' }}>No observed traffic in the current window.</div>}
          {neighbours.slice(0, 25).map(({ edge, peer, outbound }) => {
            const p = model.entities.find(x => x.id === peer);
            return (
              <button key={edge.id} type="button" onClick={() => onSelectEntity(peer)}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '5px 6px', marginBottom: 4, borderRadius: 6, border: `1px solid ${edge.suspicious ? 'rgba(245,158,11,0.5)' : '#212121'}`, background: '#121212', color: '#d4d4d4', cursor: 'pointer' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
                  <span style={{ fontFamily: 'var(--font-mono)' }}>{outbound ? '→ ' : '← '}{p?.ip ?? peer}</span>
                  <span style={{ color: edge.kind === 'predicted' ? '#facc15' : edge.suspicious ? '#f59e0b' : '#a3a3a3' }}>
                    {edge.kind === 'predicted' ? 'predicted' : edge.protocol}
                  </span>
                </div>
                {edge.kind === 'observed' ? (
                  <div style={{ fontSize: 10, color: '#757575', marginTop: 2 }}>
                    {edge.packetCount.toLocaleString()} pkts · {fmtBytes(edge.bytes)} · last {fmtTime(edge.lastSeen)}
                  </div>
                ) : (
                  <div style={{ fontSize: 10, color: '#757575', marginTop: 2 }}>{edge.note ?? edge.kind}</div>
                )}
              </button>
            );
          })}
        </>
      )}
    </aside>
  );
}
