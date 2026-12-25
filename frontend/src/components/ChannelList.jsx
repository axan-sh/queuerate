import { CheckCircle2, VolumeX } from 'lucide-react'
import { memo, useEffect, useRef } from 'react'

/** With `checkedIds` (a Set) every channel gets a checkbox, and a click toggles it */
function ChannelList({ subscriptions, selectedId, onSelect, checkedIds, onToggle }) {
  const selectedRef = useRef(null)

  useEffect(() => {
    if (selectedRef.current) {
      selectedRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [selectedId])
  const getPriorityBadge = (priority) => {
    const styles = {
      must_watch: 'bg-red-100 text-red-700 border-red-200',
      good_watch: 'bg-orange-100 text-orange-700 border-orange-200',
      normal: 'bg-blue-100 text-blue-700 border-blue-200',
      low: 'bg-gray-100 text-gray-700 border-gray-200',
    }
    
    const labels = {
      must_watch: 'Must Watch',
      good_watch: 'Good Watch',
      normal: 'Normal',
      low: 'Low',
    }
    
    return (
      <span className={`px-2 py-0.5 rounded text-xs font-medium border ${styles[priority] || styles.normal}`}>
        {labels[priority] || priority}
      </span>
    )
  }

  return (
    <div className="card">
      <h2 className="text-lg font-semibold text-gray-900 mb-4">Channels</h2>
      
      <div className="space-y-2 max-h-[600px] overflow-y-auto">
        {subscriptions.map(subscription => (
          <button
            key={subscription.id}
            ref={selectedId === subscription.id ? selectedRef : null}
            onClick={() => checkedIds ? onToggle(subscription.id) : onSelect(subscription.id)}
            aria-pressed={checkedIds ? checkedIds.has(subscription.id) : undefined}
            className={`w-full text-left p-3 rounded-lg transition-colors ${
              (checkedIds ? checkedIds.has(subscription.id) : selectedId === subscription.id)
                ? 'bg-primary-50 border-2 border-primary-200'
                : 'hover:bg-gray-50 border-2 border-transparent'
            }`}
          >
            <div className="flex items-center space-x-3">
              {checkedIds && (
                <input
                  type="checkbox"
                  checked={checkedIds.has(subscription.id)}
                  readOnly
                  tabIndex={-1}
                  aria-hidden="true"
                  className="w-4 h-4 pointer-events-none flex-shrink-0 accent-primary-600"
                />
              )}
              <img
                src={subscription.channel.thumbnail_url}
                alt=""
                loading="lazy"
                className="w-12 h-12 rounded-full flex-shrink-0"
              />
              
              <div className="flex-1 min-w-0">
                <h3 className="font-medium text-gray-900 truncate mb-1">
                  {subscription.channel.title}
                </h3>
                
                <div className="flex items-center space-x-2">
                  {getPriorityBadge(subscription.priority)}
                  {subscription.mute_shorts && (
                    <span title="Shorts muted"><VolumeX className="w-4 h-4 text-gray-400" aria-label="Shorts muted" /></span>
                  )}
                  
                  {subscription.include_keywords && subscription.keywords.length > 0 && (
                    <div className="flex items-center text-xs text-gray-500">
                      <CheckCircle2 className="w-3 h-3 mr-1" />
                      <span>{subscription.keywords.length} keywords</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </button>
        ))}
      </div>
    </div>
  )
}

export default memo(ChannelList)
