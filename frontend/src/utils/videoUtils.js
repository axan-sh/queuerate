/** Parse an ISO 8601 duration (PT1H15M30S) to seconds */
export const parseDurationSeconds = (duration) => {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(duration || '')
  if (!match) return 0
  const [days, hours, minutes, seconds] = match.slice(1).map(part => Number(part || 0))
  return days * 86400 + hours * 3600 + minutes * 60 + seconds
}

export const parseDurationMinutes = (duration) => Math.round(parseDurationSeconds(duration) / 60)

/** Format an ISO 8601 duration as H:MM:SS or M:SS */
export const formatDuration = (duration) => {
  const total = parseDurationSeconds(duration)
  const pad = (n) => String(n).padStart(2, '0')
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`
}

const dateFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
})

const dayFormatter = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

/** The API sends UTC without a timezone suffix */
const parseTimestamp = (value) => {
  const hasTimezone = /(Z|[+-]\d{2}:?\d{2})$/.test(value)
  return new Date(hasTimezone ? value : `${value}Z`)
}

/** Format an API timestamp in local time, e.g. "Nov 10, 2:30 PM" */
export const formatPublishedDate = (value) => value ? dateFormatter.format(parseTimestamp(value)) : ''

/** Format an API timestamp as a local date, e.g. "Nov 10, 2026" */
export const formatDay = (value) => value ? dayFormatter.format(parseTimestamp(value)) : ''

const publishedTime = (item) => new Date(item.video.published_at || 0).getTime()
const byText = (getText) => (a, b) => (getText(a) || '').localeCompare(getText(b) || '', undefined, { sensitivity: 'base' })
const byNumber = (getNumber) => (a, b) => getNumber(a) - getNumber(b)
const videoSeconds = (item) => parseDurationSeconds(item.video.duration)

export const SORT_OPTIONS = [
  { value: 'published_time_newest', label: 'Published Time (Newest First)', compare: byNumber(item => -publishedTime(item)) },
  { value: 'published_time_oldest', label: 'Published Time (Oldest First)', compare: byNumber(publishedTime) },
  { value: 'duration_shortest', label: 'Duration (Shortest First)', compare: byNumber(videoSeconds) },
  { value: 'duration_longest', label: 'Duration (Longest First)', compare: byNumber(item => -videoSeconds(item)) },
  { value: 'channel_name', label: 'Channel Name (A-Z)', compare: byText(item => item.video.channel.title) },
  { value: 'video_name', label: 'Video Name (A-Z)', compare: byText(item => item.video.title) },
]

export const sortVideos = (items, sortBy) => {
  const option = SORT_OPTIONS.find(o => o.value === sortBy) || SORT_OPTIONS[0]
  return [...items].sort(option.compare)
}
