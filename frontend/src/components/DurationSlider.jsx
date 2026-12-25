import { useState } from 'react'

const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

/** Two-handle range slider, in minutes. Works with the mouse, touch and arrow keys. */
export default function DurationSlider({ min, max, value, onChange }) {
  const [dragging, setDragging] = useState(null) // 'min', 'max' or null
  const [low, high] = value

  const percent = (minutes) => `${((minutes - min) / (max - min)) * 100}%`

  const move = (handle, minutes) => {
    onChange(handle === 'min'
      ? [clamp(minutes, min, high - 1), high]
      : [low, clamp(minutes, low + 1, max)])
  }

  const minutesAt = (e) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return Math.round(min + clamp((e.clientX - rect.left) / rect.width, 0, 1) * (max - min))
  }

  const handlePointerDown = (e) => {
    const minutes = minutesAt(e)
    const handle = Math.abs(minutes - low) <= Math.abs(minutes - high) ? 'min' : 'max'
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragging(handle)
    move(handle, minutes)
  }

  const handleKeyDown = (handle, current) => (e) => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key]
    if (!step) return
    e.preventDefault()
    move(handle, current + step)
  }

  const renderHandle = (handle, current, label) => (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={current}
      onKeyDown={handleKeyDown(handle, current)}
      className={`absolute top-1/2 w-5 h-5 bg-primary-600 rounded-full border-2 border-white shadow-lg transform -translate-y-1/2 -translate-x-1/2 pointer-events-none focus:outline-none focus:ring-2 focus:ring-primary-500 ${
        dragging === handle ? 'scale-110' : 'scale-100'
      }`}
      style={{ left: percent(current) }}
    ></div>
  )

  return (
    <div className="flex items-center gap-3">
      <span className="text-sm text-gray-600 whitespace-nowrap min-w-[50px] text-right">{low} min</span>
      <div
        className="flex-1 relative h-6 cursor-pointer touch-none"
        onPointerDown={handlePointerDown}
        onPointerMove={(e) => dragging && move(dragging, minutesAt(e))}
        onPointerUp={() => setDragging(null)}
        onPointerCancel={() => setDragging(null)}
      >
        <div className="absolute top-1/2 left-0 right-0 h-1.5 bg-gray-200 rounded-lg transform -translate-y-1/2 pointer-events-none"></div>
        <div
          className="absolute top-1/2 h-1.5 bg-primary-600 rounded-lg transform -translate-y-1/2 pointer-events-none"
          style={{ left: percent(low), width: `${((high - low) / (max - min)) * 100}%` }}
        ></div>
        {renderHandle('min', low, 'Minimum duration')}
        {renderHandle('max', high, 'Maximum duration')}
      </div>
      <span className="text-sm text-gray-600 whitespace-nowrap min-w-[50px]">{high} min</span>
    </div>
  )
}
