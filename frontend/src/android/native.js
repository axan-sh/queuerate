/**
 * Connects the pages to the Android side (Bridge.java), which offers a database, requests to
 * Google and YouTube, the Google login and the status of the sync.
 */
const bridge = window.QueuerateNative
const pending = new Map()
let lastId = 0

// Called by the Android side when a slow request is done
window.__queuerateDone = (id, ok, value) => {
  const request = pending.get(id)
  pending.delete(id)
  if (!request) return
  if (ok) return request.resolve(value)
  const error = new Error(value.message)
  error.needsLogin = value.needsLogin
  request.reject(error)
}

const callAsync = (method, ...args) => new Promise((resolve, reject) => {
  const id = String(++lastId)
  pending.set(id, { resolve, reject })
  bridge[method](id, ...args)
})

const parse = (json) => {
  const result = JSON.parse(json)
  if (result.error) throw new Error(result.error)
  return result
}

export const db = {
  all(sql, args) {
    const { columns, rows } = parse(bridge.query(sql, JSON.stringify(args)))
    return rows.map(row => Object.fromEntries(columns.map((column, i) => [column, row[i]])))
  },
  batch: (statements) => parse(bridge.batch(JSON.stringify(statements))).changes,
}

export const http = ({ method, url, headers }) => callAsync('http', method, url, JSON.stringify(headers))

const TOKEN_TIMEOUT = 60_000

/** Without a screen of Google to wait for, no answer means that something is wrong */
const withTimeout = (promise, ms) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Google did not answer')), ms)
  promise.then(resolve, reject).finally(() => clearTimeout(timer))
})

export const auth = {
  getToken({ interactive = false } = {}) {
    const token = callAsync('getToken', interactive)
    return interactive ? token : withTimeout(token, TOKEN_TIMEOUT)
  },
  invalidate: (token) => callAsync('invalidateToken', token),
  forget: () => callAsync('invalidateToken', ''),
}

const IDLE = { status: 'idle', progress: 0, started_at: null, finished_at: null, error: null }

/** Kept on the Android side, because an automatic sync runs in its own hidden page */
export const state = {
  get: () => JSON.parse(bridge.getSyncState() || 'null') || IDLE,
  tryStart: () => bridge.tryStartSync(JSON.stringify({ ...IDLE, status: 'running', started_at: new Date().toISOString() })),
  setProgress: (progress) => bridge.setSyncState(JSON.stringify({ ...state.get(), progress })),
  finish: (error) => bridge.setSyncState(JSON.stringify({
    ...state.get(),
    status: error ? 'failed' : 'completed',
    ...(error ? {} : { progress: 100 }),
    finished_at: new Date().toISOString(),
    error,
  })),
}

export const saveFile = (name, content) => callAsync('saveFile', name, content)
export const finishBackgroundSync = (completed) => bridge.finishBackgroundSync(completed)
