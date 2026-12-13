// NEXTRACE AI — Live Monitoring activity table
// One row per grouped activity. A row leads with severity and confidence; ports, counts, bytes and a
// short packet sample appear only when the analyst expands it. The table body is the page's only scroll
// region, and the reader's position is held when rows arrive above it.

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Root as Collapsible, CollapsibleContent } from '@animate-ui/react/primitives/radix-ui/collapsible';
import { AnimateIcon } from '@animate-ui/react/icons';
import { Refresh } from '@/components/animate-ui/icons/hugeicons/refresh';
import { Search01 } from '@/components/animate-ui/icons/hugeicons/search-01';
import { HoverInfo, HoverFacts } from '@/components/ui/motion/HoverInfo';
import { Pager } from '@/components/ui/motion/Pager';
import type { AlertSeverity } from '@/types/alert';
import {
  type ActivitySample, type GroupedActivity, isActivityActive,
  formatActivityBytes, formatActivityDuration,
} from '@/lib/activityGrouping';

const SAMPLE_SIZE = 8;
const FLASH_MS = 2400;
const PAGE_SIZE = 10;
/** How long a clicked row is held in place while details open or close (covers the height animation). */
const SETTLE_MS = 700;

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

const settleDeadline = () => Date.now() + SETTLE_MS;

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

/** The first few addresses of a long list; the expanded row shows all of them. */
const listed = (ips: string[]) => `${ips.slice(0, 6).join(', ')}${ips.length > 6 ? ` +${ips.length - 6} more` : ''}`;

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
  const [openId, setOpenId] = useState<string | null>(null);
  /** Packet samples by row. Kept after a row closes, so its details can animate shut. */
  const [samples, setSamples] = useState<Record<string, OpenRow>>({});
  /** Row whose page is shown: the open row, or the first row of a later page. Null follows the newest. */
  const [heldId, setHeldId] = useState<string | null>(null);
  const [seenHighlight, setSeenHighlight] = useState<string | number | null>(null);
  // A deep-linked row may be on another page: switch to it before the effect below scrolls to it.
  if (highlight && highlight.key !== seenHighlight) {
    const at = rows.findIndex(a => a.id === highlight.id);
    if (at >= 0) {
      setSeenHighlight(highlight.key);
      setHeldId(at >= PAGE_SIZE ? highlight.id : null);
      if (openId && Math.floor(rows.findIndex(a => a.id === openId) / PAGE_SIZE) !== Math.floor(at / PAGE_SIZE)) setOpenId(null);
    }
  }
  // Newer rows push older ones down, so the page follows the held row instead of swapping it out.
  const heldAt = heldId ? rows.findIndex(a => a.id === heldId) : -1;
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = heldAt < 0 ? 1 : Math.floor(heldAt / PAGE_SIZE) + 1;
  const first = (page - 1) * PAGE_SIZE;
  const pageRows = rows.slice(first, first + PAGE_SIZE);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** First row the reader can see and where it sat, so rows arriving above do not move it. */
  const anchor = useRef<{ key: string; top: number } | null>(null);
  /** Clicked row and where it should sit in the viewport while details are still animating. */
  const pin = useRef<{ key: string; view: number; reveal: boolean; until: number } | null>(null);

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
    rememberPosition();
  });

  // Details change the table's height frame by frame: hold the clicked row (or the reader's position)
  // still, and after an expand bring the row up under the header if the details would end below the fold.
  const hasRows = rows.length > 0;
  useEffect(() => {
    const box = scrollRef.current;
    const table = box?.querySelector('table');
    if (!box || !table) return;
    const observer = new ResizeObserver(() => {
      const held = pin.current;
      if (!held || Date.now() > held.until) return;
      const row = box.querySelector<HTMLElement>(`tr[data-row-key="${CSS.escape(held.key)}"]`);
      if (!row) return;
      if (held.reveal) {
        const body = box.querySelector<HTMLElement>(`[data-detail-body="${CSS.escape(held.key)}"]`);
        if (!body) return;
        if (held.view + row.offsetHeight + body.offsetHeight > box.clientHeight) {
          held.view = box.querySelector('thead')?.offsetHeight ?? 0;
          held.reveal = false;
        }
      }
      box.scrollTop = row.offsetTop - held.view;
    });
    observer.observe(table);
    return () => observer.disconnect();
  }, [hasRows]);

  // The one scroll the app performs: the analyst followed a link to a particular activity.
  useEffect(() => {
    if (!highlight) return;
    const box = scrollRef.current;
    const row = box?.querySelector<HTMLElement>(`tr[data-activity-id="${CSS.escape(highlight.id)}"]`);
    if (!box || !row) return;
    pin.current = null;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollTo({
      top: Math.max(0, row.offsetTop - (box.clientHeight - row.offsetHeight) / 2),
      behavior: reduced ? 'auto' : 'smooth',
    });
    row.setAttribute('data-flash', '');
    const timer = setTimeout(() => row.removeAttribute('data-flash'), FLASH_MS);
    return () => { clearTimeout(timer); row.removeAttribute('data-flash'); };
  }, [highlight]);

  const takeSample = (a: GroupedActivity) => setSamples(s => ({ ...s, [a.id]: snapshot(a) }));

  const toggle = (a: GroupedActivity, row: HTMLTableRowElement | null) => {
    const expanding = openId !== a.id;
    // Hold this row still while another row's details open or close above it.
    const box = scrollRef.current;
    if (row && box) {
      anchor.current = { key: a.id, top: row.offsetTop };
      pin.current = { key: a.id, view: row.offsetTop - box.scrollTop, reveal: expanding, until: settleDeadline() };
    }
    if (expanding) takeSample(a);
    setOpenId(expanding ? a.id : null);
    setHeldId(expanding ? a.id : page > 1 ? pageRows[0].id : null);
  };

  const goToPage = (next: number) => {
    pin.current = null;
    anchor.current = null;
    setOpenId(null);
    setHeldId(next > 1 ? rows[(next - 1) * PAGE_SIZE]?.id ?? null : null);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  };

  const releasePin = () => { pin.current = null; };

  if (rows.length === 0) {
    return (
      <div className="lm-empty">
        <div className="lm-empty__title">{emptyTitle}</div>
        <p className="lm-empty__body">{emptyBody}</p>
      </div>
    );
  }

  return (
    <>
    <div ref={scrollRef} className="lm-scroll" onScroll={rememberPosition} onWheel={releasePin} onTouchStart={releasePin}>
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
          {pageRows.map(a => {
            const expanded = openId === a.id;
            const sample = samples[a.id];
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
                      <ChevronRight size={14} className="lm-toggle__chevron" aria-hidden="true" />
                    </button>
                  </td>
                  <td><span className={`lm-badge lm-badge--${a.severity.toLowerCase()}`}>{SEVERITY_LABEL[a.severity]}</span></td>
                  <td><span className={`lm-confidence lm-confidence--${a.severity.toLowerCase()}`}>{a.confidence}%</span></td>
                  <HoverInfo
                    align="start"
                    content={
                      <HoverFacts
                        title={a.label}
                        rows={[
                          [a.sources.length > 1 ? 'Sources' : 'Source', listed(a.sources)],
                          [a.targets.length > 1 ? 'Targets' : 'Target', listed(a.targets)],
                          ['Protocol', a.protocols.join(', ')],
                          ['Stage', a.stage],
                          ['Events', a.eventCount.toLocaleString()],
                          ['Duration', formatActivityDuration(a.lastSeen - a.firstSeen)],
                        ]}
                        hint="Select the row to open it in Attack Prediction."
                      />
                    }
                  >
                    <td>
                      {/* The click bubbles to the row, which opens the activity. */}
                      <button type="button" className="lm-name lm-ellipsis" aria-label={`Open ${a.label} in Attack Prediction`}>{a.label}</button>
                      <span className="lm-sub lm-ellipsis">{sourceToTarget(a)}</span>
                    </td>
                  </HoverInfo>
                  <td>
                    <span className="lm-sub lm-ellipsis">{clock(a.firstSeen)}</span>
                    <span className="lm-sub lm-ellipsis">{running && isActivityActive(a) ? 'Ongoing' : paused && isActivityActive(a, pausedAt) ? 'Paused' : 'Ended'}</span>
                  </td>
                </tr>
                {sample && (
                  <tr className="lm-detail" id={detailId} data-row-key={`${a.id}:detail`}>
                    <td colSpan={5}>
                      <Collapsible open={expanded}>
                        <CollapsibleContent>
                          <div className="lm-detail__body" data-detail-body={a.id}>
                            <Details activity={a} open={sample} onRefresh={() => takeSample(a)} onInvestigate={() => onSelect(a)} />
                          </div>
                        </CollapsibleContent>
                      </Collapsible>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
    {pageCount > 1 && (
      <div className="nx-pager-row lm-pager">
        <Pager page={page} pageCount={pageCount} onChange={goToPage} label="Detected activity pages" />
        <span className="nx-pager-row__count">
          {first + 1}–{first + pageRows.length} of {rows.length} activities
        </span>
      </div>
    )}
    </>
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
          <AnimateIcon animateOnHover asChild>
            <button type="button" className="lm-btn lm-btn--small" onClick={onRefresh}>
              <Refresh size={13} aria-hidden="true" /> Refresh sample
            </button>
          </AnimateIcon>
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
                <HoverInfo
                  key={`${p.ts}-${i}`}
                  content={
                    <HoverFacts
                      title={`${p.protocol} packet at ${clock(p.ts)}`}
                      rows={[
                        ['Source', endpoint(p.src, p.srcPort)],
                        ['Destination', endpoint(p.dst, p.dstPort)],
                        ['Size', p.bytes !== undefined ? `${p.bytes} B` : 'Not available'],
                      ]}
                      hint={p.info || undefined}
                    />
                  }
                >
                  <tr>
                    <td>{clock(p.ts)}</td>
                    <td>{p.protocol}</td>
                    <td>{endpoint(p.src, p.srcPort)}</td>
                    <td>{endpoint(p.dst, p.dstPort)}</td>
                    <td>{p.bytes !== undefined ? `${p.bytes} B` : '—'}</td>
                    <td>{p.info || '—'}</td>
                  </tr>
                </HoverInfo>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="lm-detail__actions">
        <AnimateIcon animateOnHover asChild>
          <button type="button" className="lm-btn" onClick={onInvestigate}>
            <Search01 size={14} aria-hidden="true" /> Open in Attack Prediction
          </button>
        </AnimateIcon>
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
