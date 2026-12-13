import { useState } from 'react';
import type { Alert } from '@/types/alert';
import { useNavigate } from 'react-router-dom';
import { HoverFacts, HoverInfo } from '@/components/ui/motion/HoverInfo';
import { Pager } from '@/components/ui/motion/Pager';
import { usePaged } from '@/components/ui/motion/usePaged';
import { SeverityPill, StatusPill } from './AlertPills';
import { severityTone, toneColor } from '@/lib/riskTone';

interface AlertTableProps {
  alerts: Alert[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Changes when the filters / search change, which returns the table to page 1. */
  resetKey: string;
}

const COLUMNS: { label: string; numeric?: boolean }[] = [
  { label: 'Severity' },
  { label: 'Alert' },
  { label: 'Category' },
  { label: 'Source → Dest' },
  { label: 'Affected' },
  { label: 'Conf.', numeric: true },
  { label: 'Events', numeric: true },
  { label: 'Status' },
  { label: 'Last Seen' },
  { label: '' },
];

export function AlertTable({ alerts, selectedId, onSelect, resetKey }: AlertTableProps) {
  const navigate = useNavigate();
  const [pageSize, setPageSize] = useState(10);
  const { pageItems, page, pageCount, setPage, total, first, last } = usePaged(alerts, pageSize);
  // The selection whose page has already been brought into view.
  const [revealedId, setRevealedId] = useState<string | null>(null);

  // Back to page 1 when the filters or the list length change (page-size changes reset in their handler).
  // Adjusting state during render avoids the extra effect pass.
  const listKey = `${resetKey}|${alerts.length}`;
  const [seenKey, setSeenKey] = useState(listKey);
  if (seenKey !== listKey) {
    setSeenKey(listKey);
    setPage(1);
    setRevealedId(null);
  }

  // A selection made elsewhere (top-bar search / notification) switches to the page holding that row.
  const selectedIndex = selectedId ? alerts.findIndex(a => a.id === selectedId) : -1;
  if (revealedId !== selectedId && (selectedId === null || selectedIndex >= 0)) {
    setRevealedId(selectedId);
    if (selectedIndex >= 0) setPage(Math.floor(selectedIndex / pageSize) + 1);
  }

  function handleInvestigate(alert: Alert, e: React.MouseEvent) {
    e.stopPropagation();
    if (!alert.source_ip) return;
    const params = new URLSearchParams({
      ip: alert.source_ip,
      source: 'alert',
      alertId: alert.id,
    });
    navigate(`/attack-prediction?${params.toString()}`);
  }

  function formatTime(ts: string) {
    const d = new Date(ts);
    return isNaN(d.getTime()) ? ts : d.toLocaleString('en-US', {
      month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
    });
  }

  if (alerts.length === 0) {
    return <div className="at-state">No alerts match the current filters.</div>;
  }

  return (
    <div className="at-table-wrap">
      <div className="at-table-scroll">
        <table className="at-table">
          <thead>
            <tr>
              {COLUMNS.map((col) => (
                <th key={col.label || 'actions'} className={col.numeric ? 'at-num' : undefined} aria-label={col.label ? undefined : 'Actions'}>
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pageItems.map((alert) => {
              const isSelected = selectedId === alert.id;
              const firstAsset = alert.affected_assets?.[0];
              return (
                <tr
                  key={alert.id}
                  onClick={() => onSelect(alert.id)}
                  onKeyDown={(e) => {
                    // Only when the row itself has focus: Enter on the nested Investigate button must not
                    // also select the alert (the selection persists in the store and would reopen the drawer later).
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(alert.id); }
                  }}
                  tabIndex={0}
                  aria-selected={isSelected}
                  className={[
                    'at-row',
                    isSelected ? 'at-row--selected' : '',
                    alert.severity === 'CRITICAL' ? 'at-row--critical' : '',
                  ].filter(Boolean).join(' ')}
                >
                  <td>
                    <SeverityPill severity={alert.severity} />
                  </td>
                  <td>
                    <HoverInfo align="start" content={<AlertSummary alert={alert} formatTime={formatTime} />}>
                      <div className="at-row__summary">
                        <div className="at-row__title">{alert.title}</div>
                        <div className="at-row__id">{alert.id}</div>
                      </div>
                    </HoverInfo>
                  </td>
                  <td className="at-nowrap">
                    {alert.category.replace(/_/g, ' ')}
                  </td>
                  <td>
                    <div className="at-mono">{alert.source_ip || '-'}</div>
                    <div className="at-mono at-muted">→ {alert.destination_ip || '-'}</div>
                  </td>
                  <td title={firstAsset ? undefined : 'No internal asset identified'}>
                    {firstAsset
                      ? <HoverInfo content={<AssetList assets={alert.affected_assets!} />}>
                          <span className="at-mono">
                            {firstAsset.split(' — ')[0].replace(/ \(.*\)$/, '')}
                            {alert.affected_assets!.length > 1 && <span className="at-muted"> +{alert.affected_assets!.length - 1}</span>}
                          </span>
                        </HoverInfo>
                      : <span className="at-muted">—</span>}
                  </td>
                  <td className="at-num">
                    <span className="at-strong" style={{ color: toneColor(severityTone(alert.severity)) }}>{alert.confidence}%</span>
                  </td>
                  <td className="at-num" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {alert.event_count.toLocaleString()}
                  </td>
                  <td>
                    <StatusPill status={alert.status} />
                  </td>
                  <td className="at-nowrap">
                    {formatTime(alert.last_seen)}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="at-btn at-btn--sm"
                      onClick={(e) => handleInvestigate(alert, e)}
                      disabled={!alert.source_ip}
                      title={alert.source_ip ? `Investigate ${alert.source_ip}` : 'No source IP recorded'}
                    >
                      Investigate
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      <div className="at-pager">
        <div className="at-pager__group" style={{ gap: 16 }}>
          <span>
            Showing <strong>{first}</strong>–<strong>{last}</strong> of <strong>{total}</strong> alerts
          </span>

          <label className="at-pager__group">
            <span className="at-muted">Rows per page</span>
            <select
              className="at-select"
              style={{ padding: '3px 8px' }}
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
            >
              {[5, 10, 20, 50].map((sz) => (
                <option key={sz} value={sz}>
                  {sz}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* The first and last page are always numbered buttons, so no separate First / Last controls. */}
        <Pager page={page} pageCount={pageCount} onChange={setPage} label="Alert table pages" />
      </div>
    </div>
  );
}

/** Row hover card: the fields of the stored alert that the table has no column for. */
function AlertSummary({ alert, formatTime }: { alert: Alert; formatTime: (ts: string) => string }) {
  const rows: [string, React.ReactNode][] = [['First seen', formatTime(alert.first_seen)]];
  if (alert.protocol) rows.push(['Protocol', alert.protocol]);
  if (alert.acknowledged_at) rows.push(['Acknowledged', formatTime(alert.acknowledged_at)]);
  if (alert.assigned_to) rows.push(['Assigned to', alert.assigned_to]);
  if (alert.activity_id) rows.push(['Grouped activity', alert.activity_id]);
  if (alert.tags?.length) rows.push(['Tags', alert.tags.join(', ')]);
  return <HoverFacts title={alert.title} rows={rows} hint={alert.description || undefined} />;
}

/** Affected-asset hover card: every recorded asset line (the cell only shows the first host). */
function AssetList({ assets }: { assets: string[] }) {
  return (
    <>
      <div className="nx-hovercard__title">Affected assets ({assets.length})</div>
      <ul className="at-hover-list">
        {assets.slice(0, 6).map((line, i) => <li key={`${i}-${line}`}>{line}</li>)}
      </ul>
      {assets.length > 6 && <div className="nx-hovercard__hint">{assets.length - 6} more — open the alert to see all.</div>}
    </>
  );
}
