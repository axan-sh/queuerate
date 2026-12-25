import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { Calendar, ChevronDown, Clock, Play, Search, X } from 'lucide-react'
import { useStickyState } from '../hooks/useStickyState'
import { useSync } from '../hooks/useSync'
import { useToast, ToastContainer } from '../hooks/useToast'
import { useVideoStatus } from '../hooks/useVideoStatus'
import { api } from '../api'
import VideoCard from '../components/VideoCard'
import DateFilter from '../components/DateFilter'
import DurationSlider from '../components/DurationSlider'
import LoadingSpinner from '../components/LoadingSpinner'
import MultiSelectDropdown from '../components/MultiSelectDropdown'
import Pagination from '../components/Pagination'
import SyncButton from '../components/SyncButton'
import { getTagClasses, getTagOptions, matchesTags, TAG_COLORS, getUniqueTagColors } from '../utils/tagUtils'
import { parseDurationMinutes, sortVideos, SORT_OPTIONS } from '../utils/videoUtils'

const PAGE_SIZE = 50
const SEARCH_DELAY = 300 // ms after the last key press

const PRIORITY_OPTIONS = [
  { value: 'all', label: 'All', color: 'gray' },
  { value: 'must_watch', label: 'Must Watch', color: 'red' },
  { value: 'good_watch', label: 'Good Watch', color: 'orange' },
  { value: 'normal', label: 'Normal', color: 'blue' },
]

const STATUS_OPTIONS = [
  { value: 'all', label: 'All', color: 'gray' },
  { value: 'watched', label: 'Watched', color: 'green', status: 1 },
  { value: 'not_watched', label: 'Not Watched', color: 'yellow', status: 0 },
  { value: 'not_interested', label: 'Not Interested', color: 'red', status: 2 },
]

/** Toggle a value in a selection where 'all' means no filter */
const toggleWithAll = (value) => (prev) => {
  if (value === 'all') return ['all']
  const next = prev.includes(value)
    ? prev.filter(v => v !== value)
    : [...prev.filter(v => v !== 'all'), value]
  return next.length === 0 ? ['all'] : next
}

const tagIdsOf = (item) => (item.tags || []).map(tag => tag.id)

function ButtonFilter({ label, options, selected, onToggle }) {
  return (
    <div>
      <span className="block text-sm font-medium text-gray-700 mb-2">{label}:</span>
      <div className="flex flex-wrap gap-2">
        {options.map(option => (
          <button
            key={option.value}
            onClick={() => onToggle(option.value)}
            aria-pressed={selected.includes(option.value)}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${getTagClasses(option.color, selected.includes(option.value))}`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  )
}

export default function DashboardPage() {
  const [activeTab, setActiveTab] = useStickyState('videos', 'dashboard_activeTab') // 'videos' or 'shorts'
  const [items, setItems] = useState([]) // Everything the server returned for this tab and date
  const [loading, setLoading] = useState(true)
  const [selectedPriorities, setSelectedPriorities] = useStickyState(['all'], 'dashboard_priorities')
  const [selectedDate, setSelectedDate] = useStickyState('today', 'dashboard_date')
  const [selectedWatchedStatuses, setSelectedWatchedStatuses] = useStickyState(['all'], 'dashboard_watched')
  const [selectedTags, setSelectedTags] = useStickyState([], 'dashboard_tags_v2')
  const [selectedColors, setSelectedColors] = useStickyState([], 'dashboard_colors')
  const [availableTags, setAvailableTags] = useState([])
  const [durationRange, setDurationRange] = useState(null) // [min, max] in minutes, null = no filter
  const [sortBy, setSortBy] = useStickyState('published_time_newest', 'dashboard_sortBy')
  const [videosPage, setVideosPage] = useStickyState(1, 'dashboard_page')
  const [shortsPage, setShortsPage] = useStickyState(1, 'dashboard_shortsPage')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('') // What was last searched for
  const [filtersOpen, setFiltersOpen] = useState(false) // Only matters on small screens
  const { showToast, hideToast, toast } = useToast()
  const requestRef = useRef(null)

  const isShorts = activeTab === 'shorts'
  const noun = isShorts ? 'short' : 'video'
  const [page, setPage] = isShorts ? [shortsPage, setShortsPage] : [videosPage, setVideosPage]

  useEffect(() => {
    api.get('/api/tags').then(res => setAvailableTags(res.data)).catch(console.error)
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), SEARCH_DELAY)
    return () => clearTimeout(timer)
  }, [searchInput])

  // Date, search and tab are filtered on the server, everything else in the browser
  const fetchItems = useCallback(async () => {
    requestRef.current?.abort() // A slower earlier request must not replace newer results
    const controller = new AbortController()
    requestRef.current = controller
    setLoading(true)
    try {
      const response = await api.get('/api/videos', {
        params: {
          limit: 10000,
          shorts_only: isShorts,
          // A search covers all dates
          ...(search ? { search } : { date: selectedDate || undefined }),
          timezone_offset: -new Date().getTimezoneOffset(),
        },
        signal: controller.signal,
      })
      setItems(response.data)
      setLoading(false)
    } catch (error) {
      if (controller.signal.aborted) return
      console.error('Failed to fetch videos:', error)
      showToast('Failed to load videos', 'error')
      setItems([])
      setLoading(false)
    }
  }, [isShorts, selectedDate, search, showToast])

  useEffect(() => {
    fetchItems()
    return () => requestRef.current?.abort()
  }, [fetchItems])

  const { syncing, progress, startSync } = useSync((status) => {
    if (status.status === 'failed') {
      showToast(status.error || 'Sync failed', 'error', 6000)
    } else {
      showToast('Sync completed', 'success')
    }
    fetchItems()
  })

  const tagOptions = useMemo(() => getTagOptions(availableTags), [availableTags])

  const colorOptions = useMemo(() => getUniqueTagColors(availableTags).map(color => ({
    value: color,
    label: color.charAt(0).toUpperCase() + color.slice(1),
    dotClass: TAG_COLORS[color].dot,
  })), [availableTags])

  // The saved selection can contain tags and colors that no longer exist
  const activeTags = useMemo(
    () => selectedTags.filter(value => tagOptions.some(o => o.value === value)), [selectedTags, tagOptions])
  const activeColors = useMemo(
    () => selectedColors.filter(value => colorOptions.some(o => o.value === value)), [selectedColors, colorOptions])

  // All filters except duration, whose range depends on this result
  const filteredItems = useMemo(() => {
    const filters = []

    if (!isShorts && !selectedPriorities.includes('all')) {
      filters.push(item => {
        const priority = item.channel_priority === 'low' ? 'normal' : item.channel_priority || 'normal'
        return selectedPriorities.includes(priority)
      })
    }
    if (!isShorts && !selectedWatchedStatuses.includes('all')) {
      const statuses = STATUS_OPTIONS.filter(o => selectedWatchedStatuses.includes(o.value)).map(o => o.status)
      filters.push(item => statuses.includes(item.status))
    }
    if (activeTags.length > 0 && activeTags.length < tagOptions.length) {
      filters.push(item => matchesTags(item.tags, activeTags))
    }
    if (activeColors.length > 0 && activeColors.length < colorOptions.length) {
      const tags = new Set(
        availableTags.filter(tag => activeColors.includes(tag.color || 'gray')).map(tag => tag.id))
      filters.push(item => tagIdsOf(item).some(id => tags.has(id)))
    }

    return items.filter(item => filters.every(matches => matches(item)))
  }, [items, isShorts, selectedPriorities, selectedWatchedStatuses, activeTags, tagOptions, activeColors, colorOptions, availableTags])

  const durationBounds = useMemo(() => {
    let min = Infinity
    let max = -Infinity
    for (const item of filteredItems) {
      const minutes = parseDurationMinutes(item.video.duration)
      min = Math.min(min, minutes)
      max = Math.max(max, minutes)
    }
    return max > min ? { min, max } : null
  }, [filteredItems])

  // The chosen range, limited to what is available
  const sliderValue = useMemo(() => {
    if (!durationBounds) return null
    const { min, max } = durationBounds
    if (!durationRange) return [min, max]
    const low = Math.min(Math.max(durationRange[0], min), max - 1)
    return [low, Math.max(Math.min(durationRange[1], max), low + 1)]
  }, [durationBounds, durationRange])

  const handleDurationChange = ([low, high]) => {
    const isFullRange = low === durationBounds.min && high === durationBounds.max
    setDurationRange(isFullRange ? null : [low, high])
  }

  const visibleItems = useMemo(() => {
    const inRange = isShorts || !durationRange || !sliderValue
      ? filteredItems
      : filteredItems.filter(item => {
        const minutes = parseDurationMinutes(item.video.duration)
        return minutes >= sliderValue[0] && minutes <= sliderValue[1]
      })
    return sortVideos(inRange, sortBy)
  }, [filteredItems, isShorts, durationRange, sliderValue, sortBy])

  // Go back to page 1 when a filter changes, but not when the page is opened
  const filterKey = JSON.stringify([
    selectedDate, search, selectedPriorities, selectedWatchedStatuses, selectedTags, selectedColors, durationRange, sortBy,
  ])
  const previousFilterKey = useRef(filterKey)
  useEffect(() => {
    if (previousFilterKey.current === filterKey) return
    previousFilterKey.current = filterKey
    setVideosPage(1)
    setShortsPage(1)
  }, [filterKey, setVideosPage, setShortsPage])

  const totalPages = Math.max(1, Math.ceil(visibleItems.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const pageItems = visibleItems.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)

  const handlePageChange = (newPage) => {
    setPage(newPage)
    window.scrollTo({ top: 0 })
  }

  const handleTabChange = (tab) => {
    if (tab === activeTab) return
    setItems([])
    setLoading(true)
    setActiveTab(tab)
  }

  const handleDateChange = (date) => {
    setDurationRange(null)
    setSelectedDate(date)
  }

  const { changeStatus, handleWatch } = useVideoStatus(setItems, showToast)

  const handleMuteShorts = useCallback(async (item) => {
    const url = `/api/subscriptions/${item.subscription_id}`
    const title = item.video.channel.title
    try {
      await api.put(url, { mute_shorts: true })
      setItems(prev => prev.filter(other => other.subscription_id !== item.subscription_id))
      showToast(`Muted Shorts from ${title}`, 'success', 8000, {
        label: 'Undo',
        onClick: async () => {
          try {
            await api.put(url, { mute_shorts: false })
            fetchItems()
          } catch (error) {
            console.error('Failed to unmute Shorts:', error)
            showToast('Failed to undo', 'error')
          }
        },
      })
    } catch (error) {
      console.error('Failed to mute Shorts:', error)
      showToast('Failed to mute Shorts', 'error')
    }
  }, [fetchItems, showToast])

  const handleWatchAsPlaylist = () => {
    const videoIds = pageItems.map(item => item.video.yt_video_id)
    window.open(`https://www.youtube.com/watch_videos?video_ids=${videoIds.join(',')}`, '_blank', 'noopener,noreferrer')
  }

  return (
    <div>
      <ToastContainer toast={toast} onClose={hideToast} />

      {/* Tabs */}
      <div className="flex space-x-1 mb-6 border-b border-gray-200">
        {[['videos', 'Videos'], ['shorts', 'Shorts']].map(([tab, label]) => (
          <button
            key={tab}
            onClick={() => handleTabChange(tab)}
            className={`px-6 py-3 font-medium transition-colors ${
              activeTab === tab
                ? 'text-primary-600 border-b-2 border-primary-600'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Header */}
      <div className="flex flex-wrap justify-between items-center gap-4 mb-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">
            {isShorts ? 'Shorts' : 'Your Watch List'}
          </h1>
          <p className="text-gray-600 mt-1">
            {visibleItems.length} {noun}{visibleItems.length !== 1 ? 's' : ''}
            {visibleItems.length !== items.length && ` (of ${items.length} total)`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={handleWatchAsPlaylist}
            disabled={pageItems.length === 0}
            className="btn btn-secondary flex items-center space-x-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Play className="w-5 h-5" />
            <span>Watch as Playlist</span>
          </button>
          <SyncButton syncing={syncing} progress={progress} onClick={startSync} />
        </div>
      </div>

      {/* Search */}
      <div className="mb-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" />
          <input
            type="text"
            aria-label="Search videos"
            placeholder={`Search all ${noun}s by title or channel...`}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="input pl-10 pr-10"
          />
          {searchInput && (
            <button
              onClick={() => { setSearchInput(''); setSearch('') }}
              aria-label="Clear search"
              className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
        {search && <p className="text-sm text-gray-600 mt-2">Searching all dates. The other filters still apply.</p>}
      </div>

      {/* Filters */}
      <button
        onClick={() => setFiltersOpen(!filtersOpen)}
        aria-expanded={filtersOpen}
        className="md:hidden btn btn-secondary w-full flex items-center justify-between mb-4"
      >
        <span>Filters and sorting</span>
        <ChevronDown className={`w-5 h-5 transition-transform ${filtersOpen ? 'rotate-180' : ''}`} />
      </button>
      <div className={`card mb-6 space-y-4 ${filtersOpen ? '' : 'hidden md:block'}`}>
        <div className={`flex items-center gap-4 flex-wrap pb-4 border-b border-gray-200 ${search ? 'hidden' : ''}`}>
          <div className="flex items-center space-x-2">
            <Calendar className="w-5 h-5 text-gray-600" />
            <span className="text-sm font-medium text-gray-700">Filter by Date:</span>
          </div>
          <DateFilter selectedDate={selectedDate} onDateChange={handleDateChange} />
        </div>

        {!isShorts && (
          <>
            <ButtonFilter
              label="Priority"
              options={PRIORITY_OPTIONS}
              selected={selectedPriorities}
              onToggle={(value) => setSelectedPriorities(toggleWithAll(value))}
            />
            <ButtonFilter
              label="Watched Status"
              options={STATUS_OPTIONS}
              selected={selectedWatchedStatuses}
              onToggle={(value) => setSelectedWatchedStatuses(toggleWithAll(value))}
            />
            {durationBounds && (
              <div>
                <span className="block text-sm font-medium text-gray-700 mb-2">Duration:</span>
                <DurationSlider
                  min={durationBounds.min}
                  max={durationBounds.max}
                  value={sliderValue}
                  onChange={handleDurationChange}
                />
              </div>
            )}
          </>
        )}

        <div className="flex flex-col md:flex-row gap-4">
          <MultiSelectDropdown
            label="Tags"
            allLabel="All Tags"
            countLabel="Tags"
            options={tagOptions}
            selected={activeTags}
            onChange={setSelectedTags}
          />
          <MultiSelectDropdown
            label="Color"
            allLabel="All Colors"
            countLabel="Colors"
            options={colorOptions}
            selected={activeColors}
            onChange={setSelectedColors}
          />
          <div className="md:w-72">
            <label htmlFor="sort-by" className="block text-sm font-medium text-gray-700 mb-2">Sort By:</label>
            <select
              id="sort-by"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
            >
              {SORT_OPTIONS.map(option => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Content */}
      {loading && items.length === 0 ? (
        <LoadingSpinner message={`Loading ${noun}s...`} />
      ) : pageItems.length === 0 ? (
        <div className="card text-center py-12">
          <Clock className="w-16 h-16 text-gray-400 mx-auto mb-4" />
          <h3 className="text-xl font-semibold text-gray-900 mb-2">No {noun}s found</h3>
          <p className="text-gray-600">
            {items.length === 0 && search
              ? `Nothing in your ${noun}s matches "${search}"`
              : items.length === 0
              ? `Click "Sync Videos" to fetch your latest ${noun}s, or choose another date`
              : `Try changing the filters to see more ${noun}s`}
          </p>
        </div>
      ) : (
        <div className={loading ? 'opacity-50 transition-opacity' : ''}>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mb-6">
            {pageItems.map(item => (
              <VideoCard
                key={item.id}
                item={item}
                onStatusChange={changeStatus}
                onWatch={handleWatch}
                onMuteShorts={isShorts ? handleMuteShorts : undefined}
              />
            ))}
          </div>
          <Pagination
            page={currentPage}
            pageSize={PAGE_SIZE}
            totalItems={visibleItems.length}
            onPageChange={handlePageChange}
          />
        </div>
      )}
    </div>
  )
}
