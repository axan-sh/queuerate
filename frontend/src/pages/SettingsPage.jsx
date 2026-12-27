import { useState, useEffect } from 'react'
import { Download, Upload, Database, Users, Video, BarChart3, TrendingUp, Timer, Eye, Trash2, Plus, Tag as TagIcon } from 'lucide-react'
import { api } from '../api'
import { IS_ANDROID, saveFile } from '../platform'
import { useToast, ToastContainer } from '../hooks/useToast'
import PhoneAccess from '../components/PhoneAccess'
import TagEditModal from '../components/TagEditModal'
import { sortTags, getTagClasses } from '../utils/tagUtils'
import { formatPublishedDate } from '../utils/videoUtils'

export default function SettingsPage() {
  const [stats, setStats] = useState(null)
  const [loading, setLoading] = useState(true)
  const [restoring, setRestoring] = useState(false)
  const [backups, setBackups] = useState(null)
  
  // Tags State
  const [tags, setTags] = useState([])
  const [newTagName, setNewTagName] = useState('')
  const [loadingTags, setLoadingTags] = useState(false)
  const [editingTag, setEditingTag] = useState(null)

  const { showToast, hideToast, toast } = useToast()

  useEffect(() => {
    fetchStats()
    fetchTags()
    api.get('/api/settings/backups').then(res => setBackups(res.data)).catch(console.error)
  }, [])

  const fetchTags = async () => {
    try {
      setLoadingTags(true)
      const res = await api.get('/api/tags')
      setTags(res.data)
    } catch (e) {
      console.error('Failed to load tags:', e)
      showToast('Failed to load tags', 'error')
    } finally {
      setLoadingTags(false)
    }
  }

  const handleAddTag = async (e) => {
    e.preventDefault()
    if (!newTagName.trim()) return
    try {
      const res = await api.post('/api/tags', { name: newTagName.trim(), color: 'gray' })
      // The server returns the existing tag if the name is already used
      setTags(prev => [...prev.filter(t => t.id !== res.data.id), res.data])
      setNewTagName('')
      showToast('Tag added successfully', 'success')
    } catch (err) {
      console.error('Failed to add tag:', err)
      showToast('Failed to add tag', 'error')
    }
  }

  const handleDeleteTag = async (tagId) => {
    if (!window.confirm('Are you sure you want to delete this tag?')) return
    try {
      await api.delete(`/api/tags/${tagId}`)
      setTags(prev => prev.filter(t => t.id !== tagId))
      showToast('Tag deleted successfully', 'success')
    } catch (err) {
      console.error('Failed to delete tag:', err)
      showToast('Failed to delete tag', 'error')
    }
  }

  const fetchStats = async () => {
    try {
      const response = await api.get('/api/settings/stats')
      setStats(response.data)
    } catch (error) {
      console.error('Failed to fetch stats:', error)
      showToast('Failed to load statistics', 'error')
    } finally {
      setLoading(false)
    }
  }

  const handleDownloadBackup = async () => {
    try {
      const response = await api.get('/api/settings/backup', {
        responseType: 'blob'
      })
      
      const name = `queuerate-backup-${new Date().toISOString().split('T')[0]}.json`
      if (await saveFile(name, response.data)) showToast('Backup downloaded successfully', 'success')
    } catch (error) {
      console.error('Failed to download backup:', error)
      showToast('Failed to download backup', 'error')
    }
  }

  const handleRestoreBackup = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = '' // Allow choosing the same file again
    if (!file) return

    if (!/\.json(\.gz)?$/.test(file.name)) {
      showToast('Please select a valid JSON backup file', 'error')
      return
    }

    setRestoring(true)
    try {
      const formData = new FormData()
      formData.append('file', file)

      const response = await api.post('/api/settings/restore', formData, {
        headers: {
          'Content-Type': 'multipart/form-data'
        }
      })

      showToast(
        `Backup restored successfully! Restored: ${response.data.restored.channels} channels, ${response.data.restored.subscriptions} subscriptions, ${response.data.restored.videos} videos, ${response.data.restored.watch_list_items} watch list items`,
        'success'
      )
      
      await Promise.all([fetchStats(), fetchTags()])
    } catch (error) {
      console.error('Failed to restore backup:', error)
      const errorMessage = error.response?.data?.detail || 'Failed to restore backup'
      showToast(errorMessage, 'error')
    } finally {
      setRestoring(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-primary-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-gray-600">Loading statistics...</p>
        </div>
      </div>
    )
  }

  return (
    <div>
      <ToastContainer toast={toast} onClose={hideToast} />

      <div className="mb-6">
        <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">Settings</h1>
        <p className="text-gray-600 mt-1">Manage your account settings and data</p>
      </div>

      {/* Backup and Restore Section */}
      <div className="card mb-6">
        <div className="flex items-center space-x-2 mb-4">
          <Database className="w-6 h-6 text-primary-600" />
          <h2 className="text-xl font-semibold text-gray-900">Backup and Restore</h2>
        </div>
        <p className="text-gray-600 mb-6">
          Download a backup of all your data or restore from a previous backup. Your backup includes channels, subscriptions, videos, and watch list items.
        </p>

        {/* Statistics */}
        {stats && (
          <div className="mb-6 p-4 bg-gray-50 rounded-lg">
            <div className="flex items-center space-x-2 mb-4">
              <BarChart3 className="w-5 h-5 text-gray-600" />
              <h3 className="text-lg font-semibold text-gray-900">Your Data Statistics</h3>
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Must-Watch Videos (Last 7 Days) */}
              <div className="bg-white p-4 rounded-lg border border-gray-200">
                <div className="flex items-center space-x-2 mb-2">
                  <Eye className="w-5 h-5 text-red-600" />
                  <span className="text-sm font-medium text-gray-700">Must-Watch Videos</span>
                </div>
                <div className="text-2xl font-bold text-gray-900">
                  {stats.must_watch?.last_7_days?.viewed || 0}/{stats.must_watch?.last_7_days?.total || 0}
                </div>
                <div className="text-xs text-gray-500 mt-1">viewed (last 7 days)</div>
              </div>

              {/* Must-Watch Video Time */}
              <div className="bg-white p-4 rounded-lg border border-gray-200">
                <div className="flex items-center space-x-2 mb-2">
                  <Timer className="w-5 h-5 text-red-600" />
                  <span className="text-sm font-medium text-gray-700">Must-Watch Time</span>
                </div>
                <div className="text-2xl font-bold text-gray-900">
                  {stats.must_watch?.video_time?.watched_hours || 0}/{stats.must_watch?.video_time?.total_hours || 0} hrs
                </div>
                <div className="text-xs text-gray-500 mt-1">watched</div>
              </div>

              {/* Good-Watch Videos (Last 7 Days) */}
              <div className="bg-white p-4 rounded-lg border border-gray-200">
                <div className="flex items-center space-x-2 mb-2">
                  <Eye className="w-5 h-5 text-blue-600" />
                  <span className="text-sm font-medium text-gray-700">Good-Watch Videos</span>
                </div>
                <div className="text-2xl font-bold text-gray-900">
                  {stats.good_watch?.last_7_days?.viewed || 0}/{stats.good_watch?.last_7_days?.total || 0}
                </div>
                <div className="text-xs text-gray-500 mt-1">viewed (last 7 days)</div>
              </div>

              {/* Good-Watch Video Time */}
              <div className="bg-white p-4 rounded-lg border border-gray-200">
                <div className="flex items-center space-x-2 mb-2">
                  <Timer className="w-5 h-5 text-blue-600" />
                  <span className="text-sm font-medium text-gray-700">Good-Watch Time</span>
                </div>
                <div className="text-2xl font-bold text-gray-900">
                  {stats.good_watch?.video_time?.watched_hours || 0}/{stats.good_watch?.video_time?.total_hours || 0} hrs
                </div>
                <div className="text-xs text-gray-500 mt-1">watched</div>
              </div>

              {/* Total Channels */}
              <div className="bg-white p-4 rounded-lg border border-gray-200">
                <div className="flex items-center space-x-2 mb-2">
                  <Users className="w-5 h-5 text-indigo-600" />
                  <span className="text-sm font-medium text-gray-700">Total Channels</span>
                </div>
                <div className="text-2xl font-bold text-gray-900">{stats.channels.total}</div>
                <div className="text-xs text-gray-500 mt-1">
                  {stats.channels.by_priority.must_watch} must, {stats.channels.by_priority.good_watch} good
                </div>
              </div>

              {/* Total Videos */}
              <div className="bg-white p-4 rounded-lg border border-gray-200">
                <div className="flex items-center space-x-2 mb-2">
                  <Video className="w-5 h-5 text-purple-600" />
                  <span className="text-sm font-medium text-gray-700">Total Videos</span>
                </div>
                <div className="text-2xl font-bold text-gray-900">{stats.videos.total}</div>
                <div className="text-xs text-gray-500 mt-1">in your watch list</div>
              </div>

              {/* Videos Published (Last 7 Days) */}
              <div className="bg-white p-4 rounded-lg border border-gray-200">
                <div className="flex items-center space-x-2 mb-2">
                  <TrendingUp className="w-5 h-5 text-green-600" />
                  <span className="text-sm font-medium text-gray-700">New Videos</span>
                </div>
                <div className="text-2xl font-bold text-gray-900">{stats.videos.published_last_7_days || 0}</div>
                <div className="text-xs text-gray-500 mt-1">published in last 7 days</div>
              </div>

              {/* Shorts (Last 7 Days) */}
              <div className="bg-white p-4 rounded-lg border border-gray-200">
                <div className="flex items-center space-x-2 mb-2">
                  <Video className="w-5 h-5 text-pink-600" />
                  <span className="text-sm font-medium text-gray-700">Shorts</span>
                </div>
                <div className="text-2xl font-bold text-gray-900">{stats.videos.shorts_last_7_days || 0}</div>
                <div className="text-xs text-gray-500 mt-1">published in last 7 days</div>
              </div>
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-col sm:flex-row gap-4">
          <button
            onClick={handleDownloadBackup}
            className="btn btn-primary flex items-center justify-center space-x-2"
          >
            <Download className="w-5 h-5" />
            <span>Download Backup</span>
          </button>

          <label className="btn btn-secondary flex items-center justify-center space-x-2 cursor-pointer">
            <Upload className="w-5 h-5" />
            <span>{restoring ? 'Restoring...' : 'Restore Backup'}</span>
            <input
              type="file"
              accept={IS_ANDROID ? undefined : '.json,.gz'}
              onChange={handleRestoreBackup}
              disabled={restoring}
              className="hidden"
            />
          </label>
        </div>

        {backups?.enabled && (
          <p className="mt-4 text-sm text-gray-600 break-words">
            <strong>Automatic backups:</strong>{' '}
            {backups.latest
              ? `last one on ${formatPublishedDate(backups.latest)}. `
              : 'the first one is made within a minute after your first sync. '}
            One is saved every day, and the last {backups.keep} are kept in{' '}
            <code className="text-xs bg-gray-100 px-1 py-0.5 rounded">{backups.folder}</code>.
            You can restore these files here too.
          </p>
        )}

        {IS_ANDROID && (
          <p className="mt-4 text-sm text-gray-600">
            To bring over your data from Queuerate on your computer, download a backup there and restore it here.
            Changes are not synced between the two afterwards.
          </p>
        )}

        <div className="mt-4 p-3 bg-blue-50 border border-blue-200 rounded-lg">
          <p className="text-sm text-blue-800">
            <strong>Note:</strong> Restoring a backup will merge data - existing items will be updated and new items will be added. 
            This will not delete any data that's not in the backup file.
          </p>
        </div>
      </div>

      {!IS_ANDROID && <PhoneAccess showToast={showToast} />}

      {/* Manage Tags Section */}
      <div className="card">
        <div className="flex items-center space-x-2 mb-4">
          <TagIcon className="w-6 h-6 text-primary-600" />
          <h2 className="text-xl font-semibold text-gray-900">Manage Tags</h2>
        </div>
        <p className="text-gray-600 mb-4">
          Create and manage tags that can be assigned to your subscribed channels.
        </p>

        <form onSubmit={handleAddTag} className="flex gap-2 mb-6">
          <input
            type="text"
            value={newTagName}
            onChange={(e) => setNewTagName(e.target.value)}
            placeholder="New tag name..."
            className="flex-1 min-w-0 input"
            maxLength={50}
          />
          <button type="submit" disabled={!newTagName.trim()} className="btn btn-primary flex items-center justify-center space-x-1">
            <Plus className="w-4 h-4" />
            <span>Add Tag</span>
          </button>
        </form>

        {loadingTags ? (
            <p className="text-gray-500 text-sm">Loading tags...</p>
        ) : tags.length === 0 ? (
            <p className="text-gray-500 text-sm italic">No tags defined yet.</p>
        ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {sortTags(tags).map(tag => (
                  <div key={tag.id} className={`flex items-center justify-between p-3 rounded-lg border-2 shadow-sm hover:shadow-md transition-all cursor-pointer ${getTagClasses(tag.color, false)}`} onClick={() => setEditingTag(tag)}>
                    <span className="font-medium break-all">{tag.name}</span>
                    <button
                        onClick={(e) => { e.stopPropagation(); handleDeleteTag(tag.id) }}
                        className="p-1.5 hover:bg-black/10 rounded transition-colors"
                        title="Delete Tag"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
              ))}
            </div>
        )}
      </div>

      {/* Tag Edit Modal */}
      {editingTag && (
        <TagEditModal
          tag={editingTag}
          onClose={() => setEditingTag(null)}
          onUpdated={(updatedTag) => {
            setTags(prev => prev.map(t => t.id === updatedTag.id ? updatedTag : t))
            setEditingTag(null)
          }}
          showToast={showToast}
        />
      )}
    </div>
  )
}

