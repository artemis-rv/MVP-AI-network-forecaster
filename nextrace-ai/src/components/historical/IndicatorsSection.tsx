// NEXTRACE AI — Indicators found: the three that matter most (Magic UI Animated List), the rest behind
// "Show all". Every row is taken verbatim from the analysis result or the grouped activities.

import { useMemo } from 'react';
import { AnimatedList } from '@/components/kit/magicui/animated-list';
import { HoverFacts, HoverInfo } from '@/components/ui/motion/HoverInfo';
import { usePaged } from '@/components/ui/motion/usePaged';
import { assetRole } from '@/lib/socPlaybook';
import type { GroupedActivity } from '@/lib/activityGrouping';
import type { AlertSeverity } from '@/types/alert';
import { scoreTone, severityTone, toneColor, type RiskTone } from '@/lib/riskTone';
import type { SuspiciousEvent } from '@/types/historical';
import { INDICATORS_SECTION_ID, type OverviewIndicators } from './overviewIndicators';
import { Severity, Tech } from './bits';
import { Disclosure } from './Disclosure';
import { PagedList } from './PagedList';
import { clock, hostName, plural } from './format';
import { activityForEvent } from './eventActivity';

const TOP = 3;
const PAGE_SIZE = 8;

interface Row {
  key: string;
  rank: number;
  kind: string;
  value: string;
  detail: string;
  note?: string;
  /** Risk tone of the row: from its score or its activity's severity. */
  tone?: RiskTone;
  onClick?: () => void;
  /** Extra facts for the hover card, beyond what the row already shows. */
  facts: [string, React.ReactNode][];
}

function IndicatorRow({ row }: { row: Row }) {
  const body = (
    <>
      <span className="hpa-kind">{row.kind}</span>
      <span className="hpa-row-main"><Tech text={row.value} /></span>
      {row.detail && <span className="hpa-2"><Tech text={row.detail} /></span>}
      {row.note && <span className="hpa-note" data-toned={row.tone ? true : undefined}>{row.note}</span>}
    </>
  );
  const props = {
    className: 'hpa-row hpa-indicator',
    'data-toned': row.tone ? true : undefined,
    style: row.tone ? { '--row-tone': toneColor(row.tone) } as React.CSSProperties : undefined,
  };
  return (
    <HoverInfo align="start" content={<HoverFacts title={row.value} rows={row.facts} hint={row.kind} />}>
      {row.onClick
        ? <button type="button" {...props} onClick={row.onClick}>{body}</button>
        : <div {...props}>{body}</div>}
    </HoverInfo>
  );
}

export function IndicatorsSection({ indicators: ind, events, activities, open, onOpenChange, onInspect, onSelectHost }: {
  indicators: OverviewIndicators;
  events: SuspiciousEvent[];
  activities: GroupedActivity[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onInspect: (activityId: string) => void;
  onSelectHost: (ip: string) => void;
}) {
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [
      ...ind.resources.map(r => ({
        key: `r-${r.key}`,
        rank: r.executable ? 100 : 50,
        kind: r.kind === 'Signature' ? 'Signature match' : `${r.kind} request`,
        value: r.value,
        detail: `${r.src} → ${r.dst}:${r.port}${r.count > 1 ? `, ${r.count} times` : ''}`,
        note: r.executable ? 'Executable' : undefined,
        tone: r.executable ? 'critical' as const : undefined,
        facts: [['Source', r.src], ['Destination', r.dst], ['Port', r.port], ['Times seen', r.count.toLocaleString()]] as Row['facts'],
      })),
      ...ind.credentials.map(c => ({
        key: `c-${c.key}`,
        rank: c.kind === 'valid_use' ? 95 : 70,
        kind: c.kind === 'valid_use' ? 'Credential use' : 'Credential guessing',
        value: c.text,
        detail: '',
        tone: c.kind === 'valid_use' ? severityTone(activities.find(a => a.id === c.activityId)?.severity ?? 'CRITICAL') : undefined,
        onClick: () => onInspect(c.activityId),
        facts: activities.filter(a => a.id === c.activityId).flatMap(a => [
          ['Activity', a.id], ['Severity', <Severity key="sev" level={a.severity} />],
          ['First seen', clock(a.firstSeen)], ['Last seen', clock(a.lastSeen)],
        ] as Row['facts']),
      })),
      ...ind.domains.map(d => ({
        key: `d-${d.domain}`,
        rank: 60,
        kind: 'Suspicious domain',
        value: d.domain,
        detail: `${d.src} → ${d.dst}`,
        facts: [['Source', d.src], ['Destination', d.dst], ['Times seen', d.count.toLocaleString()]] as Row['facts'],
      })),
      ...ind.flagged.map(f => ({
        key: `f-${f.ip}`,
        rank: f.riskLevel === 'High' ? 80 : f.riskLevel === 'Medium' ? 40 : 30,
        kind: 'Flagged host',
        value: f.ip,
        detail: `${f.status}${f.external ? ', external' : ''}`,
        note: `${f.riskLevel} risk ${f.riskScore}`,
        tone: scoreTone(f.riskScore),
        onClick: () => onSelectHost(f.ip),
        facts: [
          ['Role', assetRole(f.ip)],
          ['Scope', f.external ? 'External' : 'Internal'],
          ['Activities', activities.filter(a => a.sources.includes(f.ip) || a.targets.includes(f.ip)).map(a => a.label).join(', ') || '—'],
        ] as Row['facts'],
      })),
    ];
    return out.sort((a, b) => b.rank - a.rank);
  }, [ind, activities, onInspect, onSelectHost]);

  const top = rows.slice(0, TOP);
  const rest = rows.slice(TOP);
  const restPages = usePaged(rest, PAGE_SIZE);
  const eventPages = usePaged(events, PAGE_SIZE);
  const detector = plural(events.length, 'detector indicator');
  // Says what is hidden: summarised indicators and raw detector indicators are different things.
  const showAll = rest.length === 0 ? `Show all ${detector}`
    : `Show all (${rest.length} more${events.length ? `, plus ${detector}` : ''})`;
  const missing = [
    ind.resources.length === 0 && 'requested files or signatures',
    ind.domains.length === 0 && 'suspicious domains',
    ind.credentials.length === 0 && 'credential activity',
  ].filter(Boolean);

  return (
    <section id={INDICATORS_SECTION_ID} className="hpa-card hpa-section" data-tour="hist-indicators">
      <h2 className="hpa-title">Indicators found</h2>
      {top.length === 0 && <p className="hpa-2">None observed in this capture.</p>}
      <AnimatedList className="hpa-rows">
        {top.map(r => <IndicatorRow key={r.key} row={r} />)}
      </AnimatedList>

      {(rest.length > 0 || events.length > 0) && (
        <Disclosure open={open} onOpenChange={onOpenChange} label={open ? 'Show fewer' : showAll}>
          {rest.length > 0 && (
            <PagedList {...restPages} label="Indicator pages">
              <ul className="hpa-rows">
                {restPages.pageItems.map(r => <li key={r.key}><IndicatorRow row={r} /></li>)}
              </ul>
            </PagedList>
          )}
          {events.length > 0 && (
            <>
              <div className="hpa-label">{plural(events.length, 'detector indicator')}</div>
              <PagedList {...eventPages} label="Detector indicator pages">
                <ul className="hpa-rows">
                  {eventPages.pageItems.map(e => {
                    const activity = activityForEvent(e, activities);
                    const body = (
                      <>
                        <span className="hpa-mono hpa-2">{clock(e.timestamp * 1000)}</span>
                        <Severity level={e.severity.toUpperCase() as AlertSeverity} />
                        <span className="hpa-mono">{e.src_ip} → {hostName(e.dst_ip)}{e.port ? `:${e.port}` : ''}</span>
                        <span className="hpa-2 hpa-reason"><Tech text={e.reason} /></span>
                      </>
                    );
                    return (
                      <li key={e.event_id}>
                        <HoverInfo align="start" content={<HoverFacts title={e.type}
                          rows={[
                            ['Protocol', e.protocol],
                            ...(activity ? [['Activity', activity.id] as [string, React.ReactNode]] : []),
                            ...(e.payload_info ? [['Payload', e.payload_info] as [string, React.ReactNode]] : []),
                          ]} />}>
                          {activity
                            ? <button type="button" className="hpa-row" onClick={() => onInspect(activity.id)}>{body}</button>
                            : <div className="hpa-row">{body}</div>}
                        </HoverInfo>
                      </li>
                    );
                  })}
                </ul>
              </PagedList>
            </>
          )}
        </Disclosure>
      )}

      {(missing.length > 0 || ind.credentials.length > 0) && (
        <p className="hpa-2 hpa-footnote">
          {missing.length > 0 && `Not observed in this capture: ${missing.join(', ')}. `}
          {ind.credentials.length > 0 && 'Account names and passwords are not recoverable from this capture.'}
        </p>
      )}
    </section>
  );
}
