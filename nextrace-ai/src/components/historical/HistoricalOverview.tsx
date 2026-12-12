// NEXTRACE AI — Historical PCAP overview.
// Already a summary: what happened (one line per activity), affected assets, indicators found, next actions.
// All values come from the analysis result / grouped activities; untrusted strings are rendered as React text.

import { useMemo } from 'react';
import { FileWarning, Globe, Flag, KeyRound, Info } from 'lucide-react';
import type { GroupedActivity } from '@/lib/activityGrouping';
import type { AffectedAsset, RecommendedAction } from '@/lib/socPlaybook';
import type { SuspiciousEvent } from '@/types/historical';
import type { DashboardEntity } from '@/utils/entityRisk';
import { SeverityPill } from '@/components/activity/ActivityList';
import { buildOverviewIndicators, INDICATORS_SECTION_ID } from './overviewIndicators';

const NONE = 'None observed in this capture';

function msToTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-US', { hour12: false });
}

const hosts = (ips: string[]) => ips.filter(ip => ip && ip !== 'multiple_targets');

function hostList(ips: string[]): string {
  const h = hosts(ips);
  if (h.length === 0) return 'unknown';
  return h.length <= 2 ? h.join(', ') : `${h[0]} +${h.length - 1}`;
}

function portProto(a: GroupedActivity): string {
  const proto = a.protocols.join('/');
  if (a.portCount === 0) return proto;
  const ports = a.portCount > 3 ? `${a.portCount} ports` : `port ${a.ports.slice(0, 3).join(', ')}`;
  return proto ? `${ports} · ${proto}` : ports;
}

// ── Styles ───────────────────────────────────────────────────────────────────

const sectionHeading: React.CSSProperties = {
  fontSize: 13, fontWeight: 800, color: 'var(--text-primary)', textTransform: 'uppercase', letterSpacing: '0.4px',
  display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10,
};

const card: React.CSSProperties = {
  background: 'var(--bg-workspace)', border: '1px solid var(--border-subtle)', borderRadius: 10, padding: '12px 14px',
};

const rowBtn: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left',
  padding: '7px 8px', borderRadius: 8, border: '1px solid transparent', background: 'transparent',
  cursor: 'pointer', fontSize: 13.5, color: 'var(--text-secondary)', minWidth: 0,
};

const mono: React.CSSProperties = { fontFamily: 'var(--font-mono)' };

function CountBadge({ n }: { n: number }) {
  return (
    <span style={{ fontSize: 11, fontWeight: 800, padding: '1px 8px', borderRadius: 999, background: n ? 'var(--primary-light)' : 'var(--bg-card)', color: n ? 'var(--primary)' : 'var(--text-muted)', border: '1px solid var(--border-default)' }}>
      {n}
    </span>
  );
}

function EmptyLine() {
  return <div style={{ fontSize: 13, color: 'var(--text-muted)', fontStyle: 'italic', padding: '2px 0' }}>{NONE}</div>;
}

function hoverOn(e: React.MouseEvent<HTMLElement>) {
  e.currentTarget.style.background = 'var(--bg-card)';
  e.currentTarget.style.borderColor = 'var(--border-default)';
}
function hoverOff(e: React.MouseEvent<HTMLElement>) {
  e.currentTarget.style.background = 'transparent';
  e.currentTarget.style.borderColor = 'transparent';
}

const PRIORITY_STYLE: Record<RecommendedAction['priority'], { color: string; bg: string; label: string }> = {
  Immediate: { color: 'var(--color-critical)', bg: 'rgba(220,38,38,0.10)', label: 'IMMEDIATE' },
  Next: { color: '#b45309', bg: 'rgba(245,158,11,0.14)', label: 'NEXT' },
  'Follow-up': { color: 'var(--text-muted)', bg: 'var(--bg-card)', label: 'LATER' },
};

// ── Component ────────────────────────────────────────────────────────────────

export function HistoricalOverview({ activities, events, entities, assets, actions, steps, onInspect, onSelectEntity }: {
  activities: GroupedActivity[];
  events: SuspiciousEvent[];
  entities: DashboardEntity[];
  assets: AffectedAsset[];
  actions: RecommendedAction[];
  steps: string[];
  onInspect: (activityId: string) => void;
  onSelectEntity: (ip: string) => void;
}) {
  const ordered = useMemo(() => [...activities].sort((a, b) => a.firstSeen - b.firstSeen), [activities]);
  const ind = useMemo(() => buildOverviewIndicators(events, activities, entities), [events, activities, entities]);

  return (
    <div data-tour="hist-overview" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 18, alignItems: 'start' }}>
      {/* ── Left: what happened + affected assets ── */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18, minWidth: 0 }}>
        <section style={card}>
          <div style={sectionHeading}>What happened <CountBadge n={ordered.length} /></div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {ordered.map(a => {
              const flow = `${hostList(a.sources)} → ${hostList(a.targets)}`;
              const pp = portProto(a);
              const full = `${msToTime(a.firstSeen)} ${a.severity} ${a.label} — ${flow}${pp ? ` (${pp})` : ''}`;
              return (
                <button key={a.id} type="button" title={full} onClick={() => onInspect(a.id)} onMouseEnter={hoverOn} onMouseLeave={hoverOff} style={rowBtn}>
                  <span style={{ ...mono, fontSize: 12, color: 'var(--text-muted)', flexShrink: 0 }}>{msToTime(a.firstSeen)}</span>
                  <span style={{ flexShrink: 0 }}><SeverityPill severity={a.severity} /></span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
                    <strong style={{ color: 'var(--text-primary)', fontWeight: 700 }}>{a.label}</strong>
                    <span style={{ ...mono, fontSize: 12.5, marginLeft: 8 }}>{flow}</span>
                    {pp && <span style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 8 }}>{pp}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <section style={card}>
          <div style={sectionHeading}>Affected assets <CountBadge n={assets.length} /></div>
          {assets.length === 0 ? <EmptyLine /> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {assets.map(x => (
                <button key={x.ip} type="button" title={`${x.ip} — ${x.role}: ${x.impact}`} onClick={() => onSelectEntity(x.ip)} onMouseEnter={hoverOn} onMouseLeave={hoverOff} style={rowBtn}>
                  <span style={{ ...mono, fontWeight: 800, color: 'var(--text-primary)', flexShrink: 0 }}>{x.ip}</span>
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', flexShrink: 0 }}>{x.role}</span>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.impact}</span>
                  <span style={{ flexShrink: 0 }}><SeverityPill severity={x.severity} /></span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* ── Right: indicators + next actions ── */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18, minWidth: 0 }}>
        <section id={INDICATORS_SECTION_ID} style={{ ...card, scrollMarginTop: 16 }}>
          <div style={sectionHeading}>Indicators found</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <IndicatorGroup icon={<FileWarning size={14} />} title="Resources" count={ind.resources.length}>
              {ind.resources.map(r => (
                <div key={r.key} title={`${r.kind} ${r.value} — ${r.src} → ${r.dst}:${r.port}`} style={chipRow(r.executable)}>
                  <span style={{ fontSize: 11, fontWeight: 800, color: r.executable ? 'var(--color-critical)' : 'var(--text-muted)', flexShrink: 0 }}>{r.kind}</span>
                  <span style={{ ...mono, fontWeight: 700, color: r.executable ? 'var(--color-critical)' : 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{r.value}</span>
                  {r.executable && <span style={{ fontSize: 10, fontWeight: 800, color: 'var(--color-critical)', border: '1px solid var(--color-critical)', borderRadius: 999, padding: '0 6px', flexShrink: 0 }}>EXECUTABLE</span>}
                  <span style={{ ...mono, fontSize: 12, color: 'var(--text-muted)', marginLeft: 'auto', flexShrink: 0 }}>{r.src} → {r.dst}{r.count > 1 ? ` ×${r.count}` : ''}</span>
                </div>
              ))}
            </IndicatorGroup>

            <IndicatorGroup icon={<Globe size={14} />} title="Suspicious domains" count={ind.domains.length}>
              {ind.domains.map(d => (
                <div key={d.domain} title={`${d.domain} — ${d.src} → ${d.dst}`} style={chipRow(false)}>
                  <span style={{ ...mono, fontWeight: 700, color: 'var(--text-primary)' }}>{d.domain}</span>
                  <span style={{ ...mono, fontSize: 12, color: 'var(--text-muted)', marginLeft: 'auto' }}>{d.src} → {d.dst}</span>
                </div>
              ))}
            </IndicatorGroup>

            <IndicatorGroup icon={<Flag size={14} />} title="Flagged entities" count={ind.flagged.length}>
              {ind.flagged.map(f => (
                <button key={f.ip} type="button" title={`Open ${f.ip} in Entities`} onClick={() => onSelectEntity(f.ip)} style={{ ...chipRow(f.riskLevel === 'High'), cursor: 'pointer', width: '100%', textAlign: 'left' }}>
                  <span style={{ ...mono, fontWeight: 800, color: 'var(--text-primary)' }}>{f.ip}</span>
                  {f.external && <span style={{ fontSize: 10, fontWeight: 800, color: 'var(--color-high)', border: '1px solid var(--color-high)', borderRadius: 999, padding: '0 6px' }}>EXTERNAL</span>}
                  <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{f.status}</span>
                  <span style={{ marginLeft: 'auto', fontSize: 12.5, fontWeight: 800, color: f.riskLevel === 'High' ? 'var(--color-critical)' : f.riskLevel === 'Medium' ? '#b45309' : 'var(--text-muted)' }}>
                    {f.riskLevel} <span style={{ ...mono, fontWeight: 600, color: 'var(--text-muted)' }}>{f.riskScore}</span>
                  </span>
                </button>
              ))}
            </IndicatorGroup>

            <IndicatorGroup icon={<KeyRound size={14} />} title="Credentials" count={ind.credentials.length}>
              {ind.credentials.map(c => (
                <button key={c.key} type="button" title={c.text} onClick={() => onInspect(c.activityId)} style={{ ...chipRow(c.kind === 'valid_use'), cursor: 'pointer', width: '100%', textAlign: 'left' }}>
                  <span style={{ fontSize: 13, color: c.kind === 'valid_use' ? 'var(--color-critical)' : 'var(--text-primary)', fontWeight: c.kind === 'valid_use' ? 700 : 500, lineHeight: 1.45 }}>{c.text}</span>
                </button>
              ))}
              {ind.credentials.length > 0 && (
                <div style={{ fontSize: 12, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                  <Info size={12} /> Account names and passwords are not recoverable from this capture.
                </div>
              )}
            </IndicatorGroup>
          </div>
        </section>

        <section style={card}>
          <div style={sectionHeading}>Next actions</div>
          {actions.length === 0 ? <EmptyLine /> : (
            <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {actions.map((r, i) => {
                const p = PRIORITY_STYLE[r.priority];
                return (
                  <li key={i} title={r.rationale} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                    <span style={{ flexShrink: 0, minWidth: 74, textAlign: 'center', fontSize: 10, fontWeight: 800, letterSpacing: '0.4px', padding: '3px 8px', borderRadius: 999, color: p.color, background: p.bg, border: `1px solid ${p.color}` }}>{p.label}</span>
                    <span style={{ fontSize: 13, color: 'var(--text-primary)', lineHeight: 1.5, fontWeight: r.priority === 'Immediate' ? 600 : 400 }}>{r.action}</span>
                  </li>
                );
              })}
            </ol>
          )}
          {steps.length > 0 && (
            <>
              <div style={{ ...sectionHeading, fontSize: 12, marginTop: 16, marginBottom: 8, color: 'var(--text-secondary)' }}>Investigate next</div>
              <ol style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {steps.map((st, i) => <li key={i} style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.5 }}>{st}</li>)}
              </ol>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function chipRow(highlight: boolean): React.CSSProperties {
  return {
    display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 13, padding: '6px 10px', borderRadius: 8,
    background: highlight ? 'rgba(220,38,38,0.06)' : 'var(--bg-card)',
    border: `1px solid ${highlight ? 'rgba(220,38,38,0.35)' : 'var(--border-default)'}`,
    color: 'var(--text-secondary)',
  };
}

function IndicatorGroup({ icon, title, count, children }: { icon: React.ReactNode; title: string; count: number; children: React.ReactNode }) {
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>
        <span style={{ color: 'var(--text-muted)', display: 'flex' }}>{icon}</span>
        {title}
        <CountBadge n={count} />
      </div>
      {count === 0 ? <EmptyLine /> : <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>{children}</div>}
    </div>
  );
}
