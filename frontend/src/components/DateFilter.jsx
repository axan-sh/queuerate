import { useState } from 'react'
import { Calendar } from 'lucide-react'

export default function DateFilter({ selectedDate, onDateChange }) {
  const [customDate, setCustomDate] = useState('')

  const formatDate = (date) => {
    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, '0')
    const day = String(date.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
  }

  const handleCustomDateChange = (e) => {
    const dateValue = e.target.value
    setCustomDate(dateValue)
    
    if (dateValue) {
      // Validate that the date is not in the future
      const selected = new Date(dateValue)
      const today = new Date()
      today.setHours(23, 59, 59, 999)
      
      if (selected <= today) {
        onDateChange(dateValue)
      } else {
        alert('Please select a date that is today or in the past')
        setCustomDate('')
      }
    }
  }

  const getMaxDate = () => {
    const today = new Date()
    return formatDate(today)
  }

  const isQuickFilterSelected = (filter) => {
    return selectedDate === filter
  }

  const isCustomDateSelected = () => {
    if (!selectedDate) return false
    const quickFilters = ['today', 'yesterday', 'last_7_days']
    return !quickFilters.includes(selectedDate)
  }

      return (
        <div>
          {/* Quick Filters and Custom Date Picker */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => onDateChange('today')}
              className={`px-4 py-2 rounded-lg font-medium transition-colors ${
                isQuickFilterSelected('today')
                  ? 'bg-primary-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              Today
            </button>
            <button
              onClick={() => onDateChange('yesterday')}
              className={`px-4 py-2 rounded-lg font-medium transition-colors ${
                isQuickFilterSelected('yesterday')
                  ? 'bg-primary-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              Yesterday
            </button>
            <button
              onClick={() => onDateChange('last_7_days')}
              className={`px-4 py-2 rounded-lg font-medium transition-colors ${
                isQuickFilterSelected('last_7_days')
                  ? 'bg-primary-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              Last 7 Days
            </button>
            
            {/* Custom Date Picker - Inline */}
            <div className="flex items-center space-x-2 sm:ml-2">
              <input
                type="date"
                value={isCustomDateSelected() ? selectedDate : customDate}
                max={getMaxDate()}
                onChange={handleCustomDateChange}
                className="px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm"
                placeholder="Custom date"
                title="Select a custom date"
              />
              {isCustomDateSelected() && (
                <button
                  onClick={() => {
                    setCustomDate('')
                    onDateChange('today')
                  }}
                  className="px-2 py-2 text-sm text-gray-600 hover:text-gray-900 transition-colors"
                  title="Clear custom date"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        </div>
      )
}
