import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Root as Collapsible, CollapsibleContent, CollapsibleTrigger,
} from '@animate-ui/react/primitives/radix-ui/collapsible';
import { AnimateIcon } from '@animate-ui/react/icons';
import { ArrowRight01 } from '@/components/animate-ui/icons/hugeicons/arrow-right-01';
import { Pager } from '@/components/ui/motion/Pager';
import { usePaged } from '@/components/ui/motion/usePaged';
import { useFindingsStore } from '@/store/findingsStore';
import type { ReportListItem } from '@/types/report';

function tsShort(ts: number): string {
  return new Date(ts * 1000).toLocaleString('en-US', {
    month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

/** Secondary information: collapsed until asked for. */
export function LatestReports() {
  const navigate = useNavigate();
  const { reportList, fetchReportList } = useFindingsStore();
  const [open, setOpen] = useState(false);

  // Load reports on mount — non-blocking, silently ignores errors
  useEffect(() => {
    fetchReportList();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const newest = [...reportList].sort((a, b) => b.generated_at - a.generated_at);
  const paged = usePaged(newest, 5);

  return (
    <section className="sd-card" aria-label="Latest reports">
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="sd-card-head">
          <AnimateIcon animateOnHover asChild>
            <CollapsibleTrigger type="button" className="sd-disclosure">
              <span className="sd-chevron"><ArrowRight01 size={15} aria-hidden="true" /></span>
              <span className="sd-section-title">Latest reports</span>
              <span className="sd-meta sd-num">
                {reportList.length === 0 ? 'None generated yet' : `${reportList.length} generated`}
              </span>
            </CollapsibleTrigger>
          </AnimateIcon>
          <AnimateIcon animateOnHover asChild>
            <button type="button" className="sd-link" onClick={() => navigate('/reports')}>
              View all <ArrowRight01 size={13} aria-hidden="true" />
            </button>
          </AnimateIcon>
        </div>

        <CollapsibleContent>
          <div className="sd-collapse-inner">
            <div className="sd-table-wrap">
              <table className="sd-table">
                <thead>
                  <tr>
                    {['Report name', 'Type', 'Generated at', 'Status'].map(col => <th key={col}>{col}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {paged.pageItems.length > 0 ? (
                    paged.pageItems.map(r => <ReportRow key={r.report_id} report={r} onClick={() => navigate(`/reports/${r.report_id}`)} />)
                  ) : (
                    <tr>
                      <td colSpan={4} className="sd-meta" style={{ textAlign: 'center', padding: '20px 10px' }}>No reports generated yet.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {paged.pageCount > 1 && (
              <div className="nx-pager-row">
                <span className="nx-pager-row__count">{paged.first}–{paged.last} of {paged.total}</span>
                <Pager page={paged.page} pageCount={paged.pageCount} onChange={paged.setPage} label="Latest reports pages" />
              </div>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}

function ReportRow({ report, onClick }: { report: ReportListItem; onClick: () => void }) {
  return (
    <tr
      tabIndex={0}
      onClick={onClick}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}
    >
      <td className="sd-strong" title={report.title}>
        {report.title.slice(0, 44)}{report.title.length > 44 ? '…' : ''}
      </td>
      <td>
        <span className="sd-badge">
          {report.report_type === 'live' ? 'Live session' : report.report_type === 'simulation' ? 'Simulation' : 'Historical'}
        </span>
      </td>
      <td className="sd-meta sd-num sd-nowrap">{tsShort(report.generated_at)}</td>
      <td>
        <span className="sd-cell-inline">
          <span className="sd-dot" style={{ '--dot': report.status === 'GENERATED' ? 'var(--sd-ok)' : 'var(--sd-medium)' } as React.CSSProperties} />
          {report.status === 'GENERATED' ? 'Generated' : 'Failed'}
        </span>
      </td>
    </tr>
  );
}
