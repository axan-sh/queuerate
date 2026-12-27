// Made-up data for the tests and screenshots
(() => {
  const names = ['Pixel Kitchen', 'Orbit Weekly', 'Slow Travel', 'Code & Coffee', 'Mini Workshop', 'Deep Focus Radio']
  const colors = ['7c3aed', '0ea5e9', '16a34a', 'ea580c', 'db2777', '475569']
  const titles = ['One Pan, Three Dinners', 'What the New Moon Photos Show', 'A Week by Night Train', 'Refactoring Without Fear',
    'Building a Tiny Bookshelf', 'Two Hours of Rain Sounds']
  const time = (hoursAgo) => new Date(Date.now() - hoursAgo * 3600000).toISOString().slice(0, 19)
  const image = (i, w, h) => 'data:image/svg+xml,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#${colors[i]}"/><circle cx="${w / 2}" cy="${h / 2}" r="${h / 4}" fill="#fff" opacity=".3"/></svg>`)
  const statements = [
    ["INSERT OR REPLACE INTO account (id, email, display_name, google_id, created_at) VALUES (1, 'demo@example.com', 'Demo', 'demo', ?)", [time(0)]],
    ["INSERT INTO tags (name, color, created_at) VALUES ('Cooking', 'red', ?)", [time(0)]],
  ]
  names.forEach((name, i) => {
    statements.push(['INSERT INTO channels (id, yt_channel_id, title, description, thumbnail_url, priority, last_synced, uploads_checked_at, last_published_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [i + 1, `demo${i}`, name, 'A made-up channel', image(i, 88, 88), ['must_watch', 'good_watch', 'normal'][i % 3], time(1), time(1), time(1), time(1), time(1)]])
    for (let k = 0; k < 4; k++) {
      statements.push(['INSERT INTO videos (yt_video_id, channel_id, title, published_at, thumbnail_url, duration, dimension, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [`demo-${i}-${k}`, i + 1, k ? `${titles[i]}, Part ${k + 1}` : titles[i], time(k * 20 + i * 0.01), image(i, 320, 180),
          k === 1 ? 'PT45S' : `PT${8 + i * 3}M${10 + k}S`, k === 1 ? '405x720' : '1280x720', time(1), time(1)]])
    }
  })
  statements.push(['INSERT INTO channel_tags VALUES (1, 1)', []])
  localStorage.setItem('token', 'on-device')
  return QueuerateNative.batch(JSON.stringify(statements))
})()
