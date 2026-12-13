// NEXTRACE AI — One page of a long list, with its footer pager. The height follows page changes.

import { useEffect, useState } from 'react';
import { AutoHeight } from '@animate-ui/react/primitives/effects/auto-height';
import { Pager } from '@/components/ui/motion/Pager';

export function PagedList({ page, pageCount, setPage, total, first, last, label, children }: {
  page: number;
  pageCount: number;
  setPage: (page: number) => void;
  total: number;
  first: number;
  last: number;
  /** Names the pager for assistive technology. */
  label: string;
  children: React.ReactNode;
}) {
  // While the surrounding disclosure is still opening it needs the natural height to measure against.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), 400);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div>
      <AutoHeight animate={settled ? undefined : { height: 'auto' }}>
        <div className="hpa-flow">{children}</div>
      </AutoHeight>
      {pageCount > 1 && (
        <div className="nx-pager-row">
          <span className="nx-pager-row__count">{first}–{last} of {total.toLocaleString()}</span>
          <Pager page={page} pageCount={pageCount} onChange={setPage} label={label} />
        </div>
      )}
    </div>
  );
}
