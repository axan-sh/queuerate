import { parseDurationSeconds } from '../utils/videoUtils.js'
import { chunks, toDb } from './store.js'

const API = 'https://www.googleapis.com/youtube/v3'
const FEED_SIZE = 15 // A feed lists at most this many videos
const BATCH_SIZE = 50 // YouTube API maximum per request
const MAX_PLAYLIST_PAGES = 100
const PLAYER_MAX_SIZE = 720
const RETRYABLE = [429, 500, 502, 503, 504]

// First match wins
const CATEGORY_KEYWORDS = [
  ['music', 'music'], ['gaming', 'gaming'], ['education', 'education'],
  ['news', 'news'], ['sports', 'sports'], ['technology', 'tech'],
]

export class HttpError extends Error {
  constructor(status, body) {
    super(`HTTP ${status}`)
    this.status = status
    this.body = body
  }
}

const validId = (text) => /^[\w-]+$/.test(text || '') ? text : null

/** Read a channel's public RSS feed: [{ id, published }], newest first. Throws if it is not a feed. */
export function parseFeed(xml) {
  if (!/<feed[\s>]/.test(xml) || !xml.includes('</feed>')) throw new Error('Not a feed')
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, entry]) => {
    const id = validId(/<yt:videoId>([^<]*)<\/yt:videoId>/.exec(entry)?.[1])
    const published = new Date(/<published>([^<]*)<\/published>/.exec(entry)?.[1])
    if (!id || Number.isNaN(published.getTime())) throw new Error('Unexpected entry in the feed')
    return { id, published }
  })
}

/**
 * Whether a feed contains every video since a date. A busy channel can have published more.
 * An empty feed is not trusted, because it would make the channel look abandoned.
 */
export const reachesBackTo = (feed, since) => feed.length > 0 && (
  feed.length < FEED_SIZE || Math.min(...feed.map(entry => entry.published)) < since.getTime())

/** Size of the embedded player, which has the video's aspect ratio */
const dimensionOf = ({ player }) =>
  player?.embedWidth && player?.embedHeight ? `${player.embedWidth}x${player.embedHeight}` : null

/**
 * @param http ({ method, url, headers }) => Promise<{ status, body }>, rejects without a connection
 * @param auth getToken() => Promise<string>, invalidate(token) => Promise
 */
export function createYouTube({ http, auth, sleep = (ms) => new Promise(done => setTimeout(done, ms)) }) {
  async function call(url, method = 'GET', retry = true) {
    let renewed = false
    for (let attempt = 1; ; attempt++) {
      const token = await auth.getToken()
      let response
      try {
        response = await http({ method, url, headers: { Authorization: `Bearer ${token}` } })
      } catch (error) {
        if (!retry || attempt >= 3) throw error
        await sleep(1000 * 2 ** (attempt - 1))
        continue
      }
      if (response.status >= 200 && response.status < 300) return response.body ? JSON.parse(response.body) : null
      if (response.status === 401 && !renewed) { // The saved token no longer works; get a new one once
        renewed = true
        await auth.invalidate(token)
        continue
      }
      if (!retry || attempt >= 3 || !RETRYABLE.includes(response.status)) {
        throw new HttpError(response.status, response.body)
      }
      await sleep(1000 * 2 ** (attempt - 1))
    }
  }

  const list = (resource, params) => call(
    `${API}/${resource}?${new URLSearchParams(Object.entries(params).filter(([, value]) => value !== undefined))}`)

  return {
    getUser: () => call('https://www.googleapis.com/oauth2/v2/userinfo'),

    /**
     * All subscriptions. Throws on any error: a partial list must never be returned, because
     * the sync marks every channel missing from it as unsubscribed.
     */
    async getSubscriptions() {
      const result = []
      let pageToken
      do {
        const page = await list('subscriptions', { part: 'snippet', mine: true, maxResults: BATCH_SIZE, pageToken })
        for (const { snippet } of page.items || []) {
          result.push({
            yt_channel_id: snippet.resourceId.channelId,
            title: snippet.title,
            description: snippet.description || '',
            thumbnail_url: snippet.thumbnails?.default?.url || '',
          })
        }
        pageToken = page.nextPageToken
      } while (pageToken)
      return result
    },

    /** Map channel ID -> category, for channels whose keywords name one. Never throws. */
    async getCategories(channelIds) {
      const categories = new Map()
      for (const batch of chunks(channelIds, BATCH_SIZE)) {
        try {
          const { items = [] } = await list('channels', { part: 'brandingSettings', id: batch.join(',') })
          for (const item of items) {
            const keywords = (item.brandingSettings?.channel?.keywords || '').toLowerCase()
            const match = CATEGORY_KEYWORDS.find(([, word]) => keywords.includes(word))
            if (match) categories.set(item.id, match[0])
          }
        } catch (error) {
          console.warn('Could not look up channel categories:', error)
        }
      }
      return categories
    },

    async getFeed(channelId) {
      const response = await http({
        method: 'GET', url: `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`, headers: {},
      })
      if (response.status !== 200) throw new HttpError(response.status)
      return parseFeed(response.body)
    },

    /** Map channel ID -> uploads playlist ID. Channels that could not be resolved are left out. */
    async getUploadsPlaylists(channelIds) {
      const result = new Map()
      for (const batch of chunks(channelIds, BATCH_SIZE)) {
        try {
          const { items = [] } = await list('channels', { part: 'contentDetails', id: batch.join(',') })
          for (const item of items) result.set(item.id, item.contentDetails.relatedPlaylists.uploads)
        } catch (error) {
          console.warn('Could not look up playlists:', error)
        }
      }
      return result
    },

    /**
     * IDs of the videos in an uploads playlist since a date, and when the newest one was published,
     * however old it is. The playlist is ordered newest first, so usually one request is enough.
     */
    async listUploads(playlistId, since) {
      const ids = []
      let newest = null
      let pageToken
      for (let i = 0; i < MAX_PLAYLIST_PAGES; i++) {
        let page
        try {
          page = await list('playlistItems', { part: 'contentDetails,snippet', playlistId, maxResults: BATCH_SIZE, pageToken })
        } catch (error) {
          if (error.status === 404) break // The channel has no uploads
          throw error
        }
        let last = null
        for (const { contentDetails = {}, snippet = {} } of page.items || []) {
          const text = contentDetails.videoPublishedAt || snippet.publishedAt
          const published = text ? new Date(text) : null
          if (published) {
            last = published
            if (!newest || published > newest) newest = published
          }
          if (contentDetails.videoId && (!published || published >= since)) ids.push(contentDetails.videoId)
        }
        pageToken = page.nextPageToken
        if (!pageToken || (last && last < since)) break
      }
      return { ids, newest }
    },

    /** Details of up to 50 videos, without old and scheduled/deleted ones */
    async getVideoDetails(ids, since) {
      const { items = [] } = await list('videos', {
        part: 'snippet,contentDetails,player', id: ids.join(','), maxHeight: PLAYER_MAX_SIZE, // Needed to get the player size
      })
      return items.flatMap(item => {
        const published = item.snippet.publishedAt ? new Date(item.snippet.publishedAt) : null
        const duration = item.contentDetails?.duration
        if (!parseDurationSeconds(duration) || !published || published < since) return []
        return [{
          yt_video_id: item.id,
          title: item.snippet.title,
          published_at: toDb(published),
          thumbnail_url: item.snippet.thumbnails?.medium?.url || '',
          duration,
          dimension: dimensionOf(item),
        }]
      })
    },

    /** Unsubscribe on YouTube. Throws if that failed. */
    async unsubscribe(channelId) {
      const { items = [] } = await list('subscriptions', { part: 'id', mine: true, forChannelId: channelId, maxResults: 1 })
      if (items.length) await call(`${API}/subscriptions?id=${encodeURIComponent(items[0].id)}`, 'DELETE', false)
    },
  }
}
