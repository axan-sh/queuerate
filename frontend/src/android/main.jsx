import { finishBackgroundSync } from './native.js'
import { server } from './api.js'

if (window.location.pathname === '/background-sync') {
  // A hidden page that Android opens every few hours (SyncWorker.java)
  const running = server.sync.isDue() ? server.sync.start() : null
  Promise.resolve(running ?? true).then(finishBackgroundSync)
} else {
  if (server.sync.isDue()) server.sync.start()
  import('../main.jsx')
}
