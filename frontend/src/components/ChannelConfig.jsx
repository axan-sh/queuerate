import { useState, useEffect } from 'react'
import { Save, Trash2, Plus, X, Tag, ExternalLink } from 'lucide-react'
import { api } from '../api'
import { sortTags, getTagClasses } from '../utils/tagUtils'
import VideoCard from './VideoCard'
import { useVideoStatus } from '../hooks/useVideoStatus'

const PRIORITY_OPTIONS = [
  { value: 'must_watch', label: 'Must Watch', selectedClasses: 'border-red-500 bg-red-50 text-red-700' },
  { value: 'good_watch', label: 'Good Watch', selectedClasses: 'border-orange-500 bg-orange-50 text-orange-700' },
  { value: 'normal', label: 'Normal', selectedClasses: 'border-blue-500 bg-blue-50 text-blue-700' },
  { value: 'low', label: 'Low Priority', selectedClasses: 'border-gray-500 bg-gray-50 text-gray-700' },
]

/** Render with key={subscription.id}, so that the form starts fresh for every channel */
export default function ChannelConfig({ subscription, onUpdate, onDelete, onAddKeyword, onDeleteKeyword, showToast }) {
  const [priority, setPriority] = useState(subscription.priority)
  const [includeKeywords, setIncludeKeywords] = useState(subscription.include_keywords)
  const [muteShorts, setMuteShorts] = useState(subscription.mute_shorts)
  
  const [selectedTagIds, setSelectedTagIds] = useState(subscription.tags ? subscription.tags.map(t => t.id) : [])
  const [availableTags, setAvailableTags] = useState([])
  
  const [newMustWatchKeyword, setNewMustWatchKeyword] = useState('')
  const [newGoodWatchKeyword, setNewGoodWatchKeyword] = useState('')
  const [saving, setSaving] = useState(false)
  
  const [recentVideos, setRecentVideos] = useState([])
  const [loadingVideos, setLoadingVideos] = useState(true)

  // Fetch tags
  useEffect(() => {
    api.get('/api/tags').then(res => setAvailableTags(res.data)).catch(console.error)
  }, [])

  // Fetch recent videos
  useEffect(() => {
    let mounted = true
    setLoadingVideos(true)
    api.get(`/api/subscriptions/${subscription.id}/videos`)
      .then(res => {
        if (mounted) {
          setRecentVideos(res.data)
          setLoadingVideos(false)
        }
      })
      .catch(err => {
        console.error("Failed to fetch recent videos", err)
        if (mounted) setLoadingVideos(false)
      })
    return () => { mounted = false }
  }, [subscription.id])

  const handleSave = async () => {
    setSaving(true)
    const success = await onUpdate(subscription.id, {
      priority,
      include_keywords: includeKeywords,
      mute_shorts: muteShorts,
      tag_ids: selectedTagIds,
    })
    setSaving(false)
    
    if (success) {
      if (showToast) {
        showToast('Channel settings updated', 'success')
      }
    }
  }

  const handleAddMustWatchKeyword = async (e) => {
    e.preventDefault()
    if (!newMustWatchKeyword.trim()) return

    const success = await onAddKeyword(subscription.id, newMustWatchKeyword.trim(), 'must_watch')
    if (success) setNewMustWatchKeyword('')
  }

  const handleAddGoodWatchKeyword = async (e) => {
    e.preventDefault()
    if (!newGoodWatchKeyword.trim()) return

    const success = await onAddKeyword(subscription.id, newGoodWatchKeyword.trim(), 'good_watch')
    if (success) setNewGoodWatchKeyword('')
  }

  const { changeStatus, handleWatch } = useVideoStatus(setRecentVideos, showToast)

  const originalTagIds = subscription.tags ? subscription.tags.map(t => t.id).sort().join(',') : ''
  const currentTagIds = [...selectedTagIds].sort().join(',')
  
  const hasChanges = priority !== subscription.priority || 
                     includeKeywords !== subscription.include_keywords ||
                     muteShorts !== subscription.mute_shorts ||
                     currentTagIds !== originalTagIds

  return (
    <div className="card">
      {/* Header */}
      <div className="flex items-start space-x-4 pb-6 border-b border-gray-200 mb-6">
        <img
          src={subscription.channel.thumbnail_url}
          alt={subscription.channel.title}
          className="w-14 h-14 sm:w-20 sm:h-20 rounded-full flex-shrink-0"
        />
        
        <div className="flex-1 min-w-0">
          <a
            href={`https://www.youtube.com/channel/${subscription.channel.yt_channel_id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center space-x-2 group"
          >
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900 mb-1 break-words min-w-0 group-hover:text-primary-600 transition-colors">
              {subscription.channel.title}
            </h2>
            <ExternalLink className="w-5 h-5 text-gray-400 group-hover:text-primary-600 transition-colors" />
          </a>
          <p className="text-gray-600 line-clamp-2">
            {subscription.channel.description}
          </p>
        </div>
      </div>

      {/* Priority Selection */}
      <div className="mb-6">
        <label className="block text-sm font-semibold text-gray-900 mb-3">
          Channel Priority
        </label>
        
        <div className="grid grid-cols-2 gap-3">
          {PRIORITY_OPTIONS.map(option => (
            <button
              key={option.value}
              onClick={() => setPriority(option.value)}
              className={`p-3 rounded-lg border-2 font-medium transition-colors ${
                priority === option.value
                  ? option.selectedClasses
                  : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {/* Shorts */}
      <label className="flex items-center mb-6 cursor-pointer">
        <input
          type="checkbox"
          checked={muteShorts}
          onChange={(e) => setMuteShorts(e.target.checked)}
          className="w-5 h-5 accent-primary-600 flex-shrink-0"
        />
        <span className="ml-3">
          <span className="block text-sm font-semibold text-gray-900">Mute Shorts</span>
          <span className="block text-sm text-gray-600">Hide this channel's Shorts from the Shorts tab</span>
        </span>
      </label>

      {/* Recent Videos */}
      <div className="mb-6">
        <label className="block text-sm font-semibold text-gray-900 mb-3">
          Recent Videos
        </label>
        {loadingVideos ? (
          <div className="py-4 text-center">
            <div className="w-8 h-8 border-4 border-primary-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
            <p className="text-sm text-gray-500">Loading videos...</p>
          </div>
        ) : recentVideos.length === 0 ? (
          <p className="text-sm text-gray-500 italic">No recent videos found for this channel.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {recentVideos.map(item => (
              <VideoCard 
                key={item.id} 
                item={item} 
                onStatusChange={changeStatus}
                onWatch={handleWatch}
              />
            ))}
          </div>
        )}
      </div>

      {/* Tags Selection */}
      <div className="mb-6">
        <label className="block text-sm font-semibold text-gray-900 mb-3">
          Channel Tags
        </label>
        
        {availableTags.length === 0 ? (
          <p className="text-sm text-gray-500 italic">No tags defined. Go to Settings to create tags.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {sortTags(availableTags).map(tag => {
              const isSelected = selectedTagIds.includes(tag.id)
              return (
                <button
                  key={tag.id}
                  onClick={() => {
                    if (isSelected) {
                      setSelectedTagIds(selectedTagIds.filter(id => id !== tag.id))
                    } else {
                      setSelectedTagIds([...selectedTagIds, tag.id])
                    }
                  }}
                  className={`px-3 py-1.5 rounded-full text-sm font-medium transition-all border-2 ${getTagClasses(tag.color, isSelected)}`}
                >
                  {tag.name}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Keyword Filtering */}
      <div className="mb-6">
        <div className="flex items-center justify-between mb-3">
          <label className="block text-sm font-semibold text-gray-900">
            Keyword Filtering
          </label>
          
          <label className="flex items-center cursor-pointer">
            <input
              type="checkbox"
              checked={includeKeywords}
              onChange={(e) => setIncludeKeywords(e.target.checked)}
              className="w-5 h-5 text-primary-600 border-gray-300 rounded focus:ring-primary-500"
            />
            <span className="ml-2 text-sm text-gray-700">
              {includeKeywords ? 'Enabled' : 'Disabled'}
            </span>
          </label>
        </div>
        
        <p className="text-sm text-gray-600 mb-4">
          Keywords help prioritize videos. Must Watch keywords boost videos to Must Watch priority, Good Watch keywords boost to Good Watch priority.
        </p>

        {/* Must Watch Keywords */}
        <div className="mb-6">
          <label className="block text-sm font-semibold text-red-700 mb-2">
            Must Watch Keywords
          </label>
          <p className="text-xs text-gray-600 mb-2">
            Videos with these keywords will appear in Must Watch list
          </p>
          
          {/* Must Watch Keyword List */}
          {subscription.keywords.filter(kw => kw.priority === 'must_watch').length > 0 && (
            <div className="flex flex-wrap gap-2 mb-3">
              {subscription.keywords.filter(kw => kw.priority === 'must_watch').map(keyword => (
                <div
                  key={keyword.id}
                  className="flex items-center space-x-2 bg-red-50 text-red-700 px-3 py-1.5 rounded-lg border border-red-200"
                >
                  <Tag className="w-4 h-4" />
                  <span className="text-sm font-medium">{keyword.keyword}</span>
                  <button
                    onClick={() => onDeleteKeyword(keyword.id, subscription.id)}
                    className="hover:text-red-900"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Add Must Watch Keyword Form */}
          <form onSubmit={handleAddMustWatchKeyword} className="flex space-x-2">
            <input
              type="text"
              value={newMustWatchKeyword}
              onChange={(e) => setNewMustWatchKeyword(e.target.value)}
              placeholder="e.g., Sehat"
              className="flex-1 min-w-0 input border-red-300 focus:border-red-500 focus:ring-red-500"
            />
            <button type="submit" className="btn bg-red-600 hover:bg-red-700 text-white flex items-center space-x-2">
              <Plus className="w-5 h-5" />
              <span>Add</span>
            </button>
          </form>
        </div>

        {/* Good Watch Keywords */}
        <div className="mb-4">
          <label className="block text-sm font-semibold text-orange-700 mb-2">
            Good Watch Keywords
          </label>
          <p className="text-xs text-gray-600 mb-2">
            Videos with these keywords will appear in Good Watch list
          </p>
          
          {/* Good Watch Keyword List */}
          {subscription.keywords.filter(kw => kw.priority === 'good_watch').length > 0 && (
            <div className="flex flex-wrap gap-2 mb-3">
              {subscription.keywords.filter(kw => kw.priority === 'good_watch').map(keyword => (
                <div
                  key={keyword.id}
                  className="flex items-center space-x-2 bg-orange-50 text-orange-700 px-3 py-1.5 rounded-lg border border-orange-200"
                >
                  <Tag className="w-4 h-4" />
                  <span className="text-sm font-medium">{keyword.keyword}</span>
                  <button
                    onClick={() => onDeleteKeyword(keyword.id, subscription.id)}
                    className="hover:text-orange-900"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Add Good Watch Keyword Form */}
          <form onSubmit={handleAddGoodWatchKeyword} className="flex space-x-2">
            <input
              type="text"
              value={newGoodWatchKeyword}
              onChange={(e) => setNewGoodWatchKeyword(e.target.value)}
              placeholder="e.g., LT Show"
              className="flex-1 min-w-0 input border-orange-300 focus:border-orange-500 focus:ring-orange-500"
            />
            <button type="submit" className="btn bg-orange-600 hover:bg-orange-700 text-white flex items-center space-x-2">
              <Plus className="w-5 h-5" />
              <span>Add</span>
            </button>
          </form>
        </div>
      </div>

      {/* Actions */}
      <div className="flex space-x-3 pt-6 border-t border-gray-200">
        <button
          onClick={handleSave}
          disabled={!hasChanges || saving}
          className="flex-1 btn btn-primary flex items-center justify-center space-x-2 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Save className="w-5 h-5" />
          <span>{saving ? 'Saving...' : 'Save Changes'}</span>
        </button>
        
        <button
          onClick={() => onDelete(subscription.id)}
          className="btn btn-danger flex items-center justify-center space-x-2"
        >
          <Trash2 className="w-5 h-5" />
          <span>Unsubscribe</span>
        </button>
      </div>
    </div>
  )
}

