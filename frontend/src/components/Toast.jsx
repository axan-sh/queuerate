import { useEffect } from 'react'
import { CheckCircle, XCircle, X } from 'lucide-react'

export default function Toast({ message, type = 'success', onClose, duration = 3000, action, id }) {
  useEffect(() => {
    if (duration > 0) {
      const timer = setTimeout(() => {
        onClose()
      }, duration)
      return () => clearTimeout(timer)
    }
  }, [id, duration, onClose])

  const bgColor = type === 'success' ? 'bg-green-300' : 'bg-red-500'
  const textColor = type === 'success' ? 'text-green-900' : 'text-white'
  const Icon = type === 'success' ? CheckCircle : XCircle

  return (
    <div className="fixed bottom-4 right-4 left-4 sm:left-auto z-50 animate-slide-in">
      <div role="status" className={`${bgColor} ${textColor} px-4 py-3 rounded-lg shadow-lg flex items-center space-x-3 sm:min-w-[300px] sm:max-w-md`}>
        <Icon className="w-5 h-5 flex-shrink-0" />
        <p className="flex-1 text-sm font-medium">{message}</p>
        {action && (
          <button
            onClick={() => { action.onClick(); onClose() }}
            className="flex-shrink-0 text-sm font-semibold underline"
          >
            {action.label}
          </button>
        )}
        <button
          onClick={onClose}
          aria-label="Close"
          className={`flex-shrink-0 rounded p-1 transition-colors ${
            type === 'success' 
              ? 'hover:bg-green-400/50' 
              : 'hover:bg-white/20'
          }`}
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  )
}

