import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export type PageSizeOption = 25 | 50 | 100 | 250 | 1000 | 'all';

export const PAGE_SIZE_OPTIONS: PageSizeOption[] = [25, 50, 100, 250, 1000, 'all'];

interface PaginationBarProps {
  totalItems: number;
  currentPage: number;
  pageSize: PageSizeOption;
  isSharedShelf?: boolean;
  onPageChange: (page: number) => void;
  onViewAll: () => void;
}

function getVisiblePages(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) pages.push('ellipsis');
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < total - 1) pages.push('ellipsis');
  pages.push(total);
  return pages;
}

export const PaginationBar: React.FC<PaginationBarProps> = ({
  totalItems,
  currentPage,
  pageSize,
  isSharedShelf = false,
  onPageChange,
  onViewAll,
}) => {
  if (totalItems === 0) return null;

  const isAll = pageSize === 'all';
  const totalPages = isAll ? 1 : Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = isAll ? 1 : (safePage - 1) * pageSize + 1;
  const endIdx = isAll ? totalItems : Math.min(totalItems, safePage * pageSize);

  // Only show pagination controls when there is more than one page (or user wants context on large lists)
  if (isAll || totalPages <= 1) {
    return null;
  }

  const visiblePages = getVisiblePages(safePage, totalPages);
  const activeClass = isSharedShelf
    ? 'bg-[#203636] border-[#5ea3a3]/70 text-[#d8f4f4]'
    : 'bg-[#2e241b] border-[#d4943a]/70 text-[#f0c078]';

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
      <div className="text-xs font-mono tabular-nums text-[#a59b8b]">
        Showing {startIdx}–{endIdx} of {totalItems}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          aria-label="Previous page"
          className="min-h-[36px] min-w-[36px] px-2 rounded-lg bg-[#1a1613] border border-[#f4efe6]/12 text-[#d8cfc0] hover:bg-[#2a221c] hover:text-[#f4efe6] disabled:opacity-40 disabled:pointer-events-none inline-flex items-center justify-center transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        {visiblePages.map((item, idx) =>
          item === 'ellipsis' ? (
            <span
              key={`ellipsis-${idx}`}
              className="px-1.5 text-xs text-[#8f8576] select-none"
              aria-hidden="true"
            >
              …
            </span>
          ) : (
            <button
              key={item}
              type="button"
              aria-current={item === safePage ? 'page' : undefined}
              onClick={() => onPageChange(item)}
              className={`min-h-[36px] min-w-[36px] px-2.5 rounded-lg border text-xs font-mono tabular-nums transition-colors ${
                item === safePage
                  ? activeClass
                  : 'bg-[#1a1613] border-[#f4efe6]/10 text-[#b8ae9e] hover:bg-[#2a221c] hover:text-[#f4efe6]'
              }`}
            >
              {item}
            </button>
          )
        )}

        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          aria-label="Next page"
          className="min-h-[36px] min-w-[36px] px-2 rounded-lg bg-[#1a1613] border border-[#f4efe6]/12 text-[#d8cfc0] hover:bg-[#2a221c] hover:text-[#f4efe6] disabled:opacity-40 disabled:pointer-events-none inline-flex items-center justify-center transition-colors"
        >
          <ChevronRight className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onViewAll}
          className="ml-1 min-h-[36px] px-3 rounded-lg bg-[#1f1a16] border border-[#f4efe6]/14 text-xs font-medium text-[#f4efe6] hover:bg-[#2b231c] transition-colors whitespace-nowrap"
        >
          View All
        </button>
      </div>
    </div>
  );
};
