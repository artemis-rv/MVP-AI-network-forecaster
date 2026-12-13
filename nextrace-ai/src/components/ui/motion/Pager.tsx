// NEXTRACE AI — Numbered pagination on the Animate UI pagination primitive.

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Root as Pagination } from '@animate-ui/react/primitives/pagination';
import './motion.css';

export function Pager({ page, pageCount, onChange, label = 'Pagination' }: {
  page: number;
  pageCount: number;
  onChange: (page: number) => void;
  label?: string;
}) {
  if (pageCount <= 1) return null;
  const pages = Array.from({ length: pageCount }, (_, i) => i + 1)
    .filter(p => p === 1 || p === pageCount || Math.abs(p - page) <= 1);

  return (
    <Pagination aria-label={label} className="nx-pager">
      <button type="button" className="nx-pager__btn" aria-label="Previous page" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <ChevronLeft size={14} aria-hidden="true" />
      </button>
      {pages.map((p, i) => (
        <span key={p} style={{ display: 'contents' }}>
          {i > 0 && p - pages[i - 1] > 1 && <span className="nx-pager__gap" data-slot="pagination-ellipsis" aria-hidden="true">…</span>}
          <button
            type="button"
            className="nx-pager__btn"
            data-slot="pagination-link"
            aria-label={`Page ${p}`}
            aria-current={p === page ? 'page' : undefined}
            onClick={() => onChange(p)}
          >
            {p}
          </button>
        </span>
      ))}
      <button type="button" className="nx-pager__btn" aria-label="Next page" disabled={page >= pageCount} onClick={() => onChange(page + 1)}>
        <ChevronRight size={14} aria-hidden="true" />
      </button>
    </Pagination>
  );
}
