import { useState } from 'react';
import type { Alert } from '@/types/alert';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { SeverityPill, StatusPill } from './AlertPills';
import { severityTone, toneColor } from '@/lib/riskTone';

interface AlertTableProps {
  alerts: Alert[];
  selectedId: string | null;
  onSelect: (id: string) => void;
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

export function AlertTable({ alerts, selectedId, onSelect }: AlertTableProps) {
  const navigate = useNavigate();
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Reset to first page whenever the alerts list length changes (page-size changes reset in their handler).
  // Adjusting state during render avoids the extra effect pass.
  const [seenLength, setSeenLength] = useState(alerts.length);
  if (seenLength !== alerts.length) {
    setSeenLength(alerts.length);
    setCurrentPage(1);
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

  // Calculate pagination bounds
  const totalPages = Math.max(1, Math.ceil(alerts.length / pageSize));
  const validPage = Math.min(currentPage, totalPages);
  const startIndex = (validPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, alerts.length);
  const currentAlerts = alerts.slice(startIndex, endIndex);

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
            {currentAlerts.map((alert) => {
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
                    <div className="at-row__title">{alert.title}</div>
                    <div className="at-row__id">{alert.id}</div>
                  </td>
                  <td className="at-nowrap">
                    {alert.category.replace(/_/g, ' ')}
                  </td>
                  <td>
                    <div className="at-mono">{alert.source_ip || '-'}</div>
                    <div className="at-mono at-muted">→ {alert.destination_ip || '-'}</div>
                  </td>
                  <td title={alert.affected_assets?.join('\n') || 'No internal asset identified'}>
                    {firstAsset
                      ? <span className="at-mono">
                          {firstAsset.split(' — ')[0].replace(/ \(.*\)$/, '')}
                          {alert.affected_assets!.length > 1 && <span className="at-muted"> +{alert.affected_assets!.length - 1}</span>}
                        </span>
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
            Showing <strong>{alerts.length > 0 ? startIndex + 1 : 0}</strong>–<strong>{endIndex}</strong> of{' '}
            <strong>{alerts.length}</strong> alerts
          </span>

          <label className="at-pager__group">
            <span className="at-muted">Rows per page</span>
            <select
              className="at-select"
              style={{ padding: '3px 8px' }}
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setCurrentPage(1);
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

        <div className="at-pager__group">
          <button type="button" className="at-pager__btn" onClick={() => setCurrentPage(1)} disabled={validPage === 1} title="First Page">
            <ChevronsLeft size={14} />
          </button>
          <button type="button" className="at-pager__btn" onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))} disabled={validPage === 1} title="Previous Page">
            <ChevronLeft size={14} />
          </button>

          {Array.from({ length: totalPages }, (_, i) => i + 1)
            .filter((p) => p === 1 || p === totalPages || Math.abs(p - validPage) <= 1)
            .map((p, idx, arr) => {
              const prevNum = arr[idx - 1];
              const showEllipsis = prevNum && p - prevNum > 1;
              return (
                <span key={p} className="at-pager__group" style={{ gap: 4 }}>
                  {showEllipsis && <span className="at-muted" style={{ padding: '0 2px' }}>…</span>}
                  <button
                    type="button"
                    className={`at-pager__btn${p === validPage ? ' at-pager__btn--current' : ''}`}
                    aria-current={p === validPage ? 'page' : undefined}
                    onClick={() => setCurrentPage(p)}
                  >
                    {p}
                  </button>
                </span>
              );
            })}

          <button type="button" className="at-pager__btn" onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))} disabled={validPage === totalPages} title="Next Page">
            <ChevronRight size={14} />
          </button>
          <button type="button" className="at-pager__btn" onClick={() => setCurrentPage(totalPages)} disabled={validPage === totalPages} title="Last Page">
            <ChevronsRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
