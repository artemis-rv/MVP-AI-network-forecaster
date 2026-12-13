// NEXTRACE AI — Historical Network Graph
// High-fidelity interactive network entity relationship visualization for real PCAP captures.

import { useCallback, useMemo, useEffect, useState } from 'react';
import {
  ReactFlow, Background, Controls,
  useNodesState, useEdgesState, MarkerType,
  type Node, type Edge,
  Position, Handle,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { EntityRelationship } from '@/types/historical';
import { ShieldAlert, Globe, Server, Target, X } from 'lucide-react';
import { ROLE_STYLE } from '@/components/prediction/attackRoles';

// ── Node data interface ───────────────────────────────────────────────────────

interface HistNodeData {
  ip: string;
  isSrc: boolean;
  isDst: boolean;
  isSuspicious: boolean;
  isAttacker: boolean;
  isVictim: boolean;
  packetCount: number;
  byteCount: number;
  protocols: string[];
  ports: number[];
  peerCount: number;
}

function formatBytes(b: number): string {
  if (b >= 1_048_576) return `${(b / 1_048_576).toFixed(1)} MB`;
  if (b >= 1024)      return `${(b / 1024).toFixed(1)} KB`;
  return `${b} B`;
}

// ── Colour scheme (shared with the live entity graph) ────────────────────────
// Same palette as LiveEntityGraph2D: suspicious = red, internal/server = blue, external = violet;
// the victim role is tinted with ROLE_STYLE.victim on top of the host's own kind.

type HostKind = 'suspicious' | 'internal' | 'external';

const NODE_COLORS: Record<HostKind, { bg: string; border: string; shadow: string }> = {
  suspicious: { bg: '#fee2e2', border: '#ef4444', shadow: 'rgba(239,68,68,0.3)' },
  internal:   { bg: '#eff6ff', border: '#3b82f6', shadow: 'rgba(59,130,246,0.2)' },
  external:   { bg: '#f5f3ff', border: '#8b5cf6', shadow: 'rgba(139,92,246,0.2)' },
};

const SUSPICIOUS_EDGE = '#ef4444';
const NORMAL_EDGE = 'var(--border-default)';
const SELECTED_BORDER = '#6366f1';
/** Node fills are light tints in both themes, so their text stays dark. */
const NODE_TEXT = '#0f172a';
const NODE_TEXT_MUTED = '#475569';

/** RFC1918 private IPv4 ranges: 10/8, 172.16/12, 192.168/16. */
function isPrivateIp(ip: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(ip);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function hostKind(d: HistNodeData): HostKind {
  if (d.isAttacker) return 'suspicious';
  return isPrivateIp(d.ip) ? 'internal' : 'external';
}

/** Fill / border / badge for a node: kind colours, with the victim role tint on the border and badge. */
function nodeStyle(d: HistNodeData) {
  const kind = hostKind(d);
  const base = NODE_COLORS[kind];
  const victim = kind !== 'suspicious' && d.isVictim;
  return {
    kind,
    victim,
    bg: base.bg,
    border: victim ? ROLE_STYLE.victim.color : base.border,
    shadow: victim ? ROLE_STYLE.victim.shadow : base.shadow,
  };
}

const KIND_LABEL: Record<HostKind, string> = {
  suspicious: ROLE_STYLE.suspicious.label,
  internal: 'Internal',
  external: 'External',
};

// ── Custom Node Component ─────────────────────────────────────────────────────

function HistIpNode({ data, selected }: { data: Record<string, unknown>; selected?: boolean }) {
  const d = data as unknown as HistNodeData;
  const st = nodeStyle(d);
  const KindIcon = st.kind === 'suspicious' ? ShieldAlert : st.kind === 'internal' ? Server : Globe;

  return (
    <div
      style={{
        background: st.bg,
        border: `2px solid ${selected ? SELECTED_BORDER : st.border}`,
        borderRadius: 12,
        padding: '10px 14px',
        minWidth: 150,
        boxShadow: selected
          ? `0 0 0 3px rgba(99,102,241,0.3), 0 4px 14px rgba(0,0,0,0.12)`
          : `0 0 12px ${st.shadow}`,
        position: 'relative',
        transition: 'all 0.15s ease-out',
        cursor: 'pointer',
      }}
    >
      <Handle
        type="target"
        position={Position.Left}
        style={{ background: st.border, border: '2px solid white', width: 9, height: 9 }}
      />

      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <span style={badgeStyle(NODE_COLORS[st.kind].border)}>
              <KindIcon size={10} /> {KIND_LABEL[st.kind]}
            </span>
            {st.victim && (
              <span style={badgeStyle(ROLE_STYLE.victim.color)}>
                <Target size={10} /> {ROLE_STYLE.victim.label}
              </span>
            )}
          </div>
          <span style={{ fontSize: 10, fontWeight: 700, color: NODE_TEXT_MUTED }}>
            {d.peerCount} {d.peerCount === 1 ? 'peer' : 'peers'}
          </span>
        </div>

        <div style={{ fontSize: 12, fontWeight: 800, fontFamily: 'var(--font-mono, monospace)', color: NODE_TEXT, letterSpacing: '-0.3px' }}>
          {d.ip}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4, fontSize: 10, color: NODE_TEXT_MUTED }}>
          <span>{d.packetCount.toLocaleString()} pkts</span>
          <span>{formatBytes(d.byteCount)}</span>
        </div>

        {d.protocols && d.protocols.length > 0 && (
          <div style={{ display: 'flex', gap: 3, marginTop: 4, flexWrap: 'wrap' }}>
            {d.protocols.slice(0, 3).map(p => (
              <span key={p} style={{ fontSize: 8, fontWeight: 700, padding: '1px 4px', borderRadius: 4, background: '#ffffff', color: NODE_TEXT_MUTED }}>
                {p}
              </span>
            ))}
          </div>
        )}
      </div>

      <Handle
        type="source"
        position={Position.Right}
        style={{ background: st.border, border: '2px solid white', width: 9, height: 9 }}
      />
    </div>
  );
}

function badgeStyle(color: string): React.CSSProperties {
  return {
    fontSize: 9,
    fontWeight: 800,
    textTransform: 'uppercase',
    letterSpacing: '0.4px',
    padding: '2px 6px',
    borderRadius: 6,
    background: color,
    color: '#fff',
    display: 'flex',
    alignItems: 'center',
    gap: 3,
  };
}

const NODE_TYPES = { histIpNode: HistIpNode };

/** Keeps fitted nodes clear of the legend (top right) and the zoom controls (bottom left). */
const FIT_VIEW = { padding: { top: '20px', bottom: '20px', left: '52px', right: '200px' } } as const;

// ── Smart Grid / Layered Layout Algorithm ─────────────────────────────────────

function _layoutNodes(relationships: EntityRelationship[]): Node[] {
  if (!relationships || relationships.length === 0) return [];

  const ipMeta: Map<string, {
    isSrc: boolean;
    isDst: boolean;
    isSuspicious: boolean;
    isAttacker: boolean;
    isVictim: boolean;
    packetCount: number;
    byteCount: number;
    protocols: Set<string>;
    ports: Set<number>;
    peers: Set<string>;
  }> = new Map();

  for (const rel of relationships) {
    // Source host
    const s = ipMeta.get(rel.src_ip) ?? {
      isSrc: false, isDst: false, isSuspicious: false, isAttacker: false, isVictim: false,
      packetCount: 0, byteCount: 0,
      protocols: new Set(), ports: new Set(), peers: new Set(),
    };
    s.isSrc = true;
    s.packetCount += rel.packet_count;
    s.byteCount += rel.byte_count;
    rel.protocols.forEach(p => s.protocols.add(p));
    rel.ports.forEach(p => s.ports.add(p));
    s.peers.add(rel.dst_ip);
    if (rel.is_suspicious) {
      s.isSuspicious = true;
      s.isAttacker = true;
    }
    ipMeta.set(rel.src_ip, s);

    // Destination host
    const d = ipMeta.get(rel.dst_ip) ?? {
      isSrc: false, isDst: false, isSuspicious: false, isAttacker: false, isVictim: false,
      packetCount: 0, byteCount: 0,
      protocols: new Set(), ports: new Set(), peers: new Set(),
    };
    d.isDst = true;
    d.packetCount += rel.packet_count;
    d.byteCount += rel.byte_count;
    rel.protocols.forEach(p => d.protocols.add(p));
    rel.ports.forEach(p => d.ports.add(p));
    d.peers.add(rel.src_ip);
    if (rel.is_suspicious) {
      d.isSuspicious = true;
      d.isVictim = true;
    }
    ipMeta.set(rel.dst_ip, d);
  }

  const ips = Array.from(ipMeta.entries());
  const cols: string[][] = [[], [], []]; // 0: sources / attackers, 1: both (pivots), 2: targets / victims

  for (const [ip, meta] of ips) {
    // Suspicious role wins over raw direction so attackers sit left and victims right.
    const src = meta.isSuspicious ? meta.isAttacker : meta.isSrc;
    const dst = meta.isSuspicious ? meta.isVictim : meta.isDst;
    if (src && !dst)      cols[0].push(ip);
    else if (src && dst)  cols[1].push(ip);
    else                  cols[2].push(ip);
  }

  // If a column is empty, rebalance
  if (cols[0].length === 0 && cols[1].length > 2) {
    const half = Math.ceil(cols[1].length / 2);
    cols[0] = cols[1].slice(0, half);
    cols[1] = cols[1].slice(half);
  }

  const nodes: Node[] = [];
  const X_GAP = 280;
  const Y_GAP = 120;
  const MAX_PER_SUBCOL = 6;

  cols.forEach((colIps, colIdx) => {
    colIps.forEach((ip, idx) => {
      const meta = ipMeta.get(ip)!;
      const subCol = Math.floor(idx / MAX_PER_SUBCOL);
      const rowInSubCol = idx % MAX_PER_SUBCOL;

      const posX = colIdx * X_GAP + (subCol * 190);
      const posY = rowInSubCol * Y_GAP;

      nodes.push({
        id:       ip,
        type:     'histIpNode',
        position: { x: posX, y: posY },
        data:     {
          ip,
          isSrc:        meta.isSrc,
          isDst:        meta.isDst,
          isSuspicious: meta.isSuspicious,
          isAttacker:   meta.isAttacker,
          isVictim:     meta.isVictim,
          packetCount:  meta.packetCount,
          byteCount:    meta.byteCount,
          protocols:    Array.from(meta.protocols),
          ports:        Array.from(meta.ports).slice(0, 8),
          peerCount:    meta.peers.size,
        } as unknown as Record<string, unknown>,
      });
    });
  });

  return nodes;
}

function _buildEdges(relationships: EntityRelationship[]): Edge[] {
  if (!relationships) return [];

  return relationships.map((rel, i) => {
    const labelParts = [...rel.protocols];
    if (rel.ports && rel.ports.length > 0) {
      labelParts.push(`:${rel.ports.slice(0, 2).join(',')}`);
    }

    return {
      id:        `e-${rel.src_ip}-${rel.dst_ip}-${i}`,
      source:    rel.src_ip,
      target:    rel.dst_ip,
      markerEnd: { type: MarkerType.ArrowClosed, color: rel.is_suspicious ? SUSPICIOUS_EDGE : '#94a3b8' },
      style:     {
        stroke:      rel.is_suspicious ? SUSPICIOUS_EDGE : NORMAL_EDGE,
        strokeWidth: rel.is_suspicious ? 2.5 : 1.5,
      },
      label:     labelParts.join(' '),
      labelStyle: { fontSize: 9, fill: rel.is_suspicious ? SUSPICIOUS_EDGE : 'var(--text-muted)', fontWeight: 700 },
      labelBgStyle: { fill: 'var(--bg-card)', opacity: 0.92, rx: 4, ry: 4 },
      data:      { ...rel },
    };
  });
}

// ── Main Graph Component ──────────────────────────────────────────────────────

export function HistoricalNetworkGraph({ relationships }: { relationships: EntityRelationship[] }) {
  const initialNodes = useMemo(() => _layoutNodes(relationships), [relationships]);
  const initialEdges = useMemo(() => _buildEdges(relationships), [relationships]);

  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);
  const [selectedNode, setSelectedNode] = useState<HistNodeData | null>(null);

  // Sync state whenever relationships prop changes
  useEffect(() => {
    setNodes(_layoutNodes(relationships));
    setEdges(_buildEdges(relationships));
    setSelectedNode(null);
  }, [relationships, setNodes, setEdges]);

  const handleNodeClick = useCallback((_: React.MouseEvent, node: Node) => {
    setSelectedNode(node.data as unknown as HistNodeData);
  }, []);

  const handlePaneClick = useCallback(() => {
    setSelectedNode(null);
  }, []);

  if (!relationships || relationships.length === 0) {
    return (
      <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
        No entity relationship data available in this capture.
      </div>
    );
  }

  const suspiciousCount = relationships.filter(r => r.is_suspicious).length;
  const normalCount = relationships.length - suspiciousCount;

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative' }}>
      {/* Legend overlay */}
      <div
        style={{
          position: 'absolute',
          top: 10,
          right: 10,
          zIndex: 10,
          background: 'var(--bg-card)',
          border: '1px solid var(--border-default)',
          borderRadius: 10,
          padding: '8px 12px',
          fontSize: 11,
          display: 'flex',
          flexDirection: 'column',
          gap: 5,
          boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
        }}
      >
        <div style={{ fontWeight: 700, fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', marginBottom: 2 }}>
          Node Legend
        </div>
        <LegendDot color={NODE_COLORS.suspicious.border} label={ROLE_STYLE.suspicious.label} />
        <LegendDot color={NODE_COLORS.internal.border} label="Internal / Server" />
        <LegendDot color={NODE_COLORS.external.border} label="External" />
        <LegendDot color={ROLE_STYLE.victim.color} label={ROLE_STYLE.victim.label} />
        <LegendLine color={SUSPICIOUS_EDGE} label={`Suspicious flow (${suspiciousCount})`} />
        {normalCount > 0 && <LegendLine color={NORMAL_EDGE} label={`Normal flow (${normalCount})`} />}
      </div>

      {/* Selected Node Details Drawer */}
      {selectedNode && (
        <div
          style={{
            position: 'absolute',
            bottom: 12,
            left: 12,
            zIndex: 10,
            width: 280,
            background: 'var(--bg-card)',
            border: '1px solid var(--border-default)',
            borderRadius: 12,
            padding: '12px 16px',
            boxShadow: '0 4px 16px rgba(0,0,0,0.5)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 800, fontFamily: 'var(--font-mono, monospace)', color: 'var(--text-primary)' }}>
              {selectedNode.ip}
            </div>
            <button
              onClick={() => setSelectedNode(null)}
              style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: 2 }}
            >
              <X size={14} />
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, fontSize: 11, marginBottom: 8 }}>
            <div style={{ background: 'var(--bg-workspace)', padding: '6px 8px', borderRadius: 6 }}>
              <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: 9 }}>PACKETS</span>
              <strong>{selectedNode.packetCount.toLocaleString()}</strong>
            </div>
            <div style={{ background: 'var(--bg-workspace)', padding: '6px 8px', borderRadius: 6 }}>
              <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: 9 }}>BYTES</span>
              <strong>{formatBytes(selectedNode.byteCount)}</strong>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11, color: 'var(--text-secondary)' }}>
            <div>
              <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Address:</span>{' '}
              {isPrivateIp(selectedNode.ip) ? 'Internal (RFC1918 private)' : 'External (non-private)'}
            </div>
            <div>
              <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Role in capture:</span>{' '}
              {selectedNode.isAttacker && selectedNode.isVictim
                ? 'Source and target of suspicious flows'
                : selectedNode.isAttacker
                  ? 'Source of suspicious flows'
                  : selectedNode.isVictim
                    ? 'Target of suspicious flows (victim)'
                    : 'No suspicious flows observed'}
            </div>
            {selectedNode.ports && selectedNode.ports.length > 0 && (
              <div>
                <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Ports seen:</span>{' '}
                <span style={{ fontFamily: 'monospace', fontWeight: 700, color: 'var(--primary)' }}>
                  {selectedNode.ports.join(', ')}
                </span>
              </div>
            )}
            {selectedNode.protocols && selectedNode.protocols.length > 0 && (
              <div>
                <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Protocols:</span> {selectedNode.protocols.join(', ')}
              </div>
            )}
            <div>
              <span style={{ color: 'var(--text-muted)', fontWeight: 600 }}>Connected Hosts:</span> {selectedNode.peerCount}
            </div>
          </div>
        </div>
      )}

      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        nodesConnectable={false}
        onNodeClick={handleNodeClick}
        onPaneClick={handlePaneClick}
        nodeTypes={NODE_TYPES}
        fitView
        fitViewOptions={FIT_VIEW}
        nodesDraggable
        style={{ background: 'var(--bg-workspace)' }}
      >
        <Background color="#cbd5e1" gap={20} />
        <Controls showInteractive={false} fitViewOptions={FIT_VIEW} style={{ background: 'var(--bg-card)', border: '1px solid #e2e8f0', borderRadius: 8 }} />
      </ReactFlow>
    </div>
  );
}

function LegendLine({ color, label }: { color: string; label: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <div style={{ width: 14, height: 0, borderTop: `2px solid ${color}`, flexShrink: 0 }} />
      <span style={{ color: 'var(--text-secondary)', fontWeight: 500 }}>{label}</span>
    </div>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <div style={{ width: 8, height: 8, borderRadius: '50%', background: color, flexShrink: 0 }} />
      <span style={{ color: 'var(--text-secondary)', fontWeight: 500 }}>{label}</span>
    </div>
  );
}

