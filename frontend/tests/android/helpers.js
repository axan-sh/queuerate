import { DatabaseSync } from 'node:sqlite'
import { createServer } from '../../src/android/server.js'

export const HOUR = 3600_000
export const DAY = 24 * HOUR

/** The same interface as the Android side, on an in-memory database */
export function createDb() {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec('PRAGMA foreign_keys = ON')
  return {
    all: (sql, args) => sqlite.prepare(sql).all(...args).map(row => ({ ...row })),
    batch(statements) {
      sqlite.exec('BEGIN')
      try {
        const changes = statements.map(([sql, args]) => Number(sqlite.prepare(sql).run(...args).changes))
        sqlite.exec('COMMIT')
        return changes
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  }
}

const IDLE = { status: 'idle', progress: 0, started_at: null, finished_at: null, error: null }

function createState() {
  let value = IDLE
  return {
    get: () => value,
    tryStart() {
      if (value.status === 'running') return false
      value = { ...IDLE, status: 'running' }
      return true
    },
    setProgress: (progress) => { value = { ...value, progress } },
    finish: (error) => {
      value = { ...value, status: error ? 'failed' : 'completed', progress: error ? value.progress : 100, finished_at: 'now', error }
    },
  }
}

/** Stands in for Google and YouTube, and remembers the requests */
export class FakeYouTube {
  channels = {} // channel ID -> [[video ID, age in ms], ...], newest first
  calls = []
  feedsRead = []
  brokenFeeds = new Set()
  errors = {} // resource -> HTTP status
  durations = {}
  sizes = {} // video ID -> [width, height]
  keywords = {}
  pageSize = 50
  user = { id: 'ann', email: 'ann@example.com', name: 'Ann' }
  tokens = ['token']
  deleted = []
  now = new Date('2026-12-28T10:00:00Z')

  date = (age) => new Date(this.now - age).toISOString()
  ages = () => Object.fromEntries(Object.values(this.channels).flat())

  http = async ({ method, url, headers }) => {
    const { hostname, pathname, searchParams: query } = new URL(url)
    if (hostname === 'www.youtube.com') {
      if (headers.Authorization) throw new Error('The token must not be sent to the feeds')
      const id = query.get('channel_id')
      this.feedsRead.push(id)
      if (this.brokenFeeds.has(id)) return { status: 500, body: '' }
      const entries = this.channels[id].slice(0, 15).map(([video, age]) =>
        `<entry><yt:videoId>${video}</yt:videoId><title>&lt;entry&gt;</title><published>${this.date(age)}</published></entry>`)
      return { status: 200, body: `<?xml version="1.0"?><feed xmlns="x"><published>2010-01-01T00:00:00+00:00</published>${entries.join('')}</feed>` }
    }
    if (headers.Authorization !== `Bearer ${this.tokens[0]}`) return { status: 401, body: '{}' }
    const resource = pathname.split('/').pop()
    if (resource === 'userinfo') return { status: 200, body: JSON.stringify(this.user) }
    this.calls.push(resource)
    if (this.errors[resource]) return { status: this.errors[resource], body: '{}' }
    if (method === 'DELETE') {
      this.deleted.push(query.get('id'))
      return { status: 204, body: '' }
    }
    return { status: 200, body: JSON.stringify(this[resource](query)) }
  }

  auth = {
    getToken: async () => this.tokens.at(-1),
    invalidate: async () => { this.tokens = [this.tokens[0]] },
  }

  subscriptions(query) {
    if (query.get('forChannelId')) return { items: [{ id: `sub-${query.get('forChannelId')}` }] }
    return { items: Object.keys(this.channels).map(id => ({ snippet: { resourceId: { channelId: id }, title: id.toUpperCase() } })) }
  }
  resource_channels(query) {
    return { items: query.get('id').split(',').map(id => ({
      id,
      contentDetails: { relatedPlaylists: { uploads: id } },
      brandingSettings: { channel: { keywords: this.keywords[id] || '' } },
    })) }
  }
  playlistItems(query) {
    const start = Number(query.get('pageToken') || 0)
    const videos = this.channels[query.get('playlistId')]
    return {
      items: videos.slice(start, start + this.pageSize).map(([id, age]) =>
        ({ contentDetails: { videoId: id, videoPublishedAt: this.date(age) } })),
      ...(start + this.pageSize < videos.length ? { nextPageToken: String(start + this.pageSize) } : {}),
    }
  }
  videos(query) {
    const ages = this.ages()
    return { items: query.get('id').split(',').filter(id => id in ages).map(id => ({
      id,
      snippet: { title: `Title ${id}`, publishedAt: this.date(ages[id]) },
      contentDetails: { duration: id.startsWith('scheduled') ? 'P0D' : this.durations[id] || 'PT10M' },
      player: this.sizes[id] ? { embedWidth: String(this.sizes[id][0]), embedHeight: String(this.sizes[id][1]) } : {},
    })) }
  }
}

/** A logged in app with two channels */
export async function createApp({ loggedIn = true, db = createDb() } = {}) {
  const fake = new FakeYouTube()
  const originalHttp = fake.http
  // "channels" is both the test data and the name of an API resource
  fake.http = (request) => {
    if (!new URL(request.url).pathname.endsWith('/v3/channels')) return originalHttp(request)
    fake.calls.push('channels')
    return Promise.resolve(fake.errors.channels
      ? { status: fake.errors.channels, body: '{}' }
      : { status: 200, body: JSON.stringify(fake.resource_channels(new URL(request.url).searchParams)) })
  }
  fake.channels = {
    one: [['scheduled', 0], ['new', HOUR], ['old', 60 * DAY]],
    two: [['other', 2 * DAY]],
  }
  const state = createState()
  const server = createServer({ db, http: fake.http, auth: fake.auth, state, sleep: async () => {}, now: () => fake.now })
  const call = async (method, path, options) => (await server.request(method, path, options)).data
  const app = {
    db, fake, state, server,
    get: (path, params) => call('GET', path, { params }),
    post: (path, data, params) => call('POST', path, { data, params }),
    put: (path, data) => call('PUT', path, { data }),
    delete: (path) => call('DELETE', path),
    async sync() {
      await server.sync.start()
      return state.get()
    },
    later(ms) { // Time passes, but the videos keep their publish dates
      fake.now = new Date(fake.now.getTime() + ms)
      for (const videos of Object.values(fake.channels)) for (const video of videos) video[1] += ms
    },
    videoIds: async (params) => (await app.get('/api/videos', params)).map(item => item.video.yt_video_id).sort(),
  }
  if (loggedIn) await app.post('/auth/login')
  return app
}

/** Expect a request to be refused with an HTTP status */
export async function status(promise) {
  try {
    await promise
    return 200
  } catch (error) {
    if (!error.response) throw error
    return error.response.status
  }
}
