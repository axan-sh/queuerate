import { useState, useEffect, useMemo, useCallback } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Search, Plus, Filter, ListChecks, Sparkles } from 'lucide-react'
import { useStickyState } from '../hooks/useStickyState'
import { useSync } from '../hooks/useSync'
import { api } from '../api'
import BulkEditBar from '../components/BulkEditBar'
import ChannelList from '../components/ChannelList'
import ChannelConfig from '../components/ChannelConfig'
import MultiSelectDropdown from '../components/MultiSelectDropdown'
import LoadingSpinner from '../components/LoadingSpinner'
import SyncButton from '../components/SyncButton'
import { useToast, ToastContainer } from '../hooks/useToast'
import { getTagOptions, matchesTags } from '../utils/tagUtils'

const PRIORITY_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'must_watch', label: 'Must Watch' },
  { value: 'partially_prioritized', label: 'With Keywords' },
  { value: 'good_watch', label: 'Good Watch' },
  { value: 'normal', label: 'Normal' },
  { value: 'low', label: 'Low Priority' },
  { value: 'muted', label: 'Shorts Muted' },
  { value: 'unsubscribed', label: 'Unsubscribed' },
]

export default function ChannelsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const channelIdParam = searchParams.get('channelId')
  const [subscriptions, setSubscriptions] = useState([])
  const [selectedId, setSelectedId] = useStickyState(null, 'channels_selectedSubId')
  const [loading, setLoading] = useState(true)
  const [checkedIds, setCheckedIds] = useState(null) // Set of IDs while editing several channels, else null
  const [bulkEditCount, setBulkEditCount] = useState(0)
  const [tags, setTags] = useState([])
  const [detailOpen, setDetailOpen] = useState(false) // Small screens show either the list or a channel
  const [searchQuery, setSearchQuery] = useStickyState('', 'channels_search')
  const [priorityFilter, setPriorityFilter] = useStickyState('all', 'channels_priority')
  const [selectedTags, setSelectedTags] = useStickyState([], 'channels_tags')
  const { showToast, hideToast, toast } = useToast()

  const tagOptions = useMemo(() => getTagOptions(tags), [tags])
  // The saved selection can contain tags that no longer exist
  const activeTags = useMemo(
    () => selectedTags.filter(value => tagOptions.some(o => o.value === value)), [selectedTags, tagOptions])

  const taggedSubscriptions = useMemo(() => (
    activeTags.length === 0 || activeTags.length === tagOptions.length
      ? subscriptions
      : subscriptions.filter(sub => matchesTags(sub.tags, activeTags))
  ), [subscriptions, activeTags, tagOptions])

  // Compute priority counts, within the selected tags
  const priorityCounts = useMemo(() => {
    const counts = {
      all: 0,
      must_watch: 0,
      good_watch: 0,
      normal: 0,
      low: 0,
      muted: 0,
      partially_prioritized: 0,
      unsubscribed: 0
    }
    
    taggedSubscriptions.forEach(sub => {
      // Count unsubscribed separately
      if (!sub.is_active) {
        counts.unsubscribed++
        return
      }
      
      // Count active subscriptions
      counts.all++
      
      // Count by priority
      if (sub.priority === 'must_watch') counts.must_watch++
      else if (sub.priority === 'good_watch') counts.good_watch++
      else if (sub.priority === 'normal') counts.normal++
      else if (sub.priority === 'low') counts.low++
      
      if (sub.mute_shorts) counts.muted++
      
      // Count channels with keywords (partially prioritized)
      if (sub.keywords && sub.keywords.length > 0) {
        counts.partially_prioritized++
      }
    })
    
    return counts
  }, [taggedSubscriptions])

  // Compute filtered subscriptions
  const filteredSubscriptions = useMemo(() => {
    return taggedSubscriptions.filter(sub => {
      // Search filter
      const matchesSearch = (sub.channel.title || '').toLowerCase().includes(searchQuery.toLowerCase())
      if (!matchesSearch) return false
      
      // Unsubscribed filter
      if (priorityFilter === 'unsubscribed') {
        return !sub.is_active
      }
      
      // For all other filters, only show active subscriptions
      if (!sub.is_active) {
        return false
      }
      
      if (priorityFilter === 'muted') return sub.mute_shorts
      
      // Priority filter (including partially_prioritized)
      if (priorityFilter === 'partially_prioritized') {
        // Show only channels with keywords defined (partially prioritized)
        // A channel is "partially prioritized" if it has keywords, regardless of include_keywords flag
        return sub.keywords && sub.keywords.length > 0
      } else if (priorityFilter !== 'all' && sub.priority !== priorityFilter) {
        return false
      }
      
      return true
    })
  }, [taggedSubscriptions, searchQuery, priorityFilter])

  const selectedSubscription =
    filteredSubscriptions.find(sub => sub.id === selectedId) || filteredSubscriptions[0] || null

  const fetchSubscriptions = useCallback(async () => {
    try {
      const response = await api.get('/api/subscriptions')
      setSubscriptions(response.data)
    } catch (error) {
      console.error('Failed to fetch subscriptions:', error)
      showToast('Failed to load channels', 'error')
    } finally {
      setLoading(false)
    }
  }, [showToast])

  useEffect(() => {
    fetchSubscriptions()
    api.get('/api/tags').then(res => setTags(res.data)).catch(console.error)
  }, [fetchSubscriptions])

  // Open the channel from the link (?channelId=...), even if the saved filters would hide it
  useEffect(() => {
    if (!channelIdParam || loading) return
    const subscription = subscriptions.find(sub => sub.channel.id === Number(channelIdParam))
    if (subscription) {
      setSelectedId(subscription.id)
      setDetailOpen(true)
      if (!filteredSubscriptions.includes(subscription)) {
        setSearchQuery('')
        setSelectedTags([])
        setPriorityFilter(subscription.is_active ? 'all' : 'unsubscribed')
      }
    }
    setSearchParams({}, { replace: true })
  }, [channelIdParam, loading, subscriptions, filteredSubscriptions, setSelectedId, setSearchQuery, setSelectedTags, setPriorityFilter, setSearchParams])

  const { syncing, progress, startSync } = useSync((status) => {
    if (status.status === 'failed') {
      showToast(status.error || 'Sync failed', 'error', 6000)
    } else {
      showToast('Sync completed', 'success')
    }
    fetchSubscriptions()
  })

  const refreshSubscription = async (subscriptionId) => {
    const { data } = await api.get(`/api/subscriptions/${subscriptionId}`)
    setSubscriptions(prev => prev.map(sub => sub.id === subscriptionId ? data : sub))
  }

  const handleUpdateSubscription = async (subscriptionId, updates) => {
    try {
      const { data } = await api.put(`/api/subscriptions/${subscriptionId}`, updates)
      setSubscriptions(prev => prev.map(sub => sub.id === subscriptionId ? data : sub))
      return true
    } catch (error) {
      console.error('Failed to update subscription:', error)
      showToast('Failed to update subscription settings', 'error')
      return false
    }
  }

  const handleDeleteSubscription = async (subscriptionId) => {
    if (!confirm('Are you sure you want to unsubscribe from this channel? This will unsubscribe you on YouTube as well.')) {
      return
    }

    try {
      await api.delete(`/api/subscriptions/${subscriptionId}`)
      // Unsubscribed channels stay available under the "Unsubscribed" filter
      setSubscriptions(prev => prev.map(sub => sub.id === subscriptionId ? { ...sub, is_active: false } : sub))
      showToast('Unsubscribed from channel successfully', 'success')
    } catch (error) {
      console.error('Failed to unsubscribe:', error)
      showToast(error.response?.data?.detail || 'Failed to unsubscribe from channel', 'error', 6000)
    }
  }

  const isBulkEditing = checkedIds !== null

  const toggleBulkEdit = () => setCheckedIds(isBulkEditing ? null : new Set())

  const handleToggle = useCallback((id) => {
    setCheckedIds(prev => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }, [])

  // Only what is visible, so that a changed filter never edits hidden channels
  const checkedShown = isBulkEditing
    ? filteredSubscriptions.filter(sub => checkedIds.has(sub.id)).map(sub => sub.id)
    : []

  const handleBulkApply = async (changes) => {
    try {
      const { data } = await api.put('/api/subscriptions/bulk', { subscription_ids: checkedShown, ...changes })
      const updated = new Map(data.map(sub => [sub.id, sub]))
      setSubscriptions(prev => prev.map(sub => updated.get(sub.id) || sub))
      setCheckedIds(new Set())
      setBulkEditCount(count => count + 1)
      showToast(`Updated ${data.length} channel${data.length !== 1 ? 's' : ''}`, 'success')
      return true
    } catch (error) {
      console.error('Failed to update channels:', error)
      showToast('Failed to update channels', 'error')
      return false
    }
  }

  const handleSelect = useCallback((id) => {
    setSelectedId(id)
    setDetailOpen(true)
    if (window.innerWidth < 1024) window.scrollTo({ top: 0 })
  }, [setSelectedId])

  const handleAddKeyword = async (subscriptionId, keyword, priority = 'must_watch') => {
    try {
      await api.post('/api/subscriptions/keywords', { subscription_id: subscriptionId, keyword, priority })
      await refreshSubscription(subscriptionId)
      return true
    } catch (error) {
      console.error('Failed to add keyword:', error)
      showToast('Failed to add keyword', 'error')
      return false
    }
  }

  const handleDeleteKeyword = async (keywordId, subscriptionId) => {
    try {
      await api.delete(`/api/subscriptions/keywords/${keywordId}`)
      await refreshSubscription(subscriptionId)
    } catch (error) {
      console.error('Failed to delete keyword:', error)
      showToast('Failed to delete keyword', 'error')
    }
  }

  if (loading) {
    return <LoadingSpinner message="Loading channels..." />
  }

  return (
    <div>
      <ToastContainer toast={toast} onClose={hideToast} />
      
      {/* Header */}
      <div className={`${detailOpen ? 'hidden lg:flex' : 'flex'} flex-wrap justify-between items-center gap-4 mb-6`}>
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">Channel Configuration</h1>
          <p className="text-gray-600 mt-1">
            {filteredSubscriptions.length} of{' '}
            {subscriptions.filter(sub => sub.is_active === (priorityFilter !== 'unsubscribed')).length}{' '}
            {priorityFilter === 'unsubscribed' ? 'unsubscribed' : 'active'} channels shown
          </p>
        </div>
        
        <div className="flex flex-wrap items-center gap-3">
          <Link to="/channels/cleanup" className="btn btn-secondary flex items-center space-x-2">
            <Sparkles className="w-5 h-5" />
            <span>Clean Up</span>
          </Link>
          <button onClick={toggleBulkEdit} aria-pressed={isBulkEditing} className="btn btn-secondary flex items-center space-x-2">
            <ListChecks className="w-5 h-5" />
            <span>{isBulkEditing ? 'Done' : 'Edit Several'}</span>
          </button>
          <SyncButton syncing={syncing} progress={progress} onClick={startSync} />
        </div>
      </div>

      {/* Filters */}
      <div className={`${detailOpen ? 'hidden lg:block' : ''} mb-6 space-y-4`}>
        {/* Search */}
        <div className="relative">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" />
          <input
            type="text"
            placeholder="Search channels..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="input pl-10"
          />
        </div>

        {/* Priority and Keyword Filters */}
        <div className="card">
          <div className="flex items-center space-x-2 mb-3">
            <Filter className="w-5 h-5 text-gray-600" />
            <h2 className="text-lg font-semibold text-gray-900">Filter Channels</h2>
          </div>
          
          {/* Priority Filters */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Channel Priority
            </label>
            <div className="flex flex-wrap gap-2">
              {PRIORITY_FILTERS.map(({ value, label }) => (
                <button
                  key={value}
                  onClick={() => setPriorityFilter(value)}
                  className={`px-4 py-2 rounded-lg font-medium transition-colors ${
                    priorityFilter === value
                      ? 'bg-primary-600 text-white'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  {label} ({priorityCounts[value]})
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4">
            <MultiSelectDropdown
              label="Tags"
              allLabel="All Tags"
              countLabel="Tags"
              options={tagOptions}
              selected={activeTags}
              onChange={setSelectedTags}
            />
          </div>
        </div>
      </div>

      {isBulkEditing && (
        <div className={detailOpen ? 'hidden lg:block' : ''}>
          <BulkEditBar
            count={checkedShown.length}
            shownCount={filteredSubscriptions.length}
            tags={tags}
            onSelectAll={() => setCheckedIds(new Set(filteredSubscriptions.map(sub => sub.id)))}
            onClear={() => setCheckedIds(new Set())}
            onApply={handleBulkApply}
          />
        </div>
      )}

      {/* Main Content */}
      {subscriptions.length === 0 ? (
        <div className="card text-center py-12">
          <Plus className="w-16 h-16 text-gray-400 mx-auto mb-4" />
          <h3 className="text-xl font-semibold text-gray-900 mb-2">No channels yet</h3>
          <p className="text-gray-600 mb-4">
            Click "Sync Videos" to fetch your subscriptions
          </p>
          <button onClick={startSync} disabled={syncing} className="btn btn-primary">
            Sync Videos
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Channel List */}
          <div className={`lg:col-span-1 ${detailOpen ? 'hidden lg:block' : ''}`}>
            <ChannelList
              subscriptions={filteredSubscriptions}
              selectedId={selectedSubscription?.id}
              onSelect={handleSelect}
              checkedIds={checkedIds}
              onToggle={handleToggle}
            />
          </div>

          {/* Channel Config */}
          <div className={`min-w-0 lg:col-span-2 ${detailOpen ? '' : 'hidden lg:block'}`}>
            <button
              onClick={() => setDetailOpen(false)}
              className="lg:hidden inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 mb-4"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>All channels</span>
            </button>
            {selectedSubscription ? (
              <ChannelConfig
                key={`${selectedSubscription.id}-${bulkEditCount}`}
                subscription={selectedSubscription}
                onUpdate={handleUpdateSubscription}
                onDelete={handleDeleteSubscription}
                onAddKeyword={handleAddKeyword}
                onDeleteKeyword={handleDeleteKeyword}
                showToast={showToast}
              />
            ) : (
              <div className="card text-center py-12">
                <p className="text-gray-600">Select a channel to configure</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

