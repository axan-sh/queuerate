import { useState, useEffect, useRef } from 'react'
import { ChevronDown } from 'lucide-react'

/**
 * Dropdown with checkboxes.
 *
 * @param {{value: any, label: string, dotClass: string}[]} options
 */
export default function MultiSelectDropdown({ label, allLabel, countLabel, options, selected, onChange }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    if (!open) return
    const handleClickOutside = (e) => {
      if (!ref.current?.contains(e.target)) setOpen(false)
    }
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const toggle = (value) => {
    onChange(selected.includes(value) ? selected.filter(v => v !== value) : [...selected, value])
  }

  let summary = `${countLabel} (${selected.length})`
  if (selected.length === 0) summary = allLabel
  if (selected.length === 1) summary = options.find(o => o.value === selected[0])?.label || summary

  return (
    <div className="relative" ref={ref}>
      <span className="block text-sm font-medium text-gray-700 mb-2">{label}:</span>
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={`${label}: ${summary}`}
        className="flex items-center justify-between w-full md:w-56 px-4 py-2 border border-gray-300 rounded-lg bg-white text-gray-700 hover:border-gray-400 transition-colors"
      >
        <span className="truncate">{summary}</span>
        <ChevronDown className={`w-4 h-4 ml-2 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute z-40 mt-1 w-64 bg-white border border-gray-200 rounded-lg shadow-lg max-h-72 overflow-y-auto">
          <div className="sticky top-0 bg-white border-b border-gray-100 px-3 py-2 flex justify-between">
            <button onClick={() => onChange(options.map(o => o.value))} className="text-xs font-medium text-blue-600 hover:text-blue-800">Select All</button>
            <button onClick={() => onChange([])} className="text-xs font-medium text-primary-600 hover:text-primary-800">Clear</button>
          </div>
          {options.map(option => (
            <label key={option.value} className="flex items-center px-3 py-2 hover:bg-gray-50 cursor-pointer">
              <input
                type="checkbox"
                checked={selected.includes(option.value)}
                onChange={() => toggle(option.value)}
                className="rounded border-gray-300 text-primary-600 focus:ring-primary-500 mr-2.5"
              />
              <span className={`w-3 h-3 rounded-full ${option.dotClass} mr-2 flex-shrink-0`}></span>
              <span className="text-sm text-gray-700">{option.label}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  )
}
