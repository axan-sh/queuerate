import { SCHEMA } from './schema.js'

const MAX_VARIABLES = 900 // SQLite on older phones allows 999 per statement

/** Date -> UTC text as stored in the database */
export const toDb = (date) => date.toISOString().slice(0, 19)

/** Stored or server text (UTC, usually without a timezone) -> Date */
export const fromDb = (text) => new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(text) ? text : `${text}Z`)

export const placeholders = (values) => values.map(() => '?').join(',')

export function* chunks(items, size) {
  for (let i = 0; i < items.length; i += size) yield items.slice(i, i + size)
}

/**
 * Queries used in more than one place.
 *
 * @param db `all(sql, args)` returns rows as objects. `batch([[sql, args], ...])` runs all
 *   statements in one transaction and returns how many rows each one changed.
 */
export function createStore(db) {
  db.batch(SCHEMA.map(sql => [sql, []]))

  const all = (sql, args = []) => db.all(sql, args)
  const get = (sql, args) => all(sql, args)[0]

  const store = {
    all,
    get,
    batch: (statements) => statements.length ? db.batch(statements) : [],
    run: (sql, args = []) => db.batch([[sql, args]])[0],

    account: () => get('SELECT * FROM account WHERE id = 1'),
    tags: () => all('SELECT * FROM tags ORDER BY name COLLATE NOCASE'),

    /** Channels with their tags and keywords, most important first */
    channels(where = '1', args = []) {
      const rows = all(
        `SELECT * FROM channels WHERE ${where}
         ORDER BY CASE priority WHEN 'must_watch' THEN 1 WHEN 'good_watch' THEN 2 WHEN 'normal' THEN 3 WHEN 'low' THEN 4 ELSE 5 END,
           title COLLATE NOCASE, id`, args)
      const byId = new Map(rows.map(row => [row.id, { ...row, tags: [], keywords: [] }]))
      if (byId.size) {
        for (const { channel_id, ...tag } of all(
          'SELECT ct.channel_id, t.* FROM channel_tags ct JOIN tags t ON t.id = ct.tag_id ORDER BY t.name COLLATE NOCASE'
        )) byId.get(channel_id)?.tags.push(tag)
        for (const { channel_id, ...keyword } of all('SELECT * FROM keywords ORDER BY id')) {
          byId.get(channel_id)?.keywords.push(keyword)
        }
      }
      return [...byId.values()]
    },

    /** Which of the YouTube video IDs are already stored */
    knownVideos(ytIds) {
      const known = new Set()
      for (const part of chunks(ytIds, MAX_VARIABLES)) {
        for (const row of all(
          `SELECT yt_video_id FROM videos WHERE yt_video_id IN (${placeholders(part)})`, part
        )) known.add(row.yt_video_id)
      }
      return known
    },
  }
  return store
}
