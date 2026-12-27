import { fromDb, placeholders, toDb } from './store.js'

/** Same format as the server version (v3.0), so backups can be moved between phone and computer */
const PRIORITIES = ['must_watch', 'good_watch', 'normal', 'low']

export class BackupError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

export function buildBackup(store, now) {
  const account = store.account()
  const channels = store.channels()
  const ytIds = new Map(channels.map(channel => [channel.id, channel.yt_channel_id]))
  const videos = store.all('SELECT * FROM videos ORDER BY published_at DESC, id DESC')
  return {
    version: '3.0',
    exported_at: toDb(now),
    user: {
      email: account.email, display_name: account.display_name, google_id: account.google_id, created_at: account.created_at,
    },
    tags: store.tags().map(({ name, color }) => ({ name, color })),
    channels: channels.map(channel => ({
      yt_channel_id: channel.yt_channel_id,
      title: channel.title,
      description: channel.description,
      thumbnail_url: channel.thumbnail_url,
      uploads_playlist_id: channel.uploads_playlist_id,
      last_synced: channel.last_synced,
      channel_created_at: channel.created_at,
      priority: channel.priority,
      include_keywords: Boolean(channel.include_keywords),
      mute_shorts: Boolean(channel.mute_shorts),
      is_active: Boolean(channel.is_active),
      subscription_created_at: channel.created_at,
      keywords: channel.keywords.map(({ keyword, priority }) => ({ keyword, priority })),
      tag_names: channel.tags.map(tag => tag.name),
    })),
    videos: videos.map(video => ({
      yt_video_id: video.yt_video_id,
      channel_yt_id: ytIds.get(video.channel_id),
      title: video.title,
      description: null, // Not kept on the phone, to save space
      thumbnail_url: video.thumbnail_url,
      duration: video.duration,
      dimension: video.dimension,
      published_at: video.published_at,
      created_at: video.created_at,
    })),
    watch_list_items: videos.map(video => ({
      video_yt_id: video.yt_video_id, status: video.status, created_at: video.created_at, updated_at: video.updated_at,
    })),
  }
}

/** Read a backup file, compressed or not */
export async function readBackupFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const isGzip = bytes[0] === 0x1f && bytes[1] === 0x8b
  try {
    const stream = new Blob([bytes]).stream()
    return JSON.parse(await new Response(isGzip ? stream.pipeThrough(new DecompressionStream('gzip')) : stream).text())
  } catch {
    throw new BackupError('Invalid JSON file')
  }
}

const text = (value) => {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') throw new BackupError('Unexpected value')
  return value
}
const id = (value) => {
  if (typeof value !== 'string' || !/^[\w-]{1,64}$/.test(value)) throw new BackupError('Unexpected value')
  return value
}
const choice = (value, allowed) => {
  if (!allowed.includes(value)) throw new BackupError('Unexpected value')
  return value
}
const flag = (value) => choice(value, [true, false]) ? 1 : 0
const list = (value) => {
  if (value === null || value === undefined) return []
  if (!Array.isArray(value)) throw new BackupError('Unexpected value')
  return value
}
const time = (value, fallback) => {
  if (!value) return fallback
  const date = fromDb(text(value))
  if (Number.isNaN(date.getTime())) throw new BackupError('Unexpected value')
  return toDb(date)
}

/** Merge a backup into the database: all of it or, if anything is wrong with it, nothing */
export function restoreBackup(store, backup, now) {
  if (!backup || typeof backup !== 'object' || !('version' in backup) || typeof backup.user !== 'object' || !backup.user) {
    throw new BackupError('Invalid backup file format')
  }
  if (backup.user.email !== store.account().email) {
    throw new BackupError('Backup file belongs to a different user', 403)
  }
  let result
  try {
    result = prepare(store, backup, toDb(now))
  } catch (error) {
    console.warn('Restore failed:', error)
    throw new BackupError('The backup file is damaged. Nothing was restored.')
  }
  store.batch(result.statements)
  return result.counts
}

function prepare(store, backup, today) {
  const counts = { channels: 0, subscriptions: 0, videos: 0, watch_list_items: 0, tags: 0, updated: 0 }
  const statements = []
  const add = (sql, ...args) => statements.push([sql, args])

  const tagNames = new Map(store.tags().map(tag => [tag.name.toLowerCase(), tag.name]))
  for (const tag of list(backup.tags)) {
    const name = (text(tag.name) || '').trim()
    if (!name || tagNames.has(name.toLowerCase())) continue
    tagNames.set(name.toLowerCase(), name)
    add('INSERT INTO tags (name, color, created_at) VALUES (?, ?, ?)', name, text(tag.color) || 'gray', today)
    counts.tags++
  }

  const channels = new Set(store.all('SELECT yt_channel_id FROM channels').map(row => row.yt_channel_id))
  const CHANNEL = '(SELECT id FROM channels WHERE yt_channel_id = ?)'
  for (const data of list(backup.channels)) {
    const ytId = id(data.yt_channel_id)
    if (channels.has(ytId)) continue
    channels.add(ytId)
    const created = time(data.channel_created_at, today)
    add('INSERT INTO channels (yt_channel_id, title, description, thumbnail_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ytId, text(data.title), text(data.description), text(data.thumbnail_url), created, today)
    counts.channels++
    counts.subscriptions++
  }

  // v3.0 stores the settings inside the channels, v1.0/v2.0 in a separate list
  const isMerged = String(backup.version) >= '3.0'
  for (const data of list(isMerged ? backup.channels : backup.subscriptions)) {
    const ytId = isMerged ? data.yt_channel_id : data.channel_yt_id
    if (!channels.has(ytId)) continue
    const settings = { priority: choice(data.priority || 'normal', PRIORITIES), updated_at: today }
    for (const field of ['include_keywords', 'mute_shorts', 'is_active']) {
      if (field in data) settings[field] = flag(data[field])
    }
    add(`UPDATE channels SET ${Object.keys(settings).map(field => `${field} = ?`).join(', ')} WHERE yt_channel_id = ?`,
      ...Object.values(settings), ytId)
    counts.updated++

    const keywords = list(data.keywords).map(item => typeof item === 'string' ? { keyword: item } : item)
    if (keywords.length) add(`DELETE FROM keywords WHERE channel_id = ${CHANNEL}`, ytId)
    for (const { keyword, priority } of keywords) {
      add(`INSERT OR IGNORE INTO keywords (channel_id, keyword, priority, created_at) VALUES (${CHANNEL}, ?, ?, ?)`,
        ytId, text(keyword) || '', choice(priority || 'must_watch', PRIORITIES.slice(0, 2)), today)
    }
    const names = list(data.tag_names).map(name => tagNames.get(text(name).toLowerCase())).filter(Boolean)
    if (list(data.tag_names).length) add(`DELETE FROM channel_tags WHERE channel_id = ${CHANNEL}`, ytId)
    if (names.length) {
      add(`INSERT OR IGNORE INTO channel_tags SELECT ${CHANNEL}, id FROM tags WHERE name IN (${placeholders(names)})`,
        ytId, ...names)
    }
  }
  counts.updated -= counts.subscriptions

  const items = new Map(list(backup.watch_list_items).map(item => [item.video_yt_id, item]))
  const backedUp = list(backup.videos).filter(video => channels.has(video.channel_yt_id))
  const known = store.knownVideos(backedUp.map(video => id(video.yt_video_id)))
  for (const data of backedUp) {
    const item = items.get(data.yt_video_id)
    const status = choice(item?.status || 0, [0, 1, 2])
    if (known.has(data.yt_video_id)) {
      if (item) {
        add('UPDATE videos SET status = ?, updated_at = ? WHERE yt_video_id = ? AND status != ?',
          status, time(item.updated_at, today), data.yt_video_id, status)
        counts.updated++
      }
      continue
    }
    known.add(data.yt_video_id)
    const created = time(item?.created_at || data.created_at, today)
    add(`INSERT INTO videos (yt_video_id, channel_id, title, published_at, thumbnail_url, duration, dimension, status, created_at, updated_at)
         VALUES (?, ${CHANNEL}, ?, ?, ?, ?, ?, ?, ?, ?)`,
      data.yt_video_id, data.channel_yt_id, text(data.title), time(data.published_at, null), text(data.thumbnail_url),
      text(data.duration), text(data.dimension), status, created, time(item?.updated_at, created))
    counts.videos++
    counts.watch_list_items++
  }
  return { statements, counts }
}
