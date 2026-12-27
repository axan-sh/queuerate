import { parseDurationSeconds } from '../utils/videoUtils.js'

// YouTube's limit is 3 minutes. Reported durations can be off by a second.
const SHORT_MAX_SECONDS = 181

/**
 * A Short is a square or vertical video of up to 3 minutes, as defined by YouTube.
 * Without "WIDTHxHEIGHT" dimensions only the duration is checked.
 */
export function isShort(duration, dimension) {
  const seconds = parseDurationSeconds(duration)
  if (seconds === 0 || seconds > SHORT_MAX_SECONDS) return false
  const size = /^(\d+)x(\d+)$/.exec(dimension || '')
  return size ? Number(size[2]) >= Number(size[1]) : true
}

/** Channel priority, boosted when the title contains a must-watch or good-watch keyword */
export function effectivePriority(channel, title) {
  const priority = channel.priority || 'normal'
  const text = (title || '').toLowerCase()
  const matches = (level) => channel.include_keywords && channel.keywords.some(
    k => k.priority === level && k.keyword.trim() && text.includes(k.keyword.trim().toLowerCase()))

  if (priority === 'must_watch' || matches('must_watch')) return 'must_watch'
  if (priority === 'good_watch' || matches('good_watch')) return 'good_watch'
  return priority
}
