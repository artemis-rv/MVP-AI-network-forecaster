import { useState } from 'react';

/** Client-side paging over an already loaded list. The page is clamped when the list shrinks. */
export function usePaged<T>(items: readonly T[], pageSize: number, initialPage = 1) {
  // Infinity opens on the last page.
  const [requested, setPage] = useState(initialPage);
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.min(requested, pageCount);
  const offset = (page - 1) * pageSize;
  return {
    page,
    pageCount,
    setPage,
    pageItems: items.slice(offset, offset + pageSize),
    total: items.length,
    first: items.length === 0 ? 0 : offset + 1,
    last: Math.min(offset + pageSize, items.length),
  };
}
