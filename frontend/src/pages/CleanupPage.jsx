import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, ExternalLink, Trash2 } from 'lucide-react'
import { api } from '../api'
import LoadingSpinner from '../components/LoadingSpinner'
import { useToast, ToastContainer } from '../hooks/useToast'
import { formatDay } from '../utils/videoUtils'

const MONTH_OPTIONS = [3, 6, 12]

function ChannelRow({ channel, detail, removing, onUnsubscribe }) {
  return (
    <li className="flex items-center gap-3 py-3">
      <img src={channel.thumbnail_url} alt="" loading="lazy" className="w-10 h-10 rounded-full flex-shrink-0" />
      <div className="flex-1 min-w-0">
        <a
          href={`https://www.youtube.com/channel/${channel.yt_channel_id}`}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-1.5 font-medium text-gray-900 hover:text-primary-600"
        >
          <span className="truncate">{channel.title}</span>
          <ExternalLink className="w-3.5 h-3.5 flex-shrink-0" />
        </a>
        <p className="text-sm text-gray-600">{detail}</p>
      </div>
      <button
        onClick={() => onUnsubscribe(channel)}
        disabled={removing}
        aria-label={`Unsubscribe from ${channel.title}`}
        className="btn btn-danger flex items-center space-x-2 flex-shrink-0 disabled:opacity-50"
      >
        <Trash2 className="w-4 h-4" />
        <span className="hidden sm:inline">{removing ? 'Unsubscribing...' : 'Unsubscribe'}</span>
      </button>
    </li>
  )
}

export default function CleanupPage() {
  const [suggestions, setSuggestions] = useState(null)
  const [failed, setFailed] = useState(false)
  const [months, setMonths] = useState(6)
  const [removingId, setRemovingId] = useState(null)
  const { showToast, hideToast, toast } = useToast()

  useEffect(() => {
    api.get('/api/subscriptions/cleanup')
      .then(res => setSuggestions(res.data))
      .catch(error => {
        console.error('Failed to load suggestions:', error)
        setFailed(true)
      })
  }, [])

  const handleUnsubscribe = async (channel) => {
    if (!confirm(`Unsubscribe from "${channel.title}"? This will unsubscribe you on YouTube as well.`)) return
    setRemovingId(channel.subscription_id)
    try {
      await api.delete(`/api/subscriptions/${channel.subscription_id}`)
      const isOther = (c) => c.subscription_id !== channel.subscription_id
      setSuggestions(prev => ({
        ...prev,
        inactive: prev.inactive.filter(isOther),
        never_watched: prev.never_watched.filter(isOther),
      }))
      showToast(`Unsubscribed from ${channel.title}`, 'success')
    } catch (error) {
      console.error('Failed to unsubscribe:', error)
      showToast(error.response?.data?.detail || 'Failed to unsubscribe from channel', 'error', 6000)
    } finally {
      setRemovingId(null)
    }
  }

  if (failed) return <div className="card text-center py-12 text-gray-600">Could not load the suggestions. Please try again.</div>
  if (!suggestions) return <LoadingSpinner message="Looking for channels to clean up..." />

  const cutoff = new Date()
  cutoff.setMonth(cutoff.getMonth() - months)
  const inactive = suggestions.inactive.filter(
    c => !c.last_published_at || new Date(`${c.last_published_at}Z`) < cutoff)
  const availableFrom = suggestions.never_watched_available_from
  const isWatchHistoryReady = availableFrom && new Date(`${availableFrom}Z`) <= new Date()

  const renderList = (channels, getDetail) => (
    <ul className="divide-y divide-gray-100">
      {channels.map(channel => (
        <ChannelRow
          key={channel.subscription_id}
          channel={channel}
          detail={getDetail(channel)}
          removing={removingId === channel.subscription_id}
          onUnsubscribe={handleUnsubscribe}
        />
      ))}
    </ul>
  )

  return (
    <div>
      <ToastContainer toast={toast} onClose={hideToast} />

      <Link to="/channels" className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-primary-600 mb-4">
        <ArrowLeft className="w-4 h-4" />
        <span>Channels</span>
      </Link>
      <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">Clean Up Channels</h1>
      <p className="text-gray-600 mt-1 mb-6">Channels you may want to unsubscribe from</p>

      <section className="card mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
          <h2 className="text-lg font-semibold text-gray-900">No new videos ({inactive.length})</h2>
          <label className="text-sm text-gray-700">
            for at least{' '}
            <select
              value={months}
              onChange={(e) => setMonths(Number(e.target.value))}
              className="px-2 py-1 border border-gray-300 rounded-lg bg-white"
            >
              {MONTH_OPTIONS.map(n => <option key={n} value={n}>{n} months</option>)}
            </select>
          </label>
        </div>
        {suggestions.unchecked_channels > 0 && (
          <p className="text-sm text-gray-600 mb-2">
            {suggestions.unchecked_channels} channels have not been checked yet. They will be with the next sync.
          </p>
        )}
        {inactive.length === 0
          ? <p className="text-sm text-gray-500 italic">No inactive channels found.</p>
          : renderList(inactive, c => c.last_published_at ? `Last video on ${formatDay(c.last_published_at)}` : 'No public videos')}
      </section>

      <section className="card">
        <h2 className="text-lg font-semibold text-gray-900 mb-2">
          Never watched{isWatchHistoryReady && ` (${suggestions.never_watched.length})`}
        </h2>
        {!availableFrom ? (
          <p className="text-sm text-gray-600">
            Watch some videos first. Opening a video from the dashboard marks it as watched, and after a month
            you will see here which channels you never watch.
          </p>
        ) : !isWatchHistoryReady ? (
          <p className="text-sm text-gray-600">
            Your watch history is still short. Suggestions appear here from {formatDay(availableFrom)}.
          </p>
        ) : suggestions.never_watched.length === 0 ? (
          <p className="text-sm text-gray-500 italic">You watch something from all your busy channels.</p>
        ) : (
          renderList(suggestions.never_watched, c => `None of ${c.video_count} videos watched`)
        )}
      </section>
    </div>
  )
}
