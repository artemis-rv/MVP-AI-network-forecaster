// NEXTRACE AI — Entity box: the activities found for the selected host (click one to highlight its
// packets in the raw stream) and the IPs it communicated with.

import { useMemo } from 'react';
import { X, Sparkles, FileText, MousePointerClick, ArrowRight, ArrowLeft, ArrowLeftRight } from 'lucide-react';
import { useLiveStore } from '@/store/liveStore';
import { useInvestigationStore } from '@/store/investigationStore';
import { significantActivities, type GroupedActivity } from '@/lib/activityGrouping';
import { ROLE_STYLE, activityPortLabel, type AttackRoles, type HostRole } from './attackRoles';

const HOSTNAME_MAP: Record<string, string> = {
  '192.168.1.10': 'WS-ANALYST-01',
  '192.168.1.25': 'APP-SERVER-01',
  '192.168.1.50': 'DB-SERVER-01',
  '8.8.8.8':      'dns.google',
  '203.0.113.5':  'external-c2.demo',
};
const hostnameOf = (ip: string) => HOSTNAME_MAP[ip] ?? `host-${ip.split('.').pop()}`;

interface Peer { ip: string; out: number; in: number; suspicious: boolean }

export function EntityPanel({ entityIp, roles, activeActivityId, onSelectActivity, onSelectIp, onClear, onGenerateFindings, onEntityReport }: {
  entityIp: string | null;
  roles: AttackRoles;
  activeActivityId: string | null;
  onSelectActivity: (a: GroupedActivity) => void;
  onSelectIp: (ip: string) => void;
  onClear: () => void;
  onGenerateFindings: () => void;
  onEntityReport: () => void;
}) {
  const { liveNodes, liveEdges, displayEvents, activities } = useLiveStore();
  const { findings, showFindingCard } = useInvestigationStore();

  const entityActivities = useMemo(() => !entityIp ? [] :
    significantActivities(activities)
      .filter(a => a.sources.includes(entityIp) || a.targets.includes(entityIp))
      .sort((a, b) => a.firstSeen - b.firstSeen),   // chronological: stable while the session streams
  [activities, entityIp]);

  const peers = useMemo<Peer[]>(() => {
    if (!entityIp) return [];
    const map = new Map<string, Peer>();
    const bump = (ip: string, dir: 'out' | 'in', n: number, susp: boolean) => {
      const p = map.get(ip) ?? { ip, out: 0, in: 0, suspicious: false };
      p[dir] += n; p.suspicious ||= susp;
      map.set(ip, p);
    };
    for (const e of liveEdges) {
      if (e.from === entityIp) bump(e.to, 'out', e.packetCount ?? 0, !!e.suspicious);
      else if (e.to === entityIp) bump(e.from, 'in', e.packetCount ?? 0, !!e.suspicious);
    }
    // External hosts are not graph nodes, so pick them up from the raw stream.
    for (const e of displayEvents) {
      const peer = e.src_ip === entityIp ? e.dst_ip : e.dst_ip === entityIp ? e.src_ip : null;
      if (!peer || liveEdges.some(x => (x.from === entityIp && x.to === peer) || (x.to === entityIp && x.from === peer))) continue;
      bump(peer, e.src_ip === entityIp ? 'out' : 'in', 1, e.classification === 'suspicious');
    }
    return [...map.values()].sort((a, b) => Number(b.suspicious) - Number(a.suspicious) || (b.out + b.in) - (a.out + a.in));
  }, [entityIp, liveEdges, displayEvents]);

  if (!entityIp) {
    return (
      <div style={{ ...cardStyle, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, textAlign: 'center', padding: '22px 16px', color: 'var(--text-muted)' }}>
        <MousePointerClick size={20} />
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)' }}>No entity selected</div>
        <div style={{ fontSize: 11, lineHeight: 1.5 }}>Click an IP above or a host in the graph.</div>
      </div>
    );
  }

  const role = (Object.keys(ROLE_STYLE) as HostRole[]).find(r => roles[r] === entityIp)
    ?? (liveNodes.some(n => n.ip === entityIp && n.type === 'suspicious') ? 'suspicious' : undefined);
  // Light card tint matching the host's colour in the graph (blue for any other internal host).
  const tint = role
    ? { background: `color-mix(in srgb, ${ROLE_STYLE[role].bg} 55%, var(--bg-card))`, border: `1px solid ${ROLE_STYLE[role].color}55` }
    : { background: 'color-mix(in srgb, #eff6ff 70%, var(--bg-card))', border: '1px solid #3b82f640' };
  const finding = showFindingCard ? findings[0] : undefined;

  return (
    <>
      <div style={{ ...cardStyle, ...tint }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 12 }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 14, fontWeight: 800, fontFamily: 'var(--font-mono)', color: 'var(--text-primary)' }}>{entityIp}</span>
              {role && (
                <span style={{ fontSize: 9, fontWeight: 800, padding: '1px 7px', borderRadius: 999, textTransform: 'uppercase', color: ROLE_STYLE[role].color, background: ROLE_STYLE[role].bg }}>
                  {ROLE_STYLE[role].label}
                </span>
              )}
            </div>
            <div style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{hostnameOf(entityIp)}</div>
          </div>
          <IconBtn title="Generate findings" onClick={onGenerateFindings}><Sparkles size={12} /></IconBtn>
          <IconBtn title="Entity report" onClick={onEntityReport}><FileText size={12} /></IconBtn>
          <IconBtn title="Clear selection" onClick={onClear}><X size={12} /></IconBtn>
        </div>

        {/* Activities found */}
        <div style={sectionLabel}>Activities found <span style={{ fontWeight: 600 }}>({entityActivities.length})</span></div>
        {entityActivities.length === 0 ? (
          <div style={emptyText}>No suspicious activity for this host.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 180, overflowY: 'auto', marginBottom: 12 }}>
            {entityActivities.map(a => {
              const active = a.id === activeActivityId;
              const outbound = a.sources.includes(entityIp);
              return (
                <button key={a.id} type="button" onClick={() => onSelectActivity(a)}
                  title={`${a.reason}\nClick to highlight its packets in the raw stream`}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 6, width: '100%', textAlign: 'left', cursor: 'pointer',
                    padding: '6px 8px', borderRadius: 6, fontSize: 11,
                    border: `1px solid ${active ? '#ef4444' : 'var(--border-subtle)'}`,
                    background: active ? 'rgba(239,68,68,0.08)' : 'var(--bg-card)',
                  }}>
                  <span title={outbound ? 'Initiated by this host' : 'Targeting this host'} style={{ display: 'inline-flex', color: outbound ? '#ef4444' : '#f97316', flexShrink: 0 }}>
                    {outbound ? <ArrowRight size={11} /> : <ArrowLeft size={11} />}
                  </span>
                  <span style={{ fontWeight: 700, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.label}</span>
                  <span style={{ marginLeft: 'auto', fontFamily: 'var(--font-mono)', color: active ? '#ef4444' : 'var(--text-muted)', whiteSpace: 'nowrap', flexShrink: 0 }}>
                    : {activityPortLabel(a)}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Communicated to */}
        <div style={sectionLabel}>Communicated to <span style={{ fontWeight: 600 }}>({peers.length})</span></div>
        {peers.length === 0 ? (
          <div style={emptyText}>No connections observed yet.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', maxHeight: 180, overflowY: 'auto' }}>
            {peers.map(p => {
              const peerRole = (Object.keys(ROLE_STYLE) as HostRole[]).find(r => roles[r] === p.ip);
              return (
                <button key={p.ip} type="button" onClick={() => onSelectIp(p.ip)} title={`Open ${p.ip}`}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', padding: '4px 2px', fontSize: 11, background: 'none', border: 'none', borderBottom: '1px solid var(--border-subtle)', cursor: 'pointer', textAlign: 'left' }}>
                  <span style={{ width: 7, height: 7, borderRadius: '50%', flexShrink: 0, background: peerRole ? ROLE_STYLE[peerRole].color
                    : liveNodes.some(n => n.ip === p.ip && n.type === 'suspicious') ? ROLE_STYLE.suspicious.color : '#3b82f6' }} />
                  <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, color: p.suspicious ? '#ef4444' : 'var(--text-primary)' }}>{p.ip}</span>
                  <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 3, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                    {p.out > 0 && p.in > 0 ? <ArrowLeftRight size={10} /> : p.out > 0 ? <ArrowRight size={10} /> : <ArrowLeft size={10} />}
                    {(p.out + p.in).toLocaleString()} pkts
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {finding && (
        <div style={{ ...cardStyle, border: '1px solid rgba(99,102,241,0.3)', background: 'rgba(99,102,241,0.03)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700, color: 'var(--primary)', margin: 0 }}>
              <FileText size={13} /> Finding
            </h3>
            <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>Confidence <strong style={{ color: 'var(--primary)' }}>{finding.confidence}</strong></span>
          </div>
          <p style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.5, margin: '0 0 8px' }}>{finding.summary}</p>
          {finding.observations.slice(0, 4).map((obs, i) => (
            <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 3, fontSize: 11, color: 'var(--text-secondary)' }}>
              <span style={{ color: 'var(--primary)', fontWeight: 700 }}>→</span>{obs.text}
            </div>
          ))}
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 6, fontSize: 9, color: 'var(--text-muted)' }}>
            {/* Demo finding, not threat intelligence. */}
            {finding.generatedAt}
          </div>
        </div>
      )}
    </>
  );
}

function IconBtn({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={title} aria-label={title}
      style={{ flexShrink: 0, display: 'flex', padding: 5, borderRadius: 6, border: '1px solid var(--border-subtle)', background: 'var(--bg-card)', color: 'var(--text-muted)', cursor: 'pointer' }}>
      {children}
    </button>
  );
}

const cardStyle: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-default)',
  boxShadow: 'var(--shadow-sm)', padding: 14,
};
const sectionLabel: React.CSSProperties = {
  fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 6,
};
const emptyText: React.CSSProperties = { fontSize: 11, color: 'var(--text-muted)', marginBottom: 12 };
