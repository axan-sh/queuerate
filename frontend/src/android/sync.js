import { chunks, fromDb, toDb } from './store.js'
import { reachesBackTo } from './youtube.js'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const MIN_SYNC_INTERVAL = 5 * MINUTE
const SYNC_WINDOW = 7 * DAY // How far back a sync looks at most
const SYNC_OVERLAP = DAY // Re-check this much before the last sync, for late-appearing videos
const FEED_WORKERS = 8
const API_WORKERS = 3
const MAX_FEED_FAILURES = 20 // Then the feeds are considered down, and the rest of the sync uses the API

export const AUTO_SYNC_INTERVAL = 4 * 60 * MINUTE

/** An error whose message can be shown to the user */
export class SyncError extends Error {}

/** Run a function for every item, a few at a time */
async function forEachParallel(items, workers, run, onDone) {
  let next = 0
  let done = 0
  await Promise.all(Array.from({ length: Math.min(workers, items.length) }, async () => {
    while (next < items.length) {
      await run(items[next++])
      onDone(++done)
    }
  }))
}

/**
 * The same steps as the sync of the server: read the subscriptions, find new videos in the public
 * RSS feeds, ask the API only about channels whose feed fails or is too short, and fetch the
 * details of all new videos together.
 */
export function createSync({ store, youtube, state, now = () => new Date() }) {
  const lastSync = () => store.get('SELECT MAX(last_synced) AS value FROM channels').value

  function updateSubscriptions(subscriptions, categories, known) {
    const time = toDb(now())
    const tags = new Map(store.tags().map(tag => [tag.name.toLowerCase(), tag.id]))
    const statements = []
    for (const sub of subscriptions) {
      if (!known.has(sub.yt_channel_id)) {
        statements.push(['INSERT OR IGNORE INTO channels (yt_channel_id, created_at, updated_at) VALUES (?, ?, ?)',
          [sub.yt_channel_id, time, time]])
        // Tags are never created here, so a tag the user deleted does not come back
        const tagId = tags.get(categories.get(sub.yt_channel_id))
        if (tagId) {
          statements.push(['INSERT OR IGNORE INTO channel_tags SELECT id, ? FROM channels WHERE yt_channel_id = ?',
            [tagId, sub.yt_channel_id]])
        }
      }
      statements.push(['UPDATE channels SET title = ?, description = ?, thumbnail_url = ?, is_active = 1 WHERE yt_channel_id = ?',
        [sub.title, sub.description, sub.thumbnail_url, sub.yt_channel_id]])
    }
    // An empty list is more likely an account problem than a mass unsubscribe
    if (subscriptions.length) {
      const subscribed = new Set(subscriptions.map(sub => sub.yt_channel_id))
      for (const id of known) {
        if (!subscribed.has(id)) statements.push(['UPDATE channels SET is_active = 0 WHERE yt_channel_id = ?', [id]])
      }
    }
    store.batch(statements)
  }

  /** The date from which a sync must know every video of a channel */
  const syncSince = (channel) => new Date(Math.max(
    now() - SYNC_WINDOW, channel.last_synced ? fromDb(channel.last_synced) - SYNC_OVERLAP : 0))

  async function readFeeds(channels, uploads) {
    const windowStart = new Date(now() - SYNC_WINDOW)
    let failures = 0
    await forEachParallel(channels, FEED_WORKERS, async (channel) => {
      if (failures >= MAX_FEED_FAILURES) return
      let feed
      try {
        feed = await youtube.getFeed(channel.yt_channel_id)
      } catch (error) {
        failures++
        console.warn(`Could not read the feed of ${channel.title}:`, error)
        return
      }
      if (!reachesBackTo(feed, syncSince(channel))) return
      // Known videos are skipped for free, so look at the whole window: some appear late
      uploads.set(channel.id, {
        ids: feed.filter(entry => entry.published >= windowStart).map(entry => entry.id),
        newest: new Date(Math.max(...feed.map(entry => entry.published))),
      })
    }, done => state.setProgress(15 + Math.floor(done * 45 / channels.length)))
  }

  async function listWithApi(channels, uploads) {
    const missing = channels.filter(channel => !channel.uploads_playlist_id)
    if (missing.length) {
      const playlists = await youtube.getUploadsPlaylists(missing.map(channel => channel.yt_channel_id))
      for (const channel of missing) channel.uploads_playlist_id = playlists.get(channel.yt_channel_id)
      store.batch(missing.filter(channel => channel.uploads_playlist_id).map(channel =>
        ['UPDATE channels SET uploads_playlist_id = ? WHERE id = ?', [channel.uploads_playlist_id, channel.id]]))
    }
    const listable = channels.filter(channel => channel.uploads_playlist_id)
    await forEachParallel(listable, API_WORKERS, async (channel) => {
      try {
        uploads.set(channel.id, await youtube.listUploads(channel.uploads_playlist_id, syncSince(channel)))
      } catch (error) {
        console.error(`Could not list the videos of ${channel.title}:`, error)
      }
    }, done => state.setProgress(60 + Math.floor(done * 20 / listable.length)))
  }

  /** Store new videos. A channel only counts as synced if the details of all of them were fetched. */
  async function storeNewVideos(channels, uploads, started) {
    const windowStart = new Date(now() - SYNC_WINDOW)
    const channelOf = new Map(channels.flatMap(channel => uploads.get(channel.id).ids.map(id => [id, channel.id])))
    const known = store.knownVideos([...channelOf.keys()])
    const batches = [...chunks([...channelOf.keys()].filter(id => !known.has(id)), 50)]
    const failed = new Set()
    const time = toDb(started)
    const statements = []

    for (const [i, batch] of batches.entries()) {
      try {
        for (const video of await youtube.getVideoDetails(batch, windowStart)) {
          statements.push([
            `INSERT OR IGNORE INTO videos (yt_video_id, channel_id, title, published_at, thumbnail_url, duration, dimension, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [video.yt_video_id, channelOf.get(video.yt_video_id), video.title, video.published_at, video.thumbnail_url,
              video.duration, video.dimension, time, time],
          ])
        }
      } catch (error) {
        console.error(`Could not fetch the details of ${batch.length} videos:`, error)
        batch.forEach(id => failed.add(channelOf.get(id)))
      }
      state.setProgress(80 + Math.floor((i + 1) * 19 / batches.length))
    }

    const synced = channels.filter(channel => !failed.has(channel.id))
    for (const channel of synced) {
      const { newest } = uploads.get(channel.id)
      statements.push(['UPDATE channels SET last_synced = ?, uploads_checked_at = ?, last_published_at = ? WHERE id = ?',
        [time, time, newest ? toDb(newest) : null, channel.id]])
    }
    store.batch(statements)
    return synced.length
  }

  async function run() {
    if (!store.account()?.logged_in) throw new SyncError('Please log in again.')
    const subscriptions = [...new Map((await youtube.getSubscriptions()).map(sub => [sub.yt_channel_id, sub])).values()]
    state.setProgress(10)

    const known = new Set(store.all('SELECT yt_channel_id FROM channels').map(row => row.yt_channel_id))
    const added = subscriptions.map(sub => sub.yt_channel_id).filter(id => !known.has(id))
    updateSubscriptions(subscriptions, added.length ? await youtube.getCategories(added) : new Map(), known)
    state.setProgress(15)

    const started = now()
    const subscribed = new Set(subscriptions.map(sub => sub.yt_channel_id))
    const due = store.all('SELECT * FROM channels').filter(channel => subscribed.has(channel.yt_channel_id)
      && (!channel.last_synced || started - fromDb(channel.last_synced) >= MIN_SYNC_INTERVAL))

    const uploads = new Map() // Channel ID -> { ids, newest }
    await readFeeds(due, uploads)
    await listWithApi(due.filter(channel => !uploads.has(channel.id)), uploads)
    state.setProgress(80)

    const synced = await storeNewVideos(due.filter(channel => uploads.has(channel.id)), uploads, started)
    if (due.length && !synced) {
      throw new SyncError('No channel could be synced. YouTube may be unavailable, or the daily limit is used up.')
    }
  }

  const sync = {
    lastSync,

    /** Whether the last sync is at least one automatic interval ago */
    isDue() {
      const last = lastSync()
      return Boolean(store.account()?.logged_in) && (!last || now() - fromDb(last) >= AUTO_SYNC_INTERVAL)
    },

    /** Start a sync unless one is running. Returns its promise (true = completed), or null. */
    start() {
      if (!state.tryStart()) return null
      return run().then(() => {
        state.finish(null)
        return true
      }, (error) => {
        console.error('Sync failed:', error)
        let message = 'Sync failed. Check your connection and try again.'
        if (error instanceof SyncError) message = error.message
        else if (error.needsLogin) message = 'Google access has expired. Please log out and log in again.'
        else if (error.status === 403) message = 'YouTube refused the request. The daily limit may be used up, or access was not granted.'
        state.finish(message)
        return false
      })
    },
  }
  return sync
}
