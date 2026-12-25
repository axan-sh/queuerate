import { useState, useCallback } from 'react'
import Toast from '../components/Toast'

export function useToast() {
  const [toast, setToast] = useState(null)

  const showToast = useCallback((message, type = 'success', duration = 3000, action = null) => {
    // The id restarts the timer when a new message replaces the current one
    setToast({ id: Symbol(), message, type, duration, action })
  }, [])

  const hideToast = useCallback(() => {
    setToast(null)
  }, [])

  return { 
    showToast, 
    hideToast, 
    toast // Return toast state directly instead of component
  }
}

// Separate component to render toast
export function ToastContainer({ toast, onClose }) {
  if (!toast) return null
  
  return (
    <Toast
      message={toast.message}
      type={toast.type}
      duration={toast.duration}
      action={toast.action}
      id={toast.id}
      onClose={onClose}
    />
  )
}

