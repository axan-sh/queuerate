import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { isShort } from '../../src/android/scoring.js'
import { createApp, DAY, HOUR, status } from './helpers.js'

console.warn = console.error = () => {}

const subscription = async (app, title) => (await app.get('/api/subscriptions')).find(s => s.channel.title === title)
const restore = (app, content) => {
  const form = new FormData()
  form.append('file', new Blob([content]))
  return app.post('/api/settings/restore', form)
}

test('login, logout and other accounts', async () => {
  const app = await createApp({ loggedIn: false })
  assert.equal(await status(app.get('/auth/me')), 401)
  assert.equal(await status(app.get('/api/videos')), 401)
  await app.post('/auth/login')
  assert.equal((await app.get('/auth/me')).email, 'ann@example.com')
  await app.post('/auth/logout')
  assert.equal(await status(app.get('/api/tags')), 401)

  app.fake.user = { id: 'bob', email: 'bob@example.com' }
  assert.equal(await status(app.post('/auth/login')), 403)
  assert.equal(await status(app.get('/auth/me')), 401)
  app.fake.user = { id: 'ann', email: 'new@example.com', name: 'Ann' }
  assert.equal((await app.post('/auth/login')).email, 'new@example.com')
})

test('videos are filtered by date in the timezone of the user', async () => {
  const app = await createApp()
  app.fake.now = new Date('2026-12-28T20:00:00Z') // 01:30 on the 29th in India
  app.fake.channels = { one: [['a', HOUR], ['b', 2 * HOUR], ['c', 26 * HOUR], ['d', 6.9 * DAY]] }
  await app.sync()
  const india = { timezone_offset: 330 }
  assert.deepEqual(await app.videoIds({ date: 'today', ...india }), ['a']) // 00:30
  assert.deepEqual(await app.videoIds({ date: 'yesterday', ...india }), ['b']) // 23:30
  assert.deepEqual(await app.videoIds({ date: 'today' }), ['a', 'b'])
  assert.deepEqual(await app.videoIds({ date: '2026-12-27' }), ['c'])
  assert.deepEqual(await app.videoIds({ date: 'last_7_days' }), ['a', 'b', 'c'])
  assert.equal(await status(app.get('/api/videos', { date: 'nonsense' })), 400)
})

test('priorities, keywords, tags, status and search filter videos', async () => {
  const app = await createApp()
  await app.sync()
  const one = await subscription(app, 'ONE')
  const keyword = await app.post('/api/subscriptions/keywords', { subscription_id: one.id, keyword: ' NEW ' })
  assert.equal(keyword.keyword, 'new')
  assert.deepEqual(await app.videoIds({ filter: 'must_watch' }), []) // Keywords are off for the channel
  await app.put(`/api/subscriptions/${one.id}`, { include_keywords: true, priority: 'low' })
  assert.deepEqual(await app.videoIds({ filter: 'must_watch' }), ['new'])
  await app.delete(`/api/subscriptions/keywords/${keyword.id}`)
  assert.deepEqual(await app.videoIds({ filter: 'must_watch' }), [])
  assert.deepEqual(await app.videoIds({ filter: 'normal' }), ['new', 'other'])

  const tag = await app.post('/api/tags', { name: 'Fun', color: 'red' })
  await app.put(`/api/subscriptions/${one.id}`, { tag_ids: [tag.id, 999] })
  assert.deepEqual(await app.videoIds({ tags: String(tag.id) }), ['new'])
  assert.equal((await app.get(`/api/tags/${tag.id}/channels`))[0].channel_title, 'ONE')

  assert.deepEqual(await app.videoIds({ search: 'title two' }), ['other'])
  assert.deepEqual(await app.videoIds({ search: '%' }), [])
  assert.deepEqual(await app.videoIds({ search: "' OR 1=1 --" }), [])

  const [video] = await app.get('/api/videos', { search: 'new' })
  await app.post(`/api/videos/${video.id}/status`, null, { status: 2 })
  assert.deepEqual(await app.videoIds({ watched: 'not_interested' }), ['new'])
  assert.deepEqual(await app.videoIds({ watched: 'not_watched,watched' }), ['other'])
  assert.equal(await status(app.post(`/api/videos/${video.id}/status`, null, { status: 3 })), 422)
  assert.equal(await status(app.post('/api/videos/999/status', null, { status: 1 })), 404)
})

test('shorts are separate and can be muted', async () => {
  const app = await createApp()
  app.fake.durations = { new: 'PT50S', other: 'PT50S' }
  app.fake.sizes = { new: [405, 720], other: [1280, 720] }
  await app.sync()
  assert.deepEqual(await app.videoIds({ shorts_only: true }), ['new'])
  assert.deepEqual(await app.videoIds(), ['other'])
  await app.put(`/api/subscriptions/${(await subscription(app, 'ONE')).id}`, { mute_shorts: true })
  assert.deepEqual(await app.videoIds({ shorts_only: true }), [])
})

test('shorts are recognized by shape and length', () => {
  for (const [duration, size, expected] of [
    ['PT59S', '405x720', true], ['PT3M', '720x720', true], ['PT3M1S', '405x720', true], ['PT3M2S', '405x720', false],
    ['PT59S', '1280x720', false], ['PT59S', null, true], ['PT3M30S', null, false], ['P0D', null, false],
  ]) assert.equal(isShort(duration, size), expected)
})

test('several channels are edited at once', async () => {
  const app = await createApp()
  await app.sync()
  const [a, b] = await app.get('/api/subscriptions')
  const old = await app.post('/api/tags', { name: 'Old' })
  const fresh = await app.post('/api/tags', { name: 'Fresh' })
  await app.put(`/api/subscriptions/${a.id}`, { tag_ids: [old.id] })
  const changed = await app.put('/api/subscriptions/bulk', {
    subscription_ids: [a.id, b.id], priority: 'good_watch', mute_shorts: true, add_tag_ids: [fresh.id], remove_tag_ids: [old.id],
  })
  assert.equal(changed.length, 2)
  for (const sub of changed) {
    assert.deepEqual([sub.priority, sub.mute_shorts, sub.tags.map(t => t.name)], ['good_watch', true, ['Fresh']])
  }
  assert.equal(await status(app.put('/api/subscriptions/bulk', { subscription_ids: [a.id], priority: 'x' })), 422)
})

test('tags', async () => {
  const app = await createApp()
  const a = await app.post('/api/tags', { name: 'A' })
  const b = await app.post('/api/tags', { name: 'B' })
  assert.equal((await app.post('/api/tags', { name: 'A' })).id, a.id)
  assert.equal(await status(app.put(`/api/tags/${b.id}`, { name: 'A' })), 409)
  assert.equal((await app.put(`/api/tags/${b.id}`, { name: 'C', color: 'blue' })).color, 'blue')
  assert.equal(await status(app.post('/api/tags', { name: '' })), 422)
  await app.delete(`/api/tags/${a.id}`)
  assert.equal(await status(app.delete(`/api/tags/${a.id}`)), 404)
  assert.equal(await status(app.delete(`/api/tags/${b.id}/channels/1`)), 404)
})

test('unsubscribing only hides a channel if YouTube accepted it', async () => {
  const app = await createApp()
  await app.sync()
  const one = await subscription(app, 'ONE')
  app.fake.errors.subscriptions = 403
  assert.equal(await status(app.delete(`/api/subscriptions/${one.id}`)), 502)
  assert.equal((await subscription(app, 'ONE')).is_active, true)
  delete app.fake.errors.subscriptions
  await app.delete(`/api/subscriptions/${one.id}`)
  assert.deepEqual(app.fake.deleted, ['sub-one'])
  assert.equal((await subscription(app, 'ONE')).is_active, false)
})

test('clean-up suggestions', async () => {
  const app = await createApp()
  app.fake.channels.quiet = [['ancient', 200 * DAY]]
  app.fake.channels.empty = []
  app.fake.channels.ignored = Array.from({ length: 12 }, (_, i) => [`i${i}`, (i + 1) * HOUR])
  await app.sync()
  let cleanup = await app.get('/api/subscriptions/cleanup')
  assert.deepEqual(cleanup.inactive.map(c => c.title), ['EMPTY', 'QUIET'])
  assert.equal(cleanup.never_watched_available_from, null)

  const [video] = await app.get('/api/videos', { search: 'one' })
  await app.post(`/api/videos/${video.id}/status`, null, { status: 1 })
  app.later(31 * DAY)
  cleanup = await app.get('/api/subscriptions/cleanup')
  assert.deepEqual(cleanup.never_watched.map(c => [c.title, c.video_count]), [['IGNORED', 12]])
})

test('statistics', async () => {
  const app = await createApp()
  await app.sync()
  const one = await subscription(app, 'ONE')
  await app.put(`/api/subscriptions/${one.id}`, { priority: 'must_watch' })
  const [video] = await app.get('/api/videos', { search: 'one' })
  await app.post(`/api/videos/${video.id}/status`, null, { status: 1 })
  const stats = await app.get('/api/settings/stats')
  assert.deepEqual(stats.channels, { total: 2, by_priority: { must_watch: 1, good_watch: 0, normal: 1, low: 0 } })
  assert.deepEqual(stats.videos, { total: 2, published_last_7_days: 2, shorts_last_7_days: 0 })
  assert.deepEqual(stats.must_watch, { last_7_days: { viewed: 1, total: 1 }, video_time: { watched_hours: 0.2, total_hours: 0.2 } })
})

async function appWithData() {
  const app = await createApp()
  await app.sync()
  const one = await subscription(app, 'ONE')
  const tag = await app.post('/api/tags', { name: 'Fun', color: 'red' })
  await app.put(`/api/subscriptions/${one.id}`, { priority: 'must_watch', tag_ids: [tag.id], include_keywords: true, mute_shorts: true })
  await app.post('/api/subscriptions/keywords', { subscription_id: one.id, keyword: 'x', priority: 'good_watch' })
  const [video] = await app.get('/api/videos', { search: 'one' })
  await app.post(`/api/videos/${video.id}/status`, null, { status: 1 })
  return app
}

test('a backup restores everything on another phone, also compressed', async () => {
  const backup = await (await appWithData()).get('/api/settings/backup')
  for (const content of [backup, gzipSync(backup)]) {
    const app = await createApp()
    const { restored } = await restore(app, content)
    assert.deepEqual(restored, { channels: 2, subscriptions: 2, videos: 2, watch_list_items: 2, tags: 1, updated: 0 })
    const again = JSON.parse(await app.get('/api/settings/backup'))
    const original = JSON.parse(backup)
    for (const key of ['tags', 'videos', 'watch_list_items']) assert.deepEqual(again[key], original[key])
    assert.deepEqual(again.channels[0].keywords, [{ keyword: 'x', priority: 'good_watch' }])
    assert.deepEqual(again.channels[0].tag_names, ['Fun'])
    assert.equal(again.channels[0].mute_shorts, true)
    // Restoring twice changes nothing
    assert.equal((await restore(app, content)).restored.videos, 0)
    assert.equal((await app.videoIds()).length, 2)
  }
})

test('damaged and foreign backups are refused without changing anything', async () => {
  const backup = JSON.parse(await (await appWithData()).get('/api/settings/backup'))
  const app = await createApp()
  const refused = async (change, expected = 400) => {
    const copy = structuredClone(backup)
    change(copy)
    assert.equal(await status(restore(app, JSON.stringify(copy))), expected)
    assert.deepEqual(await app.get('/api/subscriptions'), [])
    assert.deepEqual(await app.get('/api/tags'), [])
  }
  await refused(b => { b.user.email = 'bob@example.com' }, 403)
  await refused(b => { delete b.version })
  await refused(b => { b.channels[1].priority = 'x' })
  await refused(b => { b.channels[1].yt_channel_id = null })
  await refused(b => { b.videos[1].published_at = 'x' })
  await refused(b => { b.videos[1].title = {} })
  await refused(b => { b.watch_list_items[1].status = 7 })
  await refused(b => { b.videos = 'x' })
  assert.equal(await status(restore(app, 'not json')), 400)
  assert.equal(await status(restore(app, 'null')), 400)
})
