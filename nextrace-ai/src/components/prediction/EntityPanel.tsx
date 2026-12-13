// NEXTRACE AI — Entity box: the activities found for the selected host (click one to highlight its
// packets in the raw stream), the IPs it communicated with and, for the organisation's own hosts,
// a "Vulnerabilities and details" drop-down (asset record + what the traffic shows).

import { useMemo, useState } from 'react';
import { FileText, MousePointerClick, ArrowRight, ArrowLeft, ArrowLeftRight } from 'lucide-react';
import { AnimateIcon } from '@animate-ui/react/icons';
import { Root as Collapsible, CollapsibleTrigger, CollapsibleContent } from '@animate-ui/react/primitives/radix-ui/collapsible';
import { ArrowDown01 } from '@/components/animate-ui/icons/hugeicons/arrow-down-01';
import { Cancel01 } from '@/components/animate-ui/icons/hugeicons/cancel-01';
import { Sparkles } from '@/components/animate-ui/icons/hugeicons/sparkles';
import { HoverFacts, HoverInfo } from '@/components/ui/motion/HoverInfo';
import { useLiveStore } from '@/store/liveStore';
import { useInvestigationStore } from '@/store/investigationStore';
import { significantActivities, type GroupedActivity } from '@/lib/activityGrouping';
import { severityTone, toneColor, worstTone, type Tone } from '@/lib/riskTone';
import { inventoryRecord, ipInCidr, isOrganisationHost, observedServicePorts, organisationNetwork } from '@/lib/assetInventory';
import { ROLE_STYLE, activityPortLabel, roleStyle, type AttackRoles, type HostRole } from './attackRoles';
import './prediction.css';

interface Peer { ip: string; out: number; in: number; suspicious: boolean }

export function EntityPanel({ entityIp, roles, nextTone, activeActivityId, onSelectActivity, onSelectIp, onClear, onGenerateFindings, onEntityReport }: {
  entityIp: string | null;
  roles: AttackRoles;
  /** Risk tone of the live forecast: colours the predicted next host. */
  nextTone: Tone;
  activeActivityId: string | null;
  onSelectActivity: (a: GroupedActivity) => void;
  onSelectIp: (ip: string) => void;
  onClear: () => void;
  onGenerateFindings: () => void;
  onEntityReport: () => void;
}) {
  const { liveNodes, liveEdges, displayEvents, activities, hostEvents, session } = useLiveStore();
  const { findings, showFindingCard } = useInvestigationStore();
  // Closed by default; stays open while the analyst clicks from host to host.
  const [detailsOpen, setDetailsOpen] = useState(false);
  const replay = session?.replay;
  const record = entityIp ? inventoryRecord(entityIp, replay?.hosts) : null;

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

  const servicePorts = useMemo(() => entityIp ? observedServicePorts(hostEvents[entityIp] ?? [], entityIp) : [],
    [entityIp, hostEvents]);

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
  const style = role ? roleStyle(role, nextTone) : undefined;
  // Faint card tint matching the host's colour in the graph (blue for any other internal host).
  const hostColor = style?.color ?? '#3b82f6';
  const tint = {
    background: `color-mix(in srgb, ${hostColor} var(--role-tint), var(--bg-card))`,
    border: `1px solid color-mix(in srgb, ${hostColor} 33%, transparent)`,
  };
  const finding = showFindingCard ? findings[0] : undefined;
  // Real names only: the asset record when there is one. Without one, the live map's "Workstation" /
  // "Server" label is a guess from the address's last number, so it is not shown; "External" is a fact
  // of the address (not a private range) and is.
  const graphLabel = liveNodes.find(n => n.ip === entityIp)?.label.replace(/ \(suspicious\)$/, '') ?? null;
  const subtitle = record ? [record.hostname, record.role].filter(Boolean).join(' · ') : graphLabel === 'External' ? graphLabel : null;
  const showDetails = isOrganisationHost(entityIp, role);
  const orgNet = organisationNetwork(replay?.organisation);

  return (
    <>
      <div style={{ ...cardStyle, ...tint }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 12 }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 14, fontWeight: 800, fontFamily: 'var(--font-mono)', color: 'var(--text-primary)' }}>{entityIp}</span>
              {style && (
                <span style={{ fontSize: 9, fontWeight: 800, padding: '1px 7px', borderRadius: 999, textTransform: 'uppercase', color: style.text, background: style.bg }}>
                  {style.label}
                </span>
              )}
            </div>
            {subtitle && <div style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{subtitle}</div>}
          </div>
          <IconBtn title="Generate findings" onClick={onGenerateFindings}><Sparkles size={12} aria-hidden="true" /></IconBtn>
          <IconBtn title="Entity report" onClick={onEntityReport}><FileText size={12} /></IconBtn>
          <IconBtn title="Clear selection" onClick={onClear}><Cancel01 size={12} aria-hidden="true" /></IconBtn>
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
              const tone = severityTone(a.severity);
              return (
                <HoverInfo key={a.id} content={
                  <HoverFacts title={`${a.label} (${a.id})`} rows={[
                    ['Severity', a.severity],
                    ['Direction', outbound ? 'Initiated by this host' : 'Targeting this host'],
                    ['Ports', activityPortLabel(a)],
                    ['Events', a.eventCount.toLocaleString()],
                    ['First seen', clock(a.firstSeen)],
                    ['Last seen', clock(a.lastSeen)],
                  ]} hint={<>{a.reason}<br />Click to highlight its packets in the raw stream.</>} />
                }>
                <button type="button" onClick={() => onSelectActivity(a)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 6, width: '100%', textAlign: 'left', cursor: 'pointer',
                    padding: '6px 8px', borderRadius: 6, fontSize: 11,
                    border: `1px solid ${active ? toneColor(tone) : 'var(--border-subtle)'}`,
                    // Mixed over the card, not the tinted box behind it, so the label colours keep their contrast.
                    background: active ? `color-mix(in srgb, ${toneColor(tone)} 6%, var(--bg-card))` : 'var(--bg-card)',
                  }}>
                  <span aria-label={outbound ? 'Initiated by this host' : 'Targeting this host'} role="img" style={{ display: 'inline-flex', color: toneColor(tone), flexShrink: 0 }}>
                    {outbound ? <ArrowRight size={11} /> : <ArrowLeft size={11} />}
                  </span>
                  <span style={{ fontWeight: 700, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.label}</span>
                  <span style={{ marginLeft: 'auto', fontFamily: 'var(--font-mono)', color: active ? toneColor(tone) : 'var(--text-muted)', whiteSpace: 'nowrap', flexShrink: 0 }}>
                    : {activityPortLabel(a)}
                  </span>
                  <span style={{ fontSize: 9, fontWeight: 800, color: toneColor(tone), flexShrink: 0 }}>{a.severity}</span>
                </button>
                </HoverInfo>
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
              // A suspicious peer has no severity of its own: it takes that of the activities it shares with this host.
              const peerTone = worstTone(entityActivities.filter(a => a.sources.includes(p.ip) || a.targets.includes(p.ip)).map(a => a.severity));
              return (
                <HoverInfo key={p.ip} content={
                  <HoverFacts title={p.ip} rows={[
                    ['Sent by this host', `${p.out.toLocaleString()} pkts`],
                    ['Received', `${p.in.toLocaleString()} pkts`],
                    ['Traffic', p.suspicious ? 'Includes suspicious' : 'No suspicious packets seen'],
                  ]} hint="Click to open this host." />
                }>
                <button type="button" onClick={() => onSelectIp(p.ip)}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', padding: '4px 2px', fontSize: 11, background: 'none', border: 'none', borderBottom: '1px solid var(--border-subtle)', cursor: 'pointer', textAlign: 'left' }}>
                  <span style={{ width: 7, height: 7, borderRadius: '50%', flexShrink: 0, background: peerRole ? roleStyle(peerRole, nextTone).color
                    : liveNodes.some(n => n.ip === p.ip && n.type === 'suspicious') ? ROLE_STYLE.suspicious.color : '#3b82f6' }} />
                  <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, color: 'var(--text-primary)' }}>{p.ip}</span>
                  {p.suspicious && <span style={{ fontSize: 9, fontWeight: 800, color: toneColor(peerTone) }}>suspicious</span>}
                  <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 3, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                    {p.out > 0 && p.in > 0 ? <ArrowLeftRight size={10} /> : p.out > 0 ? <ArrowRight size={10} /> : <ArrowLeft size={10} />}
                    {(p.out + p.in).toLocaleString()} pkts
                  </span>
                </button>
                </HoverInfo>
              );
            })}
          </div>
        )}

        {/* Vulnerabilities and details: organisation-owned hosts only (rule in lib/assetInventory). */}
        {showDetails && (
          <div style={{ marginTop: 12, borderTop: '1px solid var(--border-subtle)', paddingTop: 8 }}>
            <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen}>
            <AnimateIcon animateOnHover asChild>
              <CollapsibleTrigger type="button" className="ep-details__trigger">
                <span style={{ ...sectionLabel, marginBottom: 0 }}>Vulnerabilities and details</span>
                <ArrowDown01 className="ep-details__chevron" size={13} aria-hidden="true" />
              </CollapsibleTrigger>
            </AnimateIcon>
            <CollapsibleContent>
              <div style={{ paddingTop: 8 }}>
                <dl style={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: '4px 10px', margin: '0 0 10px', fontSize: 11 }}>
                  <Kv label="Hostname" value={record?.hostname ?? 'No record'} muted={!record?.hostname} />
                  <Kv label="Role" value={record ? record.role : 'No record'} muted={!record} />
                  <Kv label="Network" value={orgNet
                    ? ipInCidr(entityIp, orgNet) ? `${orgNet} (organisation network)` : `Private address, outside ${orgNet}`
                    : 'Private address (internal)'} />
                  {(role === 'victim' || role === 'next') ? (
                    <Kv label="Attack status" value={role === 'victim' ? 'Under attack (victim)' : 'Predicted next target'} />
                  ) : roles.compromised?.includes(entityIp) ? (
                    <Kv label="Attack status" value="Attacked earlier in this incident" />
                  ) : null}
                  <Kv label="Operating system" value="No record" muted />
                  <Kv label="Criticality" value="No record" muted />
                </dl>

                <div style={sectionLabel}>Service ports seen</div>
                {servicePorts.length === 0 ? (
                  <div style={{ ...emptyText, marginBottom: 10 }}>None seen in recent packets.</div>
                ) : (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 10 }}>
                    {servicePorts.map(s => (
                      <span key={s.port} title={`${s.packets.toLocaleString()} packets on port ${s.port}`} style={chipStyle}>
                        {s.port} {s.protocols.join('/')}
                      </span>
                    ))}
                  </div>
                )}

                <div style={sectionLabel}>CVE vulnerabilities</div>
                {record && record.vulnerabilities.length > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 10 }}>
                    {record.vulnerabilities.map(v => <span key={v} style={chipStyle}>{v}</span>)}
                  </div>
                ) : (
                  <div style={{ ...emptyText, marginBottom: 10 }}>No vulnerability record for this host.</div>
                )}

                <div style={{ fontSize: 9, color: 'var(--text-muted)', lineHeight: 1.4 }}>
                  {record ? 'Hostname and role from the monitored network\'s host list.' : 'No asset record for this host.'}
                  {' '}Ports are from packets seen in this session.
                </div>
              </div>
            </CollapsibleContent>
            </Collapsible>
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
    <AnimateIcon animateOnHover asChild>
      <button type="button" onClick={onClick} title={title} aria-label={title}
        style={{ flexShrink: 0, display: 'flex', padding: 5, borderRadius: 6, border: '1px solid var(--border-subtle)', background: 'var(--bg-card)', color: 'var(--text-muted)', cursor: 'pointer' }}>
        {children}
      </button>
    </AnimateIcon>
  );
}

function Kv({ label, value, muted = false }: { label: string; value: string; muted?: boolean }) {
  return (
    <>
      <dt style={{ color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{label}</dt>
      <dd style={{ margin: 0, minWidth: 0, overflowWrap: 'anywhere', fontWeight: muted ? 500 : 700, color: muted ? 'var(--text-muted)' : 'var(--text-primary)' }}>{value}</dd>
    </>
  );
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { hour12: false });

const chipStyle: React.CSSProperties = {
  fontSize: 10, fontFamily: 'var(--font-mono)', fontWeight: 700, padding: '1px 7px', borderRadius: 999,
  border: '1px solid var(--border-default)', background: 'var(--bg-card)', color: 'var(--text-secondary)',
};

const cardStyle: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-default)',
  boxShadow: 'var(--shadow-sm)', padding: 14,
};
const sectionLabel: React.CSSProperties = {
  fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 6,
};
const emptyText: React.CSSProperties = { fontSize: 11, color: 'var(--text-muted)', marginBottom: 12 };
