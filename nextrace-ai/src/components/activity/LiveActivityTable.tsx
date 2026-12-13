// NEXTRACE AI — Live Monitoring activity table
// One row per grouped activity. A row leads with severity and confidence; ports, counts, bytes and a
// short packet sample appear only when the analyst expands it. The table body is the page's only scroll
// region, and the reader's position is held when rows arrive above it.

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import type { AlertSeverity } from '@/types/alert';
import {
  type ActivitySample, type GroupedActivity, isActivityActive,
  formatActivityBytes, formatActivityDuration,
} from '@/lib/activityGrouping';

const SAMPLE_SIZE = 8;
const FLASH_MS = 2400;

const SEVERITY_LABEL: Record<AlertSeverity, string> = {
  CRITICAL: 'Critical', HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low',
};

/** Packets of one expanded activity, frozen at the moment they were asked for. */
interface OpenRow {
  id: string;
  packets: ActivitySample[];
  total: number;
  at: number;
}

function snapshot(a: GroupedActivity): OpenRow {
  const packets = [...a.samples].sort((x, y) => y.ts - x.ts).slice(0, SAMPLE_SIZE);
  return { id: a.id, packets, total: a.eventCount, at: Date.now() };
}

function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-US', { hour12: false });
}

function sourceToTarget(a: GroupedActivity): string {
  const source = `${a.sources[0]}${a.sources.length > 1 ? ` +${a.sources.length - 1}` : ''}`;
  return `${source} → ${a.targets.length > 1 ? `${a.targets.length} hosts` : a.targets[0]}`;
}

function portList(a: GroupedActivity): string {
  if (a.portCount === 0) return 'Not available';
  const shown = [...a.ports].sort((x, y) => x - y).slice(0, 12);
  const more = a.portCount - shown.length;
  return `${shown.join(', ')}${more > 0 ? ` +${more} more` : ''}`;
}

const endpoint = (ip: string, port?: number) => (port ? `${ip}:${port}` : ip);

export function LiveActivityTable({
  activities, running, paused = false, pausedAt, onSelect, highlight, emptyTitle, emptyBody,
}: {
  activities: GroupedActivity[];
  /** False once the session is stopped: nothing is ongoing then, however recent its last packet. */
  running: boolean;
  /** Stopped with Stop and resumable: open activities read "Paused", not "Ended" (Start continues them). */
  paused?: boolean;
  /** When the run was paused (ms): an activity still open at that moment reads "Paused". */
  pausedAt?: number;
  onSelect: (a: GroupedActivity) => void;
  /** Deep-linked activity: scrolled into view and briefly highlighted. */
  highlight: { id: string; key: string | number } | null;
  emptyTitle: string;
  emptyBody: string;
}) {
  // Ordered by first seen (newest on top) so ongoing activities do not swap places as they update.
  const rows = [...activities].sort((a, b) => b.firstSeen - a.firstSeen || a.id.localeCompare(b.id));
  const [open, setOpen] = useState<OpenRow | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** First row the reader can see and where it sat, so rows arriving above do not move it. */
  const anchor = useRef<{ key: string; top: number } | null>(null);
  /** Row the analyst has just expanded, until its details have been brought into view. */
  const reveal = useRef<string | null>(null);

  const rememberPosition = () => {
    const box = scrollRef.current;
    anchor.current = null;
    if (!box || box.scrollTop <= 0) return; // at the top, new activities simply appear
    const head = box.querySelector('thead')?.getBoundingClientRect().height ?? 0;
    const edge = box.getBoundingClientRect().top + head;
    const row = Array.from(box.querySelectorAll<HTMLElement>('tr[data-row-key]'))
      .find(r => r.getBoundingClientRect().bottom > edge);
    if (row) anchor.current = { key: row.dataset.rowKey!, top: row.offsetTop };
  };

  useLayoutEffect(() => {
    const box = scrollRef.current;
    const held = anchor.current;
    if (box && held) {
      const row = box.querySelector<HTMLElement>(`tr[data-row-key="${CSS.escape(held.key)}"]`);
      const shift = row ? row.offsetTop - held.top : 0;
      if (shift !== 0) box.scrollTop += shift;
    }
    // After an expand only: if the details end below the fold, bring the row up under the header.
    if (box && reveal.current) {
      const row = box.querySelector<HTMLElement>(`tr[data-row-key="${CSS.escape(reveal.current)}"]`);
      const detail = row?.nextElementSibling as HTMLElement | null | undefined;
      if (row && detail && detail.offsetTop + detail.offsetHeight > box.scrollTop + box.clientHeight) {
        box.scrollTop = row.offsetTop - (box.querySelector('thead')?.offsetHeight ?? 0);
      }
      reveal.current = null;
    }
    rememberPosition();
  });

  // The one scroll the app performs: the analyst followed a link to a particular activity.
  useEffect(() => {
    if (!highlight) return;
    const box = scrollRef.current;
    const row = box?.querySelector<HTMLElement>(`tr[data-activity-id="${CSS.escape(highlight.id)}"]`);
    if (!box || !row) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollTo({
      top: Math.max(0, row.offsetTop - (box.clientHeight - row.offsetHeight) / 2),
      behavior: reduced ? 'auto' : 'smooth',
    });
    row.setAttribute('data-flash', '');
    const timer = setTimeout(() => row.removeAttribute('data-flash'), FLASH_MS);
    return () => { clearTimeout(timer); row.removeAttribute('data-flash'); };
  }, [highlight]);

  const toggle = (a: GroupedActivity, row: HTMLTableRowElement | null) => {
    const expanding = open?.id !== a.id;
    // Hold this row still while another row's details open or close above it.
    if (row) anchor.current = { key: a.id, top: row.offsetTop };
    reveal.current = expanding ? a.id : null;
    setOpen(expanding ? snapshot(a) : null);
  };

  if (rows.length === 0) {
    return (
      <div className="lm-empty">
        <div className="lm-empty__title">{emptyTitle}</div>
        <p className="lm-empty__body">{emptyBody}</p>
      </div>
    );
  }

  return (
    <div ref={scrollRef} className="lm-scroll" onScroll={rememberPosition}>
      <table className="lm-table">
        <thead>
          <tr>
            <th className="lm-col-toggle" aria-label="Details" />
            <th className="lm-col-severity">Severity</th>
            <th className="lm-col-confidence">Confidence</th>
            <th>Activity</th>
            <th className="lm-col-seen">First seen</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(a => {
            const expanded = open?.id === a.id;
            const detailId = `lm-detail-${a.id}`;
            return (
              <Fragment key={a.id}>
                <tr
                  className={`lm-row lm-row--${a.severity.toLowerCase()}`}
                  data-row-key={a.id}
                  data-activity-id={a.id}
                  data-open={expanded}
                  onClick={() => onSelect(a)}
                >
                  {/* The whole cell toggles, so a near miss on the button does not leave the page. */}
                  <td
                    className="lm-cell-toggle"
                    onClick={e => {
                      e.stopPropagation();
                      toggle(a, e.currentTarget.closest('tr'));
                    }}
                  >
                    <button
                      type="button"
                      className="lm-toggle"
                      aria-expanded={expanded}
                      aria-controls={expanded ? detailId : undefined}
                      aria-label={`${expanded ? 'Hide' : 'Show'} details for ${a.label} (${a.id})`}
                      title={expanded ? 'Hide details' : 'Show details and recent packets'}
                    >
                      {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    </button>
                  </td>
                  <td><span className={`lm-badge lm-badge--${a.severity.toLowerCase()}`}>{SEVERITY_LABEL[a.severity]}</span></td>
                  <td><span className={`lm-confidence lm-confidence--${a.severity.toLowerCase()}`}>{a.confidence}%</span></td>
                  <td>
                    {/* The click bubbles to the row, which opens the activity. */}
                    <button type="button" className="lm-name lm-ellipsis" title={`Open ${a.label} in Attack Prediction`}>{a.label}</button>
                    <span className="lm-sub lm-ellipsis">{sourceToTarget(a)}</span>
                  </td>
                  <td>
                    <span className="lm-sub lm-ellipsis">{clock(a.firstSeen)}</span>
                    <span className="lm-sub lm-ellipsis">{running && isActivityActive(a) ? 'Ongoing' : paused && isActivityActive(a, pausedAt) ? 'Paused' : 'Ended'}</span>
                  </td>
                </tr>
                {open && expanded && (
                  <tr className="lm-detail" id={detailId} data-row-key={`${a.id}:detail`}>
                    <td colSpan={5}>
                      <Details activity={a} open={open} onRefresh={() => setOpen(snapshot(a))} onInvestigate={() => onSelect(a)} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Details({ activity: a, open, onRefresh, onInvestigate }: {
  activity: GroupedActivity;
  open: OpenRow;
  onRefresh: () => void;
  onInvestigate: () => void;
}) {
  return (
    <>
      <p className="lm-reason">{a.reason}</p>

      <dl className="lm-facts">
        <Fact label={a.sources.length > 1 ? `Sources (${a.sources.length})` : 'Source'} value={a.sources.join(', ')} />
        <Fact label={a.targets.length > 1 ? `Targets (${a.targets.length})` : 'Target'} value={a.targets.join(', ')} />
        <Fact label="Protocol" value={a.protocols.join(', ')} />
        <Fact label={`Destination ports (${a.portCount})`} value={portList(a)} />
        <Fact label="Events" value={a.eventCount.toLocaleString()} />
        <Fact label="Bytes" value={a.bytes !== null ? formatActivityBytes(a.bytes) : 'Not available'} />
        <Fact label="Time range" value={`${clock(a.firstSeen)} – ${clock(a.lastSeen)} (${formatActivityDuration(a.lastSeen - a.firstSeen)})`} />
        <Fact label="Stage" value={a.stage} />
        <Fact label="Alerts" value={a.alertIds.length.toString()} />
        <Fact label="Activity ID" value={a.id} />
        {a.mitre && <Fact label="MITRE ATT&CK" value={`${a.mitre.id} ${a.mitre.name} (${a.mitre.tactic})`} />}
      </dl>

      <div className="lm-sample">
        <div className="lm-sample__head">
          <div>
            <h4 className="lm-sample__title">Recent packet sample</h4>
            {open.packets.length > 0 && (
              <span className="lm-sub">
                Last {open.packets.length} of {open.total.toLocaleString()} grouped packets, as of {clock(open.at)}
              </span>
            )}
          </div>
          <button type="button" className="lm-btn lm-btn--small" onClick={onRefresh}>Refresh sample</button>
        </div>
        {open.packets.length === 0 ? (
          <p className="lm-sub">No packets are retained for this activity.</p>
        ) : (
          <table className="lm-packets">
            <thead>
              <tr>
                <th className="lm-p-time">Time</th>
                <th className="lm-p-proto">Protocol</th>
                <th className="lm-p-host">Source</th>
                <th className="lm-p-host">Destination</th>
                <th className="lm-p-size">Size</th>
                <th>Info</th>
              </tr>
            </thead>
            <tbody>
              {open.packets.map((p, i) => (
                <tr key={`${p.ts}-${i}`}>
                  <td>{clock(p.ts)}</td>
                  <td>{p.protocol}</td>
                  <td title={endpoint(p.src, p.srcPort)}>{endpoint(p.src, p.srcPort)}</td>
                  <td title={endpoint(p.dst, p.dstPort)}>{endpoint(p.dst, p.dstPort)}</td>
                  <td>{p.bytes !== undefined ? `${p.bytes} B` : '—'}</td>
                  <td title={p.info}>{p.info || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="lm-detail__actions">
        <button type="button" className="lm-btn" onClick={onInvestigate}>
          <Search size={14} /> Open in Attack Prediction
        </button>
      </div>
    </>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
