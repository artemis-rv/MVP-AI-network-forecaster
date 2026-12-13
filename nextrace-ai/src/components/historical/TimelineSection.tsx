// NEXTRACE AI — Timeline: traffic volume per window (Bklit bar sparkline), the most severe event pinned,
// then one line per activity in time order. The full detection log is one click away.

import { useMemo, useState } from 'react';
import { BarSparkline, useSparklineHover } from '@/components/kit/bklit/sparkline';
import { ActivityTimeline } from '@/components/activity/ActivityTimeline';
import { usePaged } from '@/components/ui/motion/usePaged';
import { SEVERITY_RANK, type GroupedActivity } from '@/lib/activityGrouping';
import type { AlertSeverity } from '@/types/alert';
import type { HistoricalResult, SuspiciousEvent, TemporalWindow } from '@/types/historical';
import { Severity } from './bits';
import { Disclosure } from './Disclosure';
import { PagedList } from './PagedList';
import { activityRowId } from './ids';
import { clock, hostName, hostNames, plural, portProto } from './format';
import { activityForEvent, mostSevere } from './eventActivity';
import { denseWindows, windowIndexOf } from './traffic';

const LIMIT = 6;
const MORE_PER_PAGE = 10;
const LOG_PER_PAGE = 8;

function EventLine({ a }: { a: GroupedActivity }) {
  return (
    <>
      <span className="hpa-mono hpa-2">{clock(a.firstSeen)}</span>
      <Severity level={a.severity} />
      <strong>{a.label}</strong>
      <span className="hpa-mono" title={`${a.sources.join(', ')} → ${a.targets.map(hostName).join(', ')}`}>
        {hostNames(a.sources)} → {hostNames(a.targets)}
      </span>
      <span className="hpa-2">{portProto(a)}</span>
    </>
  );
}

function Traffic({ result, activities, onInspect }: {
  result: HistoricalResult; activities: GroupedActivity[]; onInspect: (id: string) => void;
}) {
  const windows = useMemo(() => denseWindows(result), [result]);
  const hover = useSparklineHover<TemporalWindow>();

  // Windows that hold indicators: their worst severity, and the worst activity that owns one of them.
  const marks = useMemo(() => {
    const byWindow = new Map<number, SuspiciousEvent[]>();
    for (const e of result.suspicious_events) {
      const i = windowIndexOf(e.timestamp, result);
      byWindow.set(i, [...(byWindow.get(i) ?? []), e]);
    }
    return new Map([...byWindow].map(([i, events]) => [i, {
      count: events.length,
      severity: events.map(e => e.severity.toUpperCase() as AlertSeverity).sort((x, y) => SEVERITY_RANK[y] - SEVERITY_RANK[x])[0],
      activity: mostSevere(events.flatMap(e => activityForEvent(e, activities) ?? [])),
    }]));
  }, [result, activities]);

  if (windows.length === 0) return <p className="hpa-2">No traffic windows in this capture.</p>;

  const peak = windows.reduce((p, w) => (w.packet_count > p.packet_count ? w : p));
  const at = hover.datum;
  const atActivity = at ? marks.get(at.window_index)?.activity : null;

  return (
    <div>
      <div className="hpa-2 hpa-readout">
        {at
          ? <><span className="hpa-mono">{clock(at.window_start * 1000)}</span>: {plural(at.packet_count, 'packet')}, {plural(at.flow_count, 'flow')}, {plural(marks.get(at.window_index)?.count ?? 0, 'indicator')}</>
          : <>Packets per {result.window_seconds}s window. Peak {peak.packet_count.toLocaleString()} at <span className="hpa-mono">{clock(peak.window_start * 1000)}</span></>}
      </div>
      <div className="hpa-spark" data-link={!!atActivity} onClick={() => { if (atActivity) onInspect(atActivity.id); }}>
        <BarSparkline data={windows} dataKey="packet_count" height={56} color="var(--hp-spark)" padding={0}
          barGap={windows.length > 120 ? 0 : 2} animate={false} crosshair={false} dot={false} hoverTransition={false}
          aria-label={`Packets per ${result.window_seconds} second window, peak ${peak.packet_count}`}
          {...hover.sparklineProps} />
      </div>
      {/* Windows that contain detector indicators, coloured by the worst one. */}
      <div className="hpa-marks">
        {windows.map((w, i) => {
          const mark = marks.get(w.window_index);
          const activity = mark?.activity;
          if (!mark || !activity) return null;
          const label = `${clock(w.window_start * 1000)}: ${plural(mark.count, 'indicator')}`;
          return (
            <button key={w.window_index} type="button" data-sev={mark.severity} title={label} aria-label={`${label}. Open activity`}
              onClick={() => onInspect(activity.id)}
              style={{ left: `${(i / windows.length) * 100}%`, width: `${100 / windows.length}%` }}>
              <i aria-hidden />
            </button>
          );
        })}
      </div>
      <div className="hpa-axis hpa-mono hpa-2">
        <span>{clock(result.start_timestamp * 1000)}</span>
        <span>{clock(result.end_timestamp * 1000)}</span>
      </div>
    </div>
  );
}

export function TimelineSection({ result, activities, pinned, highlight, onInspect, onLocate }: {
  result: HistoricalResult;
  activities: GroupedActivity[];
  pinned: GroupedActivity | null;
  /** Row to mark, from a ?focus deep link or "Show in activity list". */
  highlight: { id: string; key: string | number } | null;
  onInspect: (id: string) => void;
  onLocate: (id: string) => void;
}) {
  const ordered = [...activities].sort((a, b) => a.firstSeen - b.firstSeen);
  const [moreOpen, setMoreOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const morePages = usePaged(ordered.slice(LIMIT), MORE_PER_PAGE);

  // The detection log is paged by entry: each page hands the shared timeline only its own milestones.
  const logEntries = activities
    .flatMap(a => a.milestones.map(milestone => ({ id: a.id, ts: milestone.ts, milestone })))
    .sort((a, b) => a.ts - b.ts);
  const logPages = usePaged(logEntries, LOG_PER_PAGE, Infinity); // opens on the newest entries
  const logActivities = activities
    .map(a => ({ ...a, milestones: logPages.pageItems.filter(e => e.id === a.id).map(e => e.milestone) }))
    .filter(a => a.milestones.length > 0);

  // A highlighted row beyond the first few has to be visible.
  const [seen, setSeen] = useState<string | number | null>(null);
  if (highlight && highlight.key !== seen) {
    setSeen(highlight.key);
    const index = ordered.findIndex(a => a.id === highlight.id);
    if (index >= LIMIT) {
      setMoreOpen(true);
      morePages.setPage(Math.floor((index - LIMIT) / MORE_PER_PAGE) + 1);
    }
  }

  const row = (a: GroupedActivity) => (
    <li key={a.id}>
      <button type="button" id={activityRowId(a.id)} className="hpa-row hpa-event" data-pinned={a.id === pinned?.id || undefined}
        aria-current={highlight?.id === a.id || undefined} onClick={() => onInspect(a.id)}>
        <EventLine a={a} />
      </button>
    </li>
  );

  return (
    <section className="hpa-card hpa-section" data-tour="hist-timeline">
      <h2 className="hpa-title">Timeline</h2>
      {pinned && (
        <div>
          <div className="hpa-label">Pinned: most severe event</div>
          <button type="button" className="hpa-row hpa-event hpa-pinned" data-sev={pinned.severity} onClick={() => onInspect(pinned.id)}>
            <EventLine a={pinned} />
          </button>
        </div>
      )}
      <Traffic result={result} activities={activities} onInspect={onInspect} />
      {ordered.length > 0 && (
        <>
          <div>
            <div className="hpa-label">All activities, in time order</div>
            <ol className="hpa-rows">{ordered.slice(0, LIMIT).map(row)}</ol>
          </div>
          {ordered.length > LIMIT && (
            <Disclosure open={moreOpen} onOpenChange={setMoreOpen} label={moreOpen ? 'Show fewer' : `Show all (${ordered.length - LIMIT} more)`}>
              <PagedList {...morePages} label="Activity pages">
                <ol className="hpa-rows" start={LIMIT + morePages.first}>{morePages.pageItems.map(row)}</ol>
              </PagedList>
            </Disclosure>
          )}
          <Disclosure open={logOpen} onOpenChange={setLogOpen} label={`Detection log (${plural(logEntries.length, 'entry', 'entries')})`}>
            <PagedList {...logPages} label="Detection log pages">
              <div className="hpa-log">
                {/* Remounted per page so an entry left open does not carry over; the height fits one page. */}
                <ActivityTimeline key={logPages.page} activities={logActivities} onSelect={a => onInspect(a.id)} onLocate={a => onLocate(a.id)}
                  maxHeight={2000} emptyText="No major suspicious events in this capture." />
              </div>
            </PagedList>
          </Disclosure>
        </>
      )}
    </section>
  );
}
