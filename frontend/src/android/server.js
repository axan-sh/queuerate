import { parseDurationSeconds } from '../utils/videoUtils.js'
import { BackupError, buildBackup, readBackupFile, restoreBackup } from './backup.js'
import { effectivePriority, isShort } from './scoring.js'
import { createStore, fromDb, placeholders, toDb } from './store.js'
import { createSync } from './sync.js'
import { createYouTube } from './youtube.js'

const DAY = 24 * 60 * 60 * 1000
const PRIORITIES = ['must_watch', 'good_watch', 'normal', 'low']
const STATUS_VALUES = { not_watched: 0, watched: 1, not_interested: 2 }
const INACTIVE_AFTER = 90 * DAY
const WATCH_HISTORY_NEEDED = 30 * DAY
const UNWATCHED_MIN_VIDEOS = 10

/** An error in the shape the pages know from the server */
class ApiError extends Error {
  constructor(status, detail) {
    super(detail)
    this.response = { status, data: { detail } }
  }
}
const notFound = (what) => new ApiError(404, `${what} not found`)

/** "all" and an empty value mean no filter */
const split = (value) => {
  const parts = String(value ?? '').split(',').map(part => part.trim()).filter(Boolean)
  return parts.includes('all') ? [] : parts
}

const HAS_DURATION = "v.duration IS NOT NULL AND v.duration NOT LIKE 'P0%' AND v.duration NOT LIKE 'PT0%'"

/**
 * Answers the requests that the pages send to the server in the computer version, from the
 * database on the phone. See store.js, youtube.js and native.js for `db`, `http`, `auth` and `state`.
 */
export function createServer({ db, http, auth, state, sleep, now = () => new Date() }) {
  const store = createStore(db)
  const youtube = createYouTube({ http, auth, sleep })
  const sync = createSync({ store, youtube, state, now })

  const accountResponse = ({ id, email, display_name, google_id, created_at }) =>
    ({ id, email, display_name, google_id, created_at })
  const tagResponse = (tag) => ({ ...tag, user_id: 1 })

  const subscriptionResponse = (channel) => ({
    id: channel.id,
    user_id: 1,
    channel_id: channel.id,
    priority: channel.priority,
    include_keywords: Boolean(channel.include_keywords),
    mute_shorts: Boolean(channel.mute_shorts),
    is_active: Boolean(channel.is_active),
    channel: {
      id: channel.id,
      yt_channel_id: channel.yt_channel_id,
      title: channel.title,
      description: channel.description,
      thumbnail_url: channel.thumbnail_url,
      last_synced: channel.last_synced,
      last_published_at: channel.last_published_at,
      created_at: channel.created_at,
    },
    tags: channel.tags.map(tagResponse),
    keywords: channel.keywords,
    created_at: channel.created_at,
    updated_at: channel.updated_at,
  })

  const videoResponse = (video, channel) => ({
    id: video.id,
    user_id: 1,
    video_id: video.id,
    status: video.status,
    created_at: video.created_at,
    updated_at: video.updated_at,
    subscription_id: channel.id,
    channel_priority: effectivePriority(channel, video.title),
    tags: channel.tags.map(tagResponse),
    video: {
      id: video.id,
      yt_video_id: video.yt_video_id,
      title: video.title,
      published_at: video.published_at,
      thumbnail_url: video.thumbnail_url,
      duration: video.duration,
      dimension: video.dimension,
      channel: {
        id: channel.id, yt_channel_id: channel.yt_channel_id, title: channel.title, thumbnail_url: channel.thumbnail_url,
      },
    },
  })

  const getChannel = (id) => {
    const [channel] = store.channels('id = ?', [Number(id)])
    if (!channel) throw notFound('Subscription')
    return channel
  }
  const getTag = (id) => {
    const tag = store.get('SELECT * FROM tags WHERE id = ?', [Number(id)])
    if (!tag) throw notFound('Tag')
    return tag
  }

  /** Convert a date filter in the user's timezone to a UTC range */
  function dateRange(date, timezoneOffset) {
    const offset = Number(timezoneOffset || 0) * 60_000
    const today = Date.parse(new Date(now().getTime() + offset).toISOString().slice(0, 10))
    let first = today
    let last = today
    if (date === 'yesterday') first = last = today - DAY
    else if (date === 'last_7_days') first = today - 6 * DAY
    else if (date !== 'today') {
      first = last = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date) : NaN
      if (Number.isNaN(first)) throw new ApiError(400, 'Invalid date format. Use YYYY-MM-DD')
    }
    return [toDb(new Date(first - offset)), toDb(new Date(last + DAY - 1000 - offset))]
  }

  function getVideos({ filter, date, timezone_offset, watched = 'all', tags, limit = 100, shorts_only, search }) {
    const where = [HAS_DURATION]
    const args = []
    if (date) {
      where.push('v.published_at BETWEEN ? AND ?')
      args.push(...dateRange(date, timezone_offset))
    }
    const statuses = split(watched).map(name => STATUS_VALUES[name]).filter(value => value !== undefined)
    if (statuses.length) {
      where.push(`v.status IN (${placeholders(statuses)})`)
      args.push(...statuses)
    }
    // Every word must be in the title or the channel name
    for (const word of (search || '').split(/\s+/).filter(Boolean)) {
      const pattern = `%${word.replace(/[\\%_]/g, '\\$&')}%`
      where.push("(v.title LIKE ? ESCAPE '\\' OR c.title LIKE ? ESCAPE '\\')")
      args.push(pattern, pattern)
    }

    let priorities = split(filter)
    const onlyShorts = shorts_only === true || shorts_only === 'true' || priorities.includes('shorts')
    if (onlyShorts) priorities = [] // Shorts are not prioritized
    if (priorities.includes('normal')) priorities.push('low')
    const tagIds = split(tags).map(Number)
    const channels = new Map(store.channels().map(channel => [channel.id, channel]))

    const result = []
    for (const video of store.all(
      `SELECT v.* FROM videos v JOIN channels c ON c.id = v.channel_id
       WHERE ${where.join(' AND ')} ORDER BY v.published_at DESC, v.id DESC`, args)) {
      const channel = channels.get(video.channel_id)
      if (isShort(video.duration, video.dimension) !== onlyShorts) continue
      if (onlyShorts && channel.mute_shorts) continue
      if (tagIds.length && !channel.tags.some(tag => tagIds.includes(tag.id))) continue
      const item = videoResponse(video, channel)
      if (priorities.length && !priorities.includes(item.channel_priority)) continue
      result.push(item)
      if (result.length >= Number(limit)) break
    }
    return result
  }

  /** Channels that stopped publishing, and channels that are never watched */
  function getCleanup() {
    const channels = store.channels('is_active = 1')
    const describe = (channel, extra) => ({
      subscription_id: channel.id,
      title: channel.title,
      thumbnail_url: channel.thumbnail_url,
      yt_channel_id: channel.yt_channel_id,
      priority: channel.priority,
      ...extra,
    })
    const inactiveBefore = toDb(new Date(now() - INACTIVE_AFTER))
    const checked = channels.filter(channel => channel.uploads_checked_at)
    const inactive = checked
      .filter(channel => !channel.last_published_at || channel.last_published_at < inactiveBefore)
      .map(channel => describe(channel, { last_published_at: channel.last_published_at }))
      .sort((a, b) => (a.last_published_at || '').localeCompare(b.last_published_at || ''))

    // "Never watched" needs a month of history, or every channel would look unwatched
    const historyStart = store.get('SELECT MIN(updated_at) AS value FROM videos WHERE status = 1').value
    const availableFrom = historyStart ? new Date(fromDb(historyStart).getTime() + WATCH_HISTORY_NEEDED) : null
    let neverWatched = []
    if (availableFrom && availableFrom <= now()) {
      const muted = new Set(channels.filter(channel => channel.mute_shorts).map(channel => channel.id))
      const watched = new Set()
      const shown = new Map()
      for (const video of store.all(
        `SELECT channel_id, duration, dimension, status FROM videos v WHERE created_at >= ? AND ${HAS_DURATION}`, [historyStart]
      )) {
        if (video.status === 1) watched.add(video.channel_id)
        if (!muted.has(video.channel_id) || !isShort(video.duration, video.dimension)) {
          shown.set(video.channel_id, (shown.get(video.channel_id) || 0) + 1)
        }
      }
      neverWatched = channels
        .filter(channel => ['normal', 'low'].includes(channel.priority) && !watched.has(channel.id)
          && (shown.get(channel.id) || 0) >= UNWATCHED_MIN_VIDEOS)
        .map(channel => describe(channel, { video_count: shown.get(channel.id) }))
        .sort((a, b) => b.video_count - a.video_count)
    }
    return {
      inactive,
      never_watched: neverWatched,
      never_watched_available_from: availableFrom && toDb(availableFrom),
      unchecked_channels: channels.length - checked.length,
    }
  }

  function getStats() {
    const account = store.account()
    const priorities = new Map(store.all('SELECT id, priority FROM channels').map(row => [row.id, row.priority]))
    const byPriority = Object.fromEntries(PRIORITIES.map(name => [name, 0]))
    for (const priority of priorities.values()) byPriority[priority]++

    const weekAgo = toDb(new Date(now() - 7 * DAY))
    const videos = { total: 0, published_last_7_days: 0, shorts_last_7_days: 0 }
    const groups = Object.fromEntries(['must_watch', 'good_watch'].map(
      name => [name, { viewed: 0, total: 0, watchedSeconds: 0, totalSeconds: 0 }]))
    for (const video of store.all('SELECT channel_id, published_at, duration, dimension, status FROM videos')) {
      const seconds = parseDurationSeconds(video.duration)
      if (!seconds) continue // Scheduled/deleted video
      videos.total++
      const isRecent = (video.published_at || '') >= weekAgo
      if (isShort(video.duration, video.dimension)) {
        if (isRecent) videos.shorts_last_7_days++
        continue
      }
      if (isRecent) videos.published_last_7_days++
      const group = groups[priorities.get(video.channel_id)]
      if (!group) continue
      const isWatched = video.status === 1
      if (isRecent) group.total++
      if (isRecent && isWatched) group.viewed++
      group.totalSeconds += seconds
      if (isWatched) group.watchedSeconds += seconds
    }
    const hours = (seconds) => Math.round(seconds / 360) / 10
    const summarize = (group) => ({
      last_7_days: { viewed: group.viewed, total: group.total },
      video_time: { watched_hours: hours(group.watchedSeconds), total_hours: hours(group.totalSeconds) },
    })
    return {
      user: { email: account.email, display_name: account.display_name, created_at: account.created_at },
      channels: { total: priorities.size, by_priority: byPriority },
      videos,
      must_watch: summarize(groups.must_watch),
      good_watch: summarize(groups.good_watch),
    }
  }

  function settingsChanges(data) {
    const changes = {}
    if (data.priority !== undefined && data.priority !== null) {
      if (!PRIORITIES.includes(data.priority)) throw new ApiError(422, 'Unknown priority')
      changes.priority = data.priority
    }
    for (const field of ['include_keywords', 'mute_shorts', 'is_active']) {
      if (typeof data[field] === 'boolean') changes[field] = data[field] ? 1 : 0
    }
    return changes
  }

  function updateChannels(ids, data) {
    const changes = { ...settingsChanges(data), updated_at: toDb(now()) }
    const fields = Object.keys(changes).map(field => `${field} = ?`).join(', ')
    return ids.map(id => [`UPDATE channels SET ${fields} WHERE id = ?`, [...Object.values(changes), id]])
  }

  async function login() {
    let user
    try {
      await auth.getToken({ interactive: true })
      user = await youtube.getUser()
    } catch (error) {
      console.error('Login failed:', error)
      throw new ApiError(400, error.needsLogin ? error.message : 'Could not log in with Google. Check your connection and try again.')
    }
    const account = store.account()
    if (account && account.google_id !== user.id) {
      await auth.forget?.()
      throw new ApiError(403, `This app holds the data of ${account.email}. To use another account, clear the app's data in the Android settings first.`)
    }
    const name = user.name || user.email.split('@')[0]
    store.batch([
      ['INSERT OR IGNORE INTO account (id, email, display_name, google_id, created_at) VALUES (1, ?, ?, ?, ?)',
        [user.email, name, user.id, toDb(now())]],
      ['UPDATE account SET email = ?, display_name = ?, logged_in = 1 WHERE id = 1', [user.email, name]],
    ])
    return accountResponse(store.account())
  }

  const cleanName = (value) => {
    const name = typeof value === 'string' ? value : ''
    if (!name || name.length > 100) throw new ApiError(422, 'The name must have 1 to 100 characters')
    return name
  }

  // [method, path, handler(path parameters, body, query)]
  const ID = '(\\d+)'
  const routes = [
    ['GET', '/auth/me', () => accountResponse(store.account())],
    ['POST', '/auth/login', login],
    ['POST', '/auth/logout', async () => {
      store.run('UPDATE account SET logged_in = 0')
      await auth.forget?.()
      return { message: 'Logged out successfully' }
    }],

    ['GET', '/api/subscriptions', () => store.channels().map(subscriptionResponse)],
    ['GET', '/api/subscriptions/cleanup', getCleanup],
    ['PUT', '/api/subscriptions/bulk', (_, data) => {
      const ids = data.subscription_ids.map(Number)
      const statements = updateChannels(ids, data)
      for (const id of ids) {
        for (const tagId of data.remove_tag_ids || []) {
          statements.push(['DELETE FROM channel_tags WHERE channel_id = ? AND tag_id = ?', [id, tagId]])
        }
        for (const tagId of data.add_tag_ids || []) {
          statements.push(['INSERT OR IGNORE INTO channel_tags SELECT c.id, t.id FROM channels c, tags t WHERE c.id = ? AND t.id = ?', [id, tagId]])
        }
      }
      store.batch(statements)
      const changed = new Set(ids)
      return store.channels().filter(channel => changed.has(channel.id)).map(subscriptionResponse)
    }],
    ['POST', '/api/subscriptions/keywords', (_, data) => {
      const channel = getChannel(data.subscription_id)
      const keyword = String(data.keyword || '').trim().toLowerCase()
      const priority = data.priority || 'must_watch'
      if (!keyword || keyword.length > 200 || !PRIORITIES.slice(0, 2).includes(priority)) throw new ApiError(422, 'Invalid keyword')
      store.run('INSERT OR IGNORE INTO keywords (channel_id, keyword, priority, created_at) VALUES (?, ?, ?, ?)',
        [channel.id, keyword, priority, toDb(now())])
      return store.get('SELECT id, keyword, priority, created_at FROM keywords WHERE channel_id = ? AND keyword = ? AND priority = ?',
        [channel.id, keyword, priority])
    }],
    ['DELETE', `/api/subscriptions/keywords/${ID}`, ([id]) => {
      if (!store.run('DELETE FROM keywords WHERE id = ?', [Number(id)])) throw notFound('Keyword')
      return { message: 'Keyword deleted successfully' }
    }],
    ['GET', `/api/subscriptions/${ID}`, ([id]) => subscriptionResponse(getChannel(id))],
    ['PUT', `/api/subscriptions/${ID}`, ([id], data) => {
      const channel = getChannel(id)
      const statements = updateChannels([channel.id], data)
      if (Array.isArray(data.tag_ids)) {
        statements.push(['DELETE FROM channel_tags WHERE channel_id = ?', [channel.id]])
        for (const tagId of data.tag_ids) {
          statements.push(['INSERT OR IGNORE INTO channel_tags SELECT ?, id FROM tags WHERE id = ?', [channel.id, tagId]])
        }
      }
      store.batch(statements)
      return subscriptionResponse(getChannel(id))
    }],
    ['DELETE', `/api/subscriptions/${ID}`, async ([id]) => {
      const channel = getChannel(id)
      try {
        await youtube.unsubscribe(channel.yt_channel_id)
      } catch (error) {
        console.error('Could not unsubscribe:', error)
        // Hiding it here would not last: the next sync would add it back
        throw new ApiError(502, 'YouTube did not accept the request. Please try again later.')
      }
      store.run('UPDATE channels SET is_active = 0 WHERE id = ?', [channel.id])
      return { message: 'Unsubscribed successfully' }
    }],
    ['GET', `/api/subscriptions/${ID}/videos`, ([id], _, { limit = 3 }) => {
      const channel = getChannel(id)
      return store.all(
        `SELECT * FROM videos v WHERE channel_id = ? AND ${HAS_DURATION} ORDER BY published_at DESC, id DESC LIMIT ?`,
        [channel.id, Number(limit)]
      ).map(video => videoResponse(video, channel))
    }],

    ['GET', '/api/videos', (_, __, query) => getVideos(query)],
    ['POST', `/api/videos/${ID}/status`, ([id], _, { status }) => {
      if (![0, 1, 2].includes(Number(status))) throw new ApiError(422, 'Unknown status')
      if (!store.run('UPDATE videos SET status = ?, updated_at = ? WHERE id = ?', [Number(status), toDb(now()), Number(id)])) {
        throw new ApiError(404, 'Video not found in your watch list')
      }
      return { message: 'Video status updated successfully' }
    }],

    ['GET', '/api/tags', () => store.tags().map(tagResponse)],
    ['POST', '/api/tags', (_, data) => {
      const name = cleanName(data.name)
      store.run('INSERT OR IGNORE INTO tags (name, color, created_at) VALUES (?, ?, ?)', [name, data.color || 'gray', toDb(now())])
      return tagResponse(store.get('SELECT * FROM tags WHERE name = ?', [name]))
    }],
    ['PUT', `/api/tags/${ID}`, ([id], data) => {
      const tag = getTag(id)
      const name = cleanName(data.name)
      if (store.get('SELECT id FROM tags WHERE name = ? AND id != ?', [name, tag.id])) {
        throw new ApiError(409, 'A tag with this name already exists')
      }
      store.run('UPDATE tags SET name = ?, color = ? WHERE id = ?', [name, data.color || 'gray', tag.id])
      return tagResponse(getTag(id))
    }],
    ['DELETE', `/api/tags/${ID}`, ([id]) => {
      store.run('DELETE FROM tags WHERE id = ?', [getTag(id).id])
      return { message: 'Tag deleted successfully' }
    }],
    ['GET', `/api/tags/${ID}/channels`, ([id]) => {
      const tag = getTag(id)
      return store.channels('id IN (SELECT channel_id FROM channel_tags WHERE tag_id = ?)', [tag.id]).map(channel => ({
        subscription_id: channel.id,
        channel_title: channel.title,
        channel_thumbnail: channel.thumbnail_url,
        yt_channel_id: channel.yt_channel_id,
        priority: channel.priority,
      }))
    }],
    ['DELETE', `/api/tags/${ID}/channels/${ID}`, ([tagId, channelId]) => {
      if (!store.run('DELETE FROM channel_tags WHERE tag_id = ? AND channel_id = ?', [Number(tagId), Number(channelId)])) {
        throw new ApiError(404, 'Tag is not assigned to this channel')
      }
      return { message: 'Tag removed from channel successfully' }
    }],

    ['POST', '/api/sync/all', () => {
      const started = Boolean(sync.start())
      return { message: started ? 'Sync started in background' : 'A sync is already running', started }
    }],
    ['GET', '/api/sync/status', () => ({ ...state.get(), last_sync: sync.lastSync() })],

    ['GET', '/api/settings/stats', getStats],
    ['GET', '/api/settings/backup', () => JSON.stringify(buildBackup(store, now()))],
    ['GET', '/api/settings/backups', () => ({ enabled: false })],
    ['POST', '/api/settings/restore', async (_, form) => {
      try {
        const restored = restoreBackup(store, await readBackupFile(form.get('file')), now())
        return { message: 'Backup restored successfully', restored }
      } catch (error) {
        if (error instanceof BackupError) throw new ApiError(error.status, error.message)
        console.error('Restore failed:', error)
        throw new ApiError(500, 'Failed to restore the backup. Nothing was restored.')
      }
    }],
  ].map(([method, path, handler]) => [method, new RegExp(`^${path}$`), handler])

  return {
    sync,

    /** Answer a request like axios: resolves with { data }, or rejects with an error that has a `response` */
    async request(method, path, { params = {}, data } = {}) {
      for (const [routeMethod, pattern, handler] of routes) {
        const match = routeMethod === method && pattern.exec(path)
        if (!match) continue
        if (path !== '/auth/login' && !store.account()?.logged_in) throw new ApiError(401, 'Please log in')
        const query = Object.fromEntries(Object.entries(params || {}).filter(([, value]) => value !== undefined && value !== null))
        return { data: await handler(match.slice(1), data, query) }
      }
      throw new ApiError(404, 'Not found')
    },
  }
}
