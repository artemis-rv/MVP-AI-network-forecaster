import { useState } from 'react';
import { AutoHeight } from '@animate-ui/react/primitives/effects/auto-height';
import { AnimateIcon } from '@animate-ui/react/icons';
import { ArrowDown01 } from '@/components/animate-ui/icons/hugeicons/arrow-down-01';
import { HoverFacts, HoverInfo } from '@/components/ui/motion/HoverInfo';
import { RingChart } from './RingChart';
import type { GroupedActivity } from '@/lib/activityGrouping';
import type { Alert, AlertStats, AlertSeverity } from '@/types/alert';
import { severityTone, toneColor } from '@/lib/riskTone';

export interface TacticCount {
  stage: string;            // MITRE tactic (or kill-chain stage) name
  activities: number;
  events: number;
  /** Most severe / largest activity in this tactic — where a click on the row goes. */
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
  { key: 'CRITICAL', label: 'Critical', color: toneColor('critical'), stat: 'critical' },
  { key: 'HIGH',     label: 'High',     color: toneColor('high'),     stat: 'high' },
  { key: 'MEDIUM',   label: 'Medium',   color: toneColor('medium'),   stat: 'medium' },
  { key: 'LOW',      label: 'Low',      color: toneColor('low'),      stat: 'low' },
];

const titleCase = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

interface SeverityProps {
  alertStats: AlertStats | null;
  /** The alerts behind the stats, for the legend's hover cards. */
  alerts?: Alert[];
  onSeverityClick: (s: AlertSeverity) => void;
  /** Click anywhere else on the card → all alerts. */
  onAllAlertsClick: () => void;
}

/** Alerts by severity: concentric rings + legend, each opening the Alerts page. */
export function SeverityBreakdown({ alertStats, alerts, onSeverityClick, onAllAlertsClick }: SeverityProps) {
  const severity = SEVERITIES.map(s => ({ ...s, value: Number(alertStats?.[s.stat] ?? 0) }));
  const total = severity.reduce((n, s) => n + s.value, 0);
  // One ring per severity (Critical outermost), each filled to its share of all alerts
  const rings = severity.map(s => ({ key: s.key, label: s.label, value: s.value, maxValue: total, color: s.color }));
  const [hovered, setHovered] = useState<number | null>(null);

  return (
    <section className="sd-card sd-column sd-clickable" aria-label="Alerts by severity" onClick={onAllAlertsClick}>
      <div className="sd-card-head">
        <h2 className="sd-section-title">Alerts by severity</h2>
        <button type="button" className="sd-link" onClick={e => { e.stopPropagation(); onAllAlertsClick(); }}>All alerts</button>
      </div>
      {total === 0 ? (
        <div className="sd-empty">No alerts raised in this run.</div>
      ) : (
        <div className="sd-severity-body">
          <RingChart data={rings} centerLabel="alerts" centerValue={total}
            hoveredIndex={hovered} onHoverChange={setHovered}
            onRingClick={d => onSeverityClick(d.key as AlertSeverity)} />
          <div className="sd-legend">
            {severity.map((s, i) => {
              const share = `${Math.round((s.value / total) * 100)}%`;
              const row = (
                <button type="button" key={s.key} aria-disabled={!s.value} data-hovered={hovered === i}
                  onClick={e => { e.stopPropagation(); if (s.value) onSeverityClick(s.key); }}
                  onMouseEnter={() => setHovered(i)}
                  onMouseLeave={() => setHovered(null)}
                >
                  <span className="sd-dot" style={{ '--dot': s.color } as React.CSSProperties} />
                  <span>{s.label}</span>
                  <span className="sd-strong">{s.value}</span>
                  <span className="sd-meta sd-num">{share}</span>
                </button>
              );
              if (!s.value) return row;

              const own = alerts?.filter(a => a.severity === s.key) ?? [];
              const latest = [...own].sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at))[0];
              const rows: [string, React.ReactNode][] = [['Alerts', `${s.value} of ${total}`], ['Share', share]];
              if (latest) {
                rows.push(['Unresolved', own.filter(a => a.status !== 'RESOLVED').length], ['Latest', latest.title]);
              }
              return (
                <HoverInfo key={s.key} side="left" content={
                  // The card is portalled, but its clicks still bubble through React to the clickable section
                  <div onClick={e => e.stopPropagation()}>
                    <HoverFacts title={`${s.label} alerts`} rows={rows} hint="Click to view these alerts" />
                  </div>
                }>
                  {row}
                </HoverInfo>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

const COLLAPSED_TACTICS = 3;

interface CategoriesProps {
  tactics: TacticCount[];
  /** The activities behind the tactics — used to order rows by severity, then newest activity. */
  activities: GroupedActivity[];
  onTacticClick: (t: TacticCount) => void;
}

/** Attack categories of the run; each row opens its activity on Live Monitoring. */
export function AttackCategories({ tactics, activities, onTacticClick }: CategoriesProps) {
  const [showAll, setShowAll] = useState(false);

  const rows = tactics
    .map(t => ({
      ...t,
      severity: activities.find(a => a.id === t.topActivityId)?.severity ?? 'LOW',
      // firstSeen, not lastSeen: lastSeen moves with every packet batch and would keep swapping rows
      newest: Math.max(0, ...activities.filter(a => (a.mitre?.tactic ?? a.stage) === t.stage).map(a => a.firstSeen)),
    }))
    .sort((x, y) => SEV_RANK[y.severity] - SEV_RANK[x.severity] || y.newest - x.newest || x.stage.localeCompare(y.stage));
  const shown = showAll ? rows : rows.slice(0, COLLAPSED_TACTICS);

  return (
    <section className="sd-card sd-column" aria-label="Attack categories">
      <div className="sd-card-head">
        <h2 className="sd-section-title">Attack categories</h2>
        {rows.length > 0 && <span className="sd-meta">Most severe first</span>}
      </div>
      {rows.length === 0 ? (
        <div className="sd-empty">No suspicious activity in this run.</div>
      ) : (
        <AutoHeight deps={[showAll, rows.length]}>
          <ul className="sd-tactics">
            {shown.map(t => {
              const counts = `${t.activities} activit${t.activities === 1 ? 'y' : 'ies'} · ${t.events.toLocaleString()} events`;
              return (
                <li key={t.stage}>
                  <HoverInfo side="left" content={
                    <HoverFacts
                      title={t.stage}
                      rows={[
                        ['Severity', titleCase(t.severity)],
                        ['Activities', t.activities],
                        ['Events', t.events.toLocaleString()],
                        ['Top activity', t.topActivityLabel],
                        ['Activity ID', t.topActivityId],
                      ]}
                      hint="Opens the top activity on Live Monitoring"
                    />
                  }>
                    <button type="button" onClick={() => onTacticClick(t)}>
                      <span className="sd-tactic-row">
                        <span>{t.stage}</span>
                        <span className="sd-badge">
                          <span className="sd-dot" style={{ '--dot': toneColor(severityTone(t.severity)) } as React.CSSProperties} />
                          {titleCase(t.severity)}
                        </span>
                      </span>
                      <span className="sd-tactic-sub sd-num">{counts}</span>
                      <span className="sd-tactic-sub">Top: {t.topActivityLabel}</span>
                    </button>
                  </HoverInfo>
                </li>
              );
            })}
          </ul>
        </AutoHeight>
      )}
      {rows.length > COLLAPSED_TACTICS && (
        <AnimateIcon animateOnHover asChild>
          <button type="button" className="sd-link sd-expand" style={{ alignSelf: 'flex-start' }} aria-expanded={showAll} onClick={() => setShowAll(v => !v)}>
            {showAll ? 'Show fewer' : `Show all ${rows.length}`}
            <span className="sd-chevron"><ArrowDown01 size={14} aria-hidden="true" /></span>
          </button>
        </AnimateIcon>
      )}
    </section>
  );
}
