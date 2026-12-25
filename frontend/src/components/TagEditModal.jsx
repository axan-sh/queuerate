import { useState, useEffect, useRef } from 'react'
import { X, Save, Loader2, ExternalLink } from 'lucide-react'
import { api } from '../api'
import { TAG_COLORS_LIST, getTagClasses } from '../utils/tagUtils'

export default function TagEditModal({ tag, onClose, onUpdated, showToast }) {
  const [name, setName] = useState(tag.name)
  const [color, setColor] = useState(tag.color || 'gray')
  const [channels, setChannels] = useState([])
  const [loadingChannels, setLoadingChannels] = useState(true)
  const [saving, setSaving] = useState(false)
  const [removingId, setRemovingId] = useState(null)
  const backdropRef = useRef(null)

  useEffect(() => {
    fetchChannels()
  }, [tag.id])

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const fetchChannels = async () => {
    try {
      setLoadingChannels(true)
      const res = await api.get(`/api/tags/${tag.id}/channels`)
      setChannels(res.data)
    } catch (e) {
      console.error('Failed to fetch tag channels:', e)
    } finally {
      setLoadingChannels(false)
    }
  }

  const handleSave = async () => {
    if (!name.trim()) return
    setSaving(true)
    try {
      const res = await api.put(`/api/tags/${tag.id}`, { name: name.trim(), color })
      showToast('Tag updated successfully', 'success')
      onUpdated(res.data)
    } catch (e) {
      console.error('Failed to update tag:', e)
      showToast(e.response?.status === 409 ? e.response.data.detail : 'Failed to update tag', 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleRemoveChannel = async (subscriptionId) => {
    setRemovingId(subscriptionId)
    try {
      await api.delete(`/api/tags/${tag.id}/channels/${subscriptionId}`)
      setChannels(channels.filter(ch => ch.subscription_id !== subscriptionId))
      showToast('Tag removed from channel', 'success')
    } catch (e) {
      console.error('Failed to remove tag from channel:', e)
      showToast('Failed to remove tag from channel', 'error')
    } finally {
      setRemovingId(null)
    }
  }

  const handleBackdropClick = (e) => {
    if (e.target === backdropRef.current) onClose()
  }

  return (
    <div
      ref={backdropRef}
      onClick={handleBackdropClick}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
    >
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg max-h-[80vh] flex flex-col animate-in fade-in zoom-in-95">
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">Edit Tag</h2>
          <button
            onClick={onClose}
            className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Tag Name */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">Tag Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full input"
              maxLength={50}
              placeholder="Tag name..."
            />
          </div>

          {/* Color Picker */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Color</label>
            <div className="flex flex-wrap gap-2">
              {TAG_COLORS_LIST.map(c => (
                <button
                  key={c.name}
                  onClick={() => setColor(c.name)}
                  className={`w-8 h-8 rounded-full ${c.dot} transition-all ${
                    color === c.name
                      ? 'ring-2 ring-offset-2 ' + c.ring + ' scale-110'
                      : 'hover:scale-105 opacity-70 hover:opacity-100'
                  }`}
                  title={c.name}
                />
              ))}
            </div>
            {/* Preview */}
            <div className="mt-3">
              <span className={`inline-flex items-center px-3 py-1 rounded-full text-sm font-medium border-2 ${getTagClasses(color, true)}`}>
                {name || 'Preview'}
              </span>
            </div>
          </div>

          {/* Channels List */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Channels ({channels.length})
            </label>
            {loadingChannels ? (
              <div className="flex items-center justify-center py-6">
                <Loader2 className="w-5 h-5 animate-spin text-gray-400" />
                <span className="ml-2 text-sm text-gray-500">Loading channels...</span>
              </div>
            ) : channels.length === 0 ? (
              <p className="text-sm text-gray-400 italic py-3">No channels attached to this tag.</p>
            ) : (
              <div className="space-y-1.5 max-h-52 overflow-y-auto">
                {channels.map(ch => (
                  <div
                    key={ch.subscription_id}
                    className="flex items-center justify-between p-2.5 bg-gray-50 rounded-lg group hover:bg-gray-100 transition-colors"
                  >
                    <a 
                      href={`https://youtube.com/channel/${ch.yt_channel_id}`} 
                      target="_blank" 
                      rel="noopener noreferrer"
                      className="flex items-center space-x-3 min-w-0 flex-1 group-hover:opacity-80 transition-opacity"
                    >
                      {ch.channel_thumbnail ? (
                        <img
                          src={ch.channel_thumbnail}
                          alt=""
                          className="w-7 h-7 rounded-full flex-shrink-0"
                        />
                      ) : (
                        <div className="w-7 h-7 rounded-full bg-gray-300 flex-shrink-0" />
                      )}
                      <span className="text-sm font-medium text-gray-800 truncate">
                        {ch.channel_title}
                      </span>
                      <ExternalLink className="w-3.5 h-3.5 text-gray-400 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0" />
                    </a>
                    <button
                      onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleRemoveChannel(ch.subscription_id) }}
                      disabled={removingId === ch.subscription_id}
                      className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors flex-shrink-0 ml-2"
                      title="Remove tag from this channel"
                    >
                      {removingId === ch.subscription_id ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <X className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 p-5 border-t border-gray-200">
          <button
            onClick={onClose}
            className="btn btn-secondary"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving || !name.trim()}
            className="btn btn-primary flex items-center gap-2"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save
          </button>
        </div>
      </div>
    </div>
  )
}
