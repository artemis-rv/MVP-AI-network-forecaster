import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, PieChart, Pie, Cell } from 'recharts';
import { BarChart3, ArrowUpRight } from 'lucide-react';
import type { GroupedActivity } from '@/lib/activityGrouping';
import type { AlertStats, AlertSeverity } from '@/types/alert';

export interface TacticCount {
  stage: string;            // MITRE tactic (or kill-chain stage) name
  activities: number;
  events: number;
  /** Most severe / largest activity in this tactic — where a click on the bar goes. */
  topActivityId: string;
  topActivityLabel: string;
}

const SEV_RANK: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };

/** Attack categories of the session, ranked by activity count, then events. Shared by the Top Tactic KPI. */
export function tacticBreakdown(activities: GroupedActivity[]): TacticCount[] {
  const m = new Map<string, { activities: number; events: number; top: GroupedActivity }>();
  for (const a of activities) {
    const tactic = a.mitre?.tactic ?? a.stage;
    const t = m.get(tactic);
    if (!t) { m.set(tactic, { activities: 1, events: a.eventCount, top: a }); continue; }
    t.activities += 1;
    t.events += a.eventCount;
    const better = (SEV_RANK[a.severity] ?? 0) - (SEV_RANK[t.top.severity] ?? 0) || a.eventCount - t.top.eventCount;
    if (better > 0) t.top = a;
  }
  return [...m.entries()]
    .map(([stage, t]) => ({ stage, activities: t.activities, events: t.events, topActivityId: t.top.id, topActivityLabel: t.top.label }))
    .sort((x, y) => y.activities - x.activities || y.events - x.events);
}

const SEVERITIES: { key: AlertSeverity; label: string; color: string; stat: keyof AlertStats }[] = [
  { key: 'CRITICAL', label: 'Critical', color: 'var(--color-critical)', stat: 'critical' },
  { key: 'HIGH',     label: 'High',     color: 'var(--color-high)',     stat: 'high' },
  { key: 'MEDIUM',   label: 'Medium',   color: 'var(--color-medium)',   stat: 'medium' },
  { key: 'LOW',      label: 'Low',      color: 'var(--color-low)',      stat: 'low' },
];

// Compact axis labels for the long MITRE tactic names
const SHORT: Record<string, string> = {
  'Command and Control': 'C2',
  'Command & Control': 'C2',
  'Credential Access': 'Cred. Access',
  'Data Exfiltration': 'Exfiltration',
  'Lateral Movement': 'Lateral Mvmt',
  'Initial Access': 'Initial Access',
  'Reconnaissance': 'Recon',
};

const tooltipBox: React.CSSProperties = {
  background: 'var(--bg-card)', border: '1px solid var(--border-default)', borderRadius: 8,
  padding: '8px 10px', fontSize: 12, color: 'var(--text-primary)', boxShadow: 'var(--shadow-md, var(--shadow-sm))',
  maxWidth: 240,
};

interface Props {
  tactics: TacticCount[];
  alertStats: AlertStats | null;
  onTacticClick: (t: TacticCount) => void;
  onSeverityClick: (s: AlertSeverity) => void;
  /** Click anywhere else in the severity section → all alerts. */
  onAllAlertsClick: () => void;
}

/** Attack categories (bars → the activity on Live Monitoring) and alerts by severity (donut → Alerts page). */
export function ThreatBreakdown({ tactics, alertStats, onTacticClick, onSeverityClick, onAllAlertsClick }: Props) {
  const bars = tactics.slice(0, 5).map(t => ({ ...t, name: SHORT[t.stage] ?? t.stage }));
  const severity = SEVERITIES.map(s => ({ ...s, value: Number(alertStats?.[s.stat] ?? 0) }));
  const slices = severity.filter(s => s.value > 0);
  const total = slices.reduce((n, s) => n + s.value, 0);

  return (
    <div style={{
      background: 'var(--bg-card)', borderRadius: 'var(--radius-lg)', padding: '16px 20px',
      border: '1px solid var(--border-default)', boxShadow: 'var(--shadow-sm)',
      display: 'grid', gridTemplateColumns: 'minmax(0, 1.25fr) minmax(0, 1fr)', gap: 20,
    }}>
      {/* Attack categories */}
      <div style={{ minWidth: 0 }}>
        <Header title="Attack categories" hint="Click a bar to open its activity" />
        {bars.length === 0 ? <Empty text="No suspicious activity in this session yet." /> : (
          <div style={{ height: 170 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={bars} layout="vertical" margin={{ top: 4, right: 12, bottom: 0, left: 0 }} barCategoryGap="22%">
                <CartesianGrid horizontal={false} strokeDasharray="3 3" stroke="var(--border-subtle)" />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={88} tick={{ fontSize: 11, fill: 'var(--text-secondary)' }} axisLine={false} tickLine={false} />
                <Tooltip
                  cursor={{ fill: 'var(--bg-workspace)' }}
                  content={({ active, payload }) => {
                    const t = active ? (payload?.[0]?.payload as (TacticCount & { name: string }) | undefined) : undefined;
                    if (!t) return null;
                    return (
                      <div style={tooltipBox}>
                        <div style={{ fontWeight: 700, marginBottom: 4 }}>{t.stage}</div>
                        <div style={{ color: 'var(--text-secondary)' }}>
                          {t.activities} activit{t.activities === 1 ? 'y' : 'ies'} · {t.events.toLocaleString()} events
                        </div>
                        <div style={{ color: 'var(--text-secondary)', marginTop: 4 }}>
                          Top: <b style={{ color: 'var(--text-primary)' }}>{t.topActivityLabel}</b> ({t.topActivityId})
                        </div>
                        <div style={{ color: 'var(--primary)', marginTop: 4, fontWeight: 600 }}>Click to open →</div>
                      </div>
                    );
                  }}
                />
                <Bar dataKey="activities" fill="var(--primary)" radius={[0, 6, 6, 0]} maxBarSize={22} isAnimationActive={false}
                  style={{ cursor: 'pointer' }} onClick={(d) => onTacticClick(d as unknown as TacticCount)} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Alerts by severity */}
      <div
        role="link" tabIndex={0} aria-label="Open all alerts"
        onClick={onAllAlertsClick}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onAllAlertsClick(); } }}
        style={{ minWidth: 0, display: 'flex', flexDirection: 'column', cursor: 'pointer', borderRadius: 8, margin: -6, padding: 6, transition: 'background var(--transition-fast)' }}
        onMouseEnter={e => { e.currentTarget.style.background = 'var(--bg-workspace)'; }}
        onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
      >
        <Header title="Alerts by severity" hint="Click to view these alerts" />
        {total === 0 ? <Empty text="No alerts raised yet." /> : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, height: 170 }}>
            <div style={{ position: 'relative', width: 140, height: 140, flexShrink: 0 }}>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={slices} dataKey="value" nameKey="label" innerRadius="62%" outerRadius="100%"
                    paddingAngle={slices.length > 1 ? 2 : 0} stroke="var(--bg-card)" strokeWidth={2} isAnimationActive={false}
                    style={{ cursor: 'pointer' }} onClick={(d, _i, e) => { e?.stopPropagation(); onSeverityClick((d as unknown as { key: AlertSeverity }).key); }}>
                    {slices.map(s => <Cell key={s.key} fill={s.color} />)}
                  </Pie>
                  <Tooltip content={({ active, payload }) => {
                    const s = active ? (payload?.[0]?.payload as (typeof slices)[number] | undefined) : undefined;
                    if (!s) return null;
                    return (
                      <div style={tooltipBox}>
                        <b>{s.label}</b>: {s.value} alert{s.value === 1 ? '' : 's'} ({Math.round((s.value / total) * 100)}%)
                        <div style={{ color: 'var(--primary)', marginTop: 4, fontWeight: 600 }}>Click to view →</div>
                      </div>
                    );
                  }} />
                </PieChart>
              </ResponsiveContainer>
              <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                <span style={{ fontSize: 22, fontWeight: 800, color: 'var(--text-primary)', lineHeight: 1 }}>{total}</span>
                <span style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>alerts</span>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
              {severity.map(s => (
                <button key={s.key} onClick={e => { e.stopPropagation(); if (s.value) onSeverityClick(s.key); }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, padding: '3px 6px', margin: '0 -6px',
                    background: 'transparent', border: 'none', borderRadius: 6, textAlign: 'left',
                    cursor: s.value ? 'pointer' : 'default', color: s.value ? 'var(--text-secondary)' : 'var(--text-muted)',
                  }}
                  onMouseEnter={e => { if (s.value) e.currentTarget.style.background = 'var(--bg-workspace)'; }}
                  onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
                >
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: s.color, opacity: s.value ? 1 : 0.35, flexShrink: 0 }} />
                  <span style={{ minWidth: 52 }}>{s.label}</span>
                  <span style={{ fontWeight: 700, color: s.value ? 'var(--text-primary)' : 'var(--text-muted)' }}>{s.value}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Header({ title, hint }: { title: string; hint: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
      <h3 style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>{title}</h3>
      <span title={hint} style={{ display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
        <ArrowUpRight size={12} /> {hint.split(' ').slice(0, 2).join(' ')}
      </span>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div style={{ height: 170, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, color: 'var(--text-muted)', fontSize: 12, textAlign: 'center' }}>
      <BarChart3 size={22} />
      {text}
    </div>
  );
}
