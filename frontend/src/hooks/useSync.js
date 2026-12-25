import { useState, useEffect, useRef, useCallback } from 'react'
import { api } from '../api'

const POLL_INTERVAL = 2000
const IDLE_POLL_INTERVAL = 60000 // Notices automatic syncs

/**
 * Start a sync and follow it until it is done. Automatic syncs are followed as well.
 *
 * @param {(status: object) => void} onFinished Called with the final status
 */
export function useSync(onFinished) {
  const [syncing, setSyncing] = useState(false)
  const [progress, setProgress] = useState(0)
  const onFinishedRef = useRef(onFinished)
  const timerRef = useRef(null)
  const pollIdRef = useRef(0)
  const mountedRef = useRef(false)
  const followingRef = useRef(false) // A sync is running as far as we know
  const finishedAtRef = useRef(undefined) // End of the last sync we know of

  useEffect(() => {
    onFinishedRef.current = onFinished
  })

  const poll = useCallback(async () => {
    clearTimeout(timerRef.current)
    const pollId = ++pollIdRef.current
    let status = null
    try {
      status = (await api.get('/api/sync/status')).data
    } catch (error) {
      console.error('Failed to get sync status:', error)
    }
    if (!mountedRef.current || pollId !== pollIdRef.current) return // Outdated answer

    if (status?.status === 'running') {
      followingRef.current = true
      setSyncing(true)
      setProgress(status.progress)
    } else if (status) {
      const isNew = finishedAtRef.current !== undefined && status.finished_at !== finishedAtRef.current
      if (followingRef.current || (isNew && status.finished_at)) onFinishedRef.current(status)
      finishedAtRef.current = status.finished_at
      followingRef.current = false
      setSyncing(false)
    }
    timerRef.current = setTimeout(poll, followingRef.current ? POLL_INTERVAL : IDLE_POLL_INTERVAL)
  }, [])

  useEffect(() => {
    mountedRef.current = true
    poll()
    return () => {
      mountedRef.current = false
      clearTimeout(timerRef.current)
    }
  }, [poll])

  const startSync = useCallback(async () => {
    setSyncing(true)
    setProgress(0)
    try {
      await api.post('/api/sync/all')
      followingRef.current = true
      poll()
    } catch (error) {
      console.error('Sync failed:', error)
      setSyncing(false)
      onFinishedRef.current({ status: 'failed', error: 'Could not start the sync' })
    }
  }, [poll])

  return { syncing, progress, startSync }
}
