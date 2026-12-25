import { useCallback } from 'react'
import { api } from '../api'

/**
 * Change the status of videos in a list.
 *
 * @param {Function} setItems State setter of the list
 * @param {Function} showToast
 */
export function useVideoStatus(setItems, showToast) {
  const changeStatus = useCallback(async (itemId, newStatus) => {
    try {
      await api.post(`/api/videos/${itemId}/status`, null, { params: { status: newStatus } })
      setItems(prev => prev.map(item => item.id === itemId ? { ...item, status: newStatus } : item))
      return true
    } catch (error) {
      console.error('Failed to update video status:', error)
      showToast('Failed to update video status', 'error')
      return false
    }
  }, [setItems, showToast])

  // Opening a video marks it as watched
  const handleWatch = useCallback(async (item) => {
    const previousStatus = item.status || 0
    if (previousStatus === 1) return
    if (await changeStatus(item.id, 1)) {
      showToast('Marked as watched', 'success', 8000, {
        label: 'Undo',
        onClick: () => changeStatus(item.id, previousStatus),
      })
    }
  }, [changeStatus, showToast])

  return { changeStatus, handleWatch }
}
