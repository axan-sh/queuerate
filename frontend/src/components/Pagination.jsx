import { ChevronLeft, ChevronRight } from 'lucide-react'

const arrowClasses = 'px-4 py-2 rounded-lg border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed flex items-center space-x-2'

export default function Pagination({ page, pageSize, totalItems, onPageChange }) {
  const totalPages = Math.ceil(totalItems / pageSize)
  if (totalPages <= 1) return null

  // First page, last page and the pages around the current one
  const pages = Array.from({ length: totalPages }, (_, i) => i + 1)
    .filter(p => p === 1 || p === totalPages || Math.abs(p - page) <= 2)

  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-center gap-2 mt-6">
      <button onClick={() => onPageChange(page - 1)} disabled={page === 1} className={arrowClasses}>
        <ChevronLeft className="w-5 h-5" />
        <span>Previous</span>
      </button>

      {pages.map((p, i) => (
        <span key={p} className="flex items-center gap-2">
          {i > 0 && p - pages[i - 1] > 1 && <span className="px-1 text-gray-500">...</span>}
          <button
            onClick={() => onPageChange(p)}
            aria-current={p === page ? 'page' : undefined}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              p === page ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            {p}
          </button>
        </span>
      ))}

      <button onClick={() => onPageChange(page + 1)} disabled={page === totalPages} className={arrowClasses}>
        <span>Next</span>
        <ChevronRight className="w-5 h-5" />
      </button>

      <span className="text-sm text-gray-600 ml-2">
        Page {page} of {totalPages} ({(page - 1) * pageSize + 1}-{Math.min(page * pageSize, totalItems)} of {totalItems})
      </span>
    </nav>
  )
}
