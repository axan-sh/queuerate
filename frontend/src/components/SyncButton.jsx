import { RefreshCw } from 'lucide-react'

export default function SyncButton({ syncing, progress, onClick }) {
  return (
    <button
      onClick={onClick}
      disabled={syncing}
      className="btn btn-primary flex items-center space-x-2 disabled:opacity-75 disabled:cursor-not-allowed"
      title="Sync your subscriptions and fetch latest videos"
    >
      <RefreshCw className={`w-5 h-5 ${syncing ? 'animate-spin' : ''}`} />
      <span>{syncing ? `Syncing... ${progress}%` : 'Sync Videos'}</span>
    </button>
  )
}
