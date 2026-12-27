import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseFeed, reachesBackTo } from '../../src/android/youtube.js'
import { createApp, DAY, HOUR } from './helpers.js'

console.warn = console.error = () => {}

test('a sync stores new videos once and keeps their status', async () => {
  const app = await createApp()
  assert.equal((await app.sync()).status, 'completed')
  assert.deepEqual(await app.videoIds(), ['new', 'other'])
  assert.deepEqual(app.fake.calls.sort(), ['channels', 'subscriptions', 'videos'])

  // Channels synced a moment ago are skipped
  app.fake.calls.length = 0
  await app.sync()
  assert.deepEqual(app.fake.calls, ['subscriptions'])

  const [first] = await app.get('/api/videos')
  await app.post(`/api/videos/${first.id}/status`, null, { status: 1 })
  app.later(HOUR)
  app.fake.channels.one.splice(0, 1, ['newer', 60_000])
  await app.sync()
  const statuses = Object.fromEntries((await app.get('/api/videos')).map(item => [item.video.yt_video_id, item.status]))
  assert.deepEqual(statuses, { newer: 0, new: 1, other: 0 })
})

test('known videos cost no quota', async () => {
  const app = await createApp()
  app.fake.channels.one.shift()
  await app.sync()
  app.later(HOUR)
  app.fake.calls.length = 0
  await app.sync()
  assert.deepEqual(app.fake.calls, ['subscriptions'])
})

test('the API is used when a feed fails, is too short or empty', async () => {
  const app = await createApp()
  app.fake.brokenFeeds.add('one')
  app.fake.channels.busy = Array.from({ length: 120 }, (_, i) => [`b${i}`, i * HOUR])
  app.fake.channels.empty = []
  assert.equal((await app.sync()).status, 'completed')
  assert.equal((await app.videoIds({ limit: 1000 })).length, 122)
  assert.equal(app.fake.calls.filter(call => call === 'playlistItems').length, 5) // one, empty, and 3 pages of busy
})

test('the feeds are given up when they are down', async () => {
  const app = await createApp()
  for (let i = 0; i < 60; i++) app.fake.channels[`c${i}`] = [[`v${i}`, HOUR]]
  app.fake.brokenFeeds = new Set(Object.keys(app.fake.channels))
  assert.equal((await app.sync()).status, 'completed')
  assert.ok(app.fake.feedsRead.length < 30)
  assert.equal((await app.videoIds()).length, 62)
})

test('late videos are found', async () => {
  const app = await createApp()
  await app.sync()
  app.later(HOUR)
  app.fake.channels.two.push(['late', 5 * DAY])
  await app.sync()
  assert.ok((await app.videoIds()).includes('late'))
})

test('a failed sync is reported and retried from the same point', async () => {
  const app = await createApp()
  app.fake.errors.videos = 403
  const result = await app.sync()
  assert.equal(result.status, 'failed')
  assert.ok(result.error)
  assert.equal(app.server.sync.lastSync(), null)
  delete app.fake.errors.videos
  assert.equal((await app.sync()).status, 'completed')
  assert.equal((await app.videoIds()).length, 2)
})

test('channels stay active when the subscriptions cannot be read', async () => {
  const app = await createApp()
  await app.sync()
  app.fake.errors.subscriptions = 403
  assert.equal((await app.sync()).status, 'failed')
  assert.ok((await app.get('/api/subscriptions')).every(sub => sub.is_active))
})

test('unsubscribed channels are deactivated and reactivated, but not by an empty list', async () => {
  const app = await createApp()
  await app.sync()
  const active = async () => Object.fromEntries((await app.get('/api/subscriptions')).map(s => [s.channel.yt_channel_id, s.is_active]))
  const { one, two } = app.fake.channels
  app.fake.channels = { one }
  await app.sync()
  assert.deepEqual(await active(), { one: true, two: false })
  app.fake.channels = {}
  await app.sync()
  assert.deepEqual(await active(), { one: true, two: false })
  app.fake.channels = { one, two }
  await app.sync()
  assert.deepEqual(await active(), { one: true, two: true })
})

test('temporary errors are retried and an old token is replaced', async () => {
  const app = await createApp()
  const { http } = app.fake
  app.fake.tokens = ['token', 'outdated']
  assert.equal((await app.sync()).status, 'completed')
  assert.equal(app.fake.http, http)
  app.fake.errors.subscriptions = 503
  app.fake.calls.length = 0
  await app.sync()
  assert.equal(app.fake.calls.length, 3)
  app.fake.errors.subscriptions = 403
  app.fake.calls.length = 0
  await app.sync()
  assert.equal(app.fake.calls.length, 1)
})

test('an expired login is explained', async () => {
  const app = await createApp()
  app.fake.auth.getToken = async () => { throw Object.assign(new Error('x'), { needsLogin: true }) }
  assert.match((await app.sync()).error, /log in again/)
})

test('only one sync runs at a time, and automatic ones wait for the interval', async () => {
  const app = await createApp()
  assert.equal(app.server.sync.isDue(), true)
  const first = app.server.sync.start()
  assert.equal((await app.post('/api/sync/all')).started, false)
  await first
  assert.equal(app.server.sync.isDue(), false)
  app.later(4 * HOUR)
  assert.equal(app.server.sync.isDue(), true)
  await app.post('/auth/logout')
  assert.equal(app.server.sync.isDue(), false)
})

test('new channels get existing tags only', async () => {
  const app = await createApp()
  await app.post('/api/tags', { name: 'Music' })
  app.fake.keywords = { one: 'Indie music', two: 'gaming' }
  await app.sync()
  const tags = Object.fromEntries((await app.get('/api/subscriptions')).map(s => [s.channel.title, s.tags.map(t => t.name)]))
  assert.deepEqual(tags, { ONE: ['Music'], TWO: [] })
})

test('feeds are read strictly', () => {
  const entry = '<entry><yt:videoId>a-_1</yt:videoId><published>2026-12-26T13:36:56+00:00</published></entry>'
  assert.deepEqual(parseFeed(`<feed xmlns="x">${entry}</feed>`), [{ id: 'a-_1', published: new Date('2026-12-26T13:36:56Z') }])
  for (const bad of ['', '<html></html>', '<feed>', `<feed>${entry.replace('a-_1', '')}</feed>`, `<feed>${entry.replace('2026', 'x')}</feed>`]) {
    assert.throws(() => parseFeed(bad))
  }
  const feed = Array.from({ length: 15 }, (_, i) => ({ id: `${i}`, published: new Date(1e12 - i * HOUR) }))
  assert.equal(reachesBackTo(feed, new Date(1e12 - 10 * HOUR)), true)
  assert.equal(reachesBackTo(feed, new Date(1e12 - 28 * HOUR)), false)
  assert.equal(reachesBackTo(feed.slice(1), new Date(1e12 - 28 * HOUR)), true)
  assert.equal(reachesBackTo([], new Date(1e12)), false)
})
