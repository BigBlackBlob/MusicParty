import http from 'node:http'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { WebSocketServer } = require('../linkle-web/node_modules/ws')

const PORT = Number(process.env.MOCK_BACKEND_PORT || 8080)

// --- Demo Users ---
const CURRENT_USER = {
  publicId: 'demo-user-1',
  username: 'nirotiy',
  displayName: 'Nirotiy',
  role: 'admin',
  guest: false,
  enabled: true,
  lastLoginAt: Date.now() - 600_000,
  isAdmin: true
}

const ONLINE_USERS = [
  { publicId: 'demo-user-1', name: 'Nirotiy', isGuest: false },
  { publicId: 'demo-user-2', name: 'Mika', isGuest: false },
  { publicId: 'demo-user-3', name: 'Kenji', isGuest: false },
  { publicId: 'demo-user-4', name: 'Guest_92', isGuest: true }
]

// --- Demo Songs & Covers ---
const COVER_PALETTES = {
  'song-1': ['#1c3b36', '#71bd99', '#0b1815', 'M83'],
  'song-2': ['#2b2140', '#9f7aea', '#120d1d', 'TP'],
  'song-3': ['#1a2536', '#5ea2ef', '#0c121c', 'XX'],
  'song-4': ['#3c2419', '#e58e52', '#170d08', 'DP'],
  'song-5': ['#22332b', '#86c5a3', '#0e1713', 'BI'],
  'song-6': ['#341d2e', '#d678a8', '#150b12', 'KV'],
  'song-7': ['#1d323a', '#63c5da', '#0b1418', 'TY'],
  'song-8': ['#332c1a', '#d9b45a', '#151209', 'PB']
}

const SONGS = [
  {
    id: 'song-1',
    name: 'Midnight City',
    artists: ['M83'],
    duration: 243000,
    platform: 'netease',
    coverUrl: '/media/cover/song-1.svg',
    url: '',
    needsProxy: false
  },
  {
    id: 'song-2',
    name: 'Breathe',
    artists: ['Télépopmusik'],
    duration: 279000,
    platform: 'netease',
    coverUrl: '/media/cover/song-2.svg',
    url: '',
    needsProxy: false
  },
  {
    id: 'song-3',
    name: 'Intro',
    artists: ['The xx'],
    duration: 127000,
    platform: 'netease',
    coverUrl: '/media/cover/song-3.svg',
    url: '',
    needsProxy: false
  },
  {
    id: 'song-4',
    name: 'Digital Love',
    artists: ['Daft Punk'],
    duration: 301000,
    platform: 'netease',
    coverUrl: '/media/cover/song-4.svg',
    url: '',
    needsProxy: false
  },
  {
    id: 'song-5',
    name: 'Flume',
    artists: ['Bon Iver'],
    duration: 219000,
    platform: 'netease',
    coverUrl: '/media/cover/song-5.svg',
    url: '',
    needsProxy: false
  },
  {
    id: 'song-6',
    name: 'Nightcall',
    artists: ['Kavinsky'],
    duration: 258000,
    platform: 'netease',
    coverUrl: '/media/cover/song-6.svg',
    url: '',
    needsProxy: false
  },
  {
    id: 'song-7',
    name: 'A Walk',
    artists: ['Tycho'],
    duration: 315000,
    platform: 'bilibili',
    coverUrl: '/media/cover/song-7.svg',
    url: '',
    needsProxy: false
  },
  {
    id: 'song-8',
    name: 'Sunset Lover',
    artists: ['Petit Biscuit'],
    duration: 237000,
    platform: 'local',
    coverUrl: '/media/cover/song-8.svg',
    url: '',
    needsProxy: false
  }
]

const SAMPLE_LRC = `[00:00.00]Waiting in a car
[00:08.50]Waiting for a ride in the dark
[00:16.20]The night city grows
[00:24.00]Look at the horizon glow
[00:32.40]Waiting in a car
[00:40.80]Waiting for a ride in the dark
[00:49.10]Drinking in the lounge
[00:57.50]Following the neon signs
[01:06.00]Waiting for a word
[01:14.20]Looking at the milky skyline
[01:23.00]The city is my church
[01:31.40]It wraps me in the sparkling twilight
[01:45.00](Instrumental synth solo)`

const SAMPLE_TRANSLATED_LRC = `[00:00.00]在车里静静等候
[00:08.50]在夜色中等待一程归途
[00:16.20]午夜之城渐次苏醒
[00:24.00]望向微光泛起的地平线
[00:32.40]在车里静静等候
[00:40.80]在夜色中等待一程归途
[00:49.10]在休息室小酌片刻
[00:57.50]循着霓虹灯牌的方向
[01:06.00]等待一句回应
[01:14.20]凝望如乳白色般的天际线
[01:23.00]这座城市是我的圣殿
[01:31.40]它用闪烁的暮色将我包裹
[01:45.00]（合成器间奏）`

const PLATFORMS = [
  { id: 'netease', label: '网易云音乐 (Demo)', supportsAlbumSearch: true, subsonic: false },
  { id: 'bilibili', label: 'Bilibili (Demo)', supportsAlbumSearch: false, subsonic: false },
  { id: 'local', label: '本地曲库 (Demo)', supportsAlbumSearch: false, subsonic: false }
]

const ROOMS = [
  {
    roomId: 'lounge',
    name: '深夜电台 Lounge',
    creatorPublicId: 'demo-user-1',
    createdAt: Date.now() - 86_400_000 * 7,
    privateRoom: false,
    system: true,
    onlineCount: 4,
    accessGranted: true
  },
  {
    roomId: 'citypop',
    name: 'City Pop 俱乐部',
    creatorPublicId: 'demo-user-2',
    createdAt: Date.now() - 86_400_000 * 2,
    privateRoom: false,
    system: false,
    onlineCount: 2,
    accessGranted: true
  }
]

// --- Mutable State ---
let stateVersion = 1
let queueVersion = 1
let playEpoch = 1
let isPaused = false
let isShuffle = false
let nowPlayingIdx = 0
let currentPositionMs = 42_000
let positionUpdatedAt = Date.now()
let queueSeq = 100

let queue = [
  { queueId: 'q-1', music: SONGS[1], enqueuedBy: ONLINE_USERS[1], status: 'queued' },
  { queueId: 'q-2', music: SONGS[2], enqueuedBy: ONLINE_USERS[0], status: 'queued' },
  { queueId: 'q-3', music: SONGS[3], enqueuedBy: ONLINE_USERS[2], status: 'queued' },
  { queueId: 'q-4', music: SONGS[4], enqueuedBy: ONLINE_USERS[1], status: 'queued' },
  { queueId: 'q-5', music: SONGS[5], enqueuedBy: ONLINE_USERS[0], status: 'queued' },
  { queueId: 'q-6', music: SONGS[6], enqueuedBy: ONLINE_USERS[3], status: 'queued' }
]

let likedUserIds = ['demo-user-1', 'demo-user-2']

function buildNowPlaying() {
  const music = SONGS[nowPlayingIdx % SONGS.length]
  const elapsed = isPaused ? 0 : Math.max(0, Date.now() - positionUpdatedAt)
  const pos = Math.min(music.duration, currentPositionMs + elapsed)
  return {
    music,
    currentPosition: pos,
    enqueuedById: 'demo-user-1',
    enqueuedByName: 'Nirotiy',
    likedUserIds: [...likedUserIds],
    likeMarkers: [24000, 51000],
    playEpoch,
    positionUpdatedAt: Date.now(),
    queueId: `np-${playEpoch}`,
    sessionState: isPaused ? 'ready' : 'playing'
  }
}

let roomPlaylists = [
  {
    id: 'rpl-1',
    roomId: 'lounge',
    name: '深夜电台精选',
    systemKey: null,
    description: '适合凌晨一点戴上耳机慢慢听的氛围与合成器流行。',
    coverUrl: '/media/cover/song-1.svg',
    sortOrder: 0,
    createdAt: Date.now() - 86_400_000 * 3,
    updatedAt: Date.now() - 3_600_000,
    tracks: [
      { id: 'rt-1', playlistId: 'rpl-1', music: SONGS[0], sortOrder: 0, createdAt: Date.now() - 500000, notes: '副歌后的萨克斯 solo 每次听都起鸡皮疙瘩。' },
      { id: 'rt-2', playlistId: 'rpl-1', music: SONGS[1], sortOrder: 1, createdAt: Date.now() - 400000, notes: 'Just breathe, everything slows down here.' },
      { id: 'rt-3', playlistId: 'rpl-1', music: SONGS[2], sortOrder: 2, createdAt: Date.now() - 300000, notes: '' },
      { id: 'rt-4', playlistId: 'rpl-1', music: SONGS[5], sortOrder: 3, createdAt: Date.now() - 200000, notes: '《亡命驾驶》开场神曲，雨夜开车必放。' },
      { id: 'rt-5', playlistId: 'rpl-1', music: SONGS[6], sortOrder: 4, createdAt: Date.now() - 100000, notes: '' }
    ]
  },
  {
    id: 'rpl-2',
    roomId: 'lounge',
    name: 'City Pop 漫游',
    systemKey: null,
    description: '霓虹、海风与复古节拍。',
    coverUrl: '/media/cover/song-4.svg',
    sortOrder: 1,
    createdAt: Date.now() - 86_400_000 * 2,
    updatedAt: Date.now() - 7_200_000,
    tracks: [
      { id: 'rt-6', playlistId: 'rpl-2', music: SONGS[3], sortOrder: 0, createdAt: Date.now() - 300000, notes: '人声切片与电钢琴衔接太丝滑了。' },
      { id: 'rt-7', playlistId: 'rpl-2', music: SONGS[7], sortOrder: 1, createdAt: Date.now() - 200000, notes: '' },
      { id: 'rt-8', playlistId: 'rpl-2', music: SONGS[4], sortOrder: 2, createdAt: Date.now() - 100000, notes: '' }
    ]
  }
]

let personalPlaylists = [
  {
    id: 'ppl-1',
    ownerPublicId: 'demo-user-1',
    name: '写代码循环',
    systemKey: null,
    description: '高专注度纯器乐与低人声干扰曲目。',
    coverUrl: '/media/cover/song-7.svg',
    sortOrder: 0,
    createdAt: Date.now() - 86_400_000 * 5,
    updatedAt: Date.now() - 1_800_000,
    tracks: [
      { id: 'pt-1', playlistId: 'ppl-1', music: SONGS[6], sortOrder: 0, createdAt: Date.now() - 300000, notes: '进入心流的固定开场曲。' },
      { id: 'pt-2', playlistId: 'ppl-1', music: SONGS[2], sortOrder: 1, createdAt: Date.now() - 200000, notes: '' },
      { id: 'pt-3', playlistId: 'ppl-1', music: SONGS[7], sortOrder: 2, createdAt: Date.now() - 100000, notes: '下午四点阳光斜照时听刚刚好。' }
    ]
  },
  {
    id: 'ppl-2',
    ownerPublicId: 'demo-user-1',
    name: '雨夜私藏',
    systemKey: null,
    description: '下雨天专属歌单。',
    coverUrl: '/media/cover/song-5.svg',
    sortOrder: 1,
    createdAt: Date.now() - 86_400_000 * 4,
    updatedAt: Date.now() - 9_600_000,
    tracks: [
      { id: 'pt-4', playlistId: 'ppl-2', music: SONGS[4], sortOrder: 0, createdAt: Date.now() - 200000, notes: '' },
      { id: 'pt-5', playlistId: 'ppl-2', music: SONGS[1], sortOrder: 1, createdAt: Date.now() - 100000, notes: '' }
    ]
  }
]

let likedSongs = [
  { id: 'lk-1', playlistId: 'liked', music: SONGS[0], sortOrder: 0, createdAt: Date.now() - 600000 },
  { id: 'lk-2', playlistId: 'liked', music: SONGS[3], sortOrder: 1, createdAt: Date.now() - 500000 },
  { id: 'lk-3', playlistId: 'liked', music: SONGS[5], sortOrder: 2, createdAt: Date.now() - 400000 }
]

let roomChat = [
  { id: 'cm-1', userId: 'demo-user-2', userName: 'Mika', content: '这首 Midnight City 前奏一响氛围就来了', timestamp: Date.now() - 180_000, type: 'text' },
  { id: 'cm-2', userId: 'demo-user-3', userName: 'Kenji', content: '后面我点了 Daft Punk 的 Digital Love 🎧', timestamp: Date.now() - 95_000, type: 'text' },
  { id: 'cm-3', userId: 'demo-user-1', userName: 'Nirotiy', content: '正好用来测试新的队列和歌单动效！', timestamp: Date.now() - 35_000, type: 'text' }
]

let publicChat = [
  { id: 'pm-1', userId: 'demo-user-2', userName: 'Mika', content: '欢迎来到 MusicParty 本地预览房间', timestamp: Date.now() - 300_000, type: 'text' }
]

function toSummary(pl) {
  return {
    id: pl.id,
    ownerPublicId: pl.ownerPublicId,
    roomId: pl.roomId,
    name: pl.name,
    systemKey: pl.systemKey ?? null,
    trackCount: pl.tracks.length,
    createdAt: pl.createdAt,
    updatedAt: pl.updatedAt,
    coverUrl: pl.coverUrl || pl.tracks[0]?.music?.coverUrl || '',
    description: pl.description || '',
    sortOrder: pl.sortOrder ?? 0
  }
}

function renderCoverSvg(id) {
  const [c1, c2, c3, label] = COVER_PALETTES[id] || ['#1c2e28', '#71bd99', '#0d1512', 'MP']
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${c1}"/>
      <stop offset="100%" stop-color="${c3}"/>
    </linearGradient>
    <radialGradient id="glow" cx="72%" cy="28%" r="60%">
      <stop offset="0%" stop-color="${c2}" stop-opacity="0.65"/>
      <stop offset="100%" stop-color="${c2}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="240" height="240" fill="url(#g)"/>
  <rect width="240" height="240" fill="url(#glow)"/>
  <circle cx="120" cy="120" r="64" fill="none" stroke="${c2}" stroke-opacity="0.28" stroke-width="1.5"/>
  <circle cx="120" cy="120" r="42" fill="none" stroke="${c2}" stroke-opacity="0.18" stroke-width="1"/>
  <text x="120" y="132" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="38" font-weight="700" letter-spacing="4" fill="#ffffff" fill-opacity="0.88">${label}</text>
</svg>`
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        resolve(raw ? JSON.parse(raw) : {})
      } catch {
        resolve({})
      }
    })
  })
}

function sendJson(res, data, status = 200) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  })
  res.end(status === 204 ? '' : JSON.stringify(data))
}

// --- HTTP Server ---
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`)
  const { pathname } = url
  const method = req.method || 'GET'

  // SVG cover art
  const coverMatch = pathname.match(/^\/media\/cover\/([^/]+)\.svg$/)
  if (method === 'GET' && coverMatch) {
    res.writeHead(200, { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'public, max-age=3600' })
    res.end(renderCoverSvg(coverMatch[1]))
    return
  }

  // Auth & Account
  if (method === 'GET' && pathname === '/api/account/status') return sendJson(res, { requiresSetup: false })
  if (method === 'GET' && pathname === '/api/account/me') return sendJson(res, CURRENT_USER)
  if (method === 'POST' && (pathname === '/api/account/guest' || pathname === '/api/account/login')) {
    const body = await readJsonBody(req)
    if (body.displayName) CURRENT_USER.displayName = body.displayName
    return sendJson(res, CURRENT_USER)
  }
  if (method === 'PUT' && pathname === '/api/account/profile') {
    const body = await readJsonBody(req)
    if (body.displayName) CURRENT_USER.displayName = body.displayName
    return sendJson(res, CURRENT_USER)
  }
  if (method === 'POST' && pathname === '/api/account/logout') return sendJson(res, null, 204)

  // Rooms
  if (method === 'GET' && pathname === '/api/rooms') return sendJson(res, ROOMS)
  if (method === 'POST' && pathname.match(/^\/api\/rooms\/[^/]+\/verify$/)) {
    const roomId = decodeURIComponent(pathname.split('/')[3])
    return sendJson(res, { roomId, accessGranted: true, expiresAt: Date.now() + 86_400_000 })
  }

  // Platforms & Search & Lyrics
  if (method === 'GET' && pathname === '/api/platforms') return sendJson(res, PLATFORMS)
  if (method === 'GET' && pathname.startsWith('/api/search/')) {
    const parts = pathname.split('/')
    const keyword = decodeURIComponent(parts.slice(4).join('/') || '').trim().toLowerCase()
    const list = keyword
      ? SONGS.filter((s) => `${s.name} ${s.artists.join(' ')}`.toLowerCase().includes(keyword))
      : SONGS
    return sendJson(res, list.length ? list : SONGS)
  }
  if (method === 'GET' && pathname.startsWith('/api/album/search/')) {
    return sendJson(res, [
      { id: 'alb-1', name: "Hurry Up, We're Dreaming", artist: 'M83', coverUrl: '/media/cover/song-1.svg', trackCount: 12 },
      { id: 'alb-2', name: 'Discovery', artist: 'Daft Punk', coverUrl: '/media/cover/song-4.svg', trackCount: 14 }
    ])
  }
  if (method === 'GET' && pathname.startsWith('/api/album/songs/')) return sendJson(res, SONGS.slice(0, 4))
  if (method === 'GET' && pathname.startsWith('/api/music/lyric-detail/')) {
    return sendJson(res, { lyric: SAMPLE_LRC, translatedLyric: SAMPLE_TRANSLATED_LRC })
  }
  if (method === 'GET' && pathname.startsWith('/api/music/lyric/')) {
    return sendJson(res, SAMPLE_LRC)
  }
  if (method === 'GET' && pathname.startsWith('/api/music/cover-color')) {
    return sendJson(res, { primary: '#1c3b36', secondary: '#0b1815', accent: '#71bd99' })
  }

  // Liked Songs
  if (method === 'GET' && pathname === '/api/me/liked-songs') return sendJson(res, likedSongs)
  if (method === 'POST' && pathname === '/api/me/liked-songs') {
    const body = await readJsonBody(req)
    const music = body.music || SONGS[0]
    const item = { id: `lk-${Date.now()}`, playlistId: 'liked', music, sortOrder: likedSongs.length, createdAt: Date.now() }
    likedSongs = [item, ...likedSongs.filter((t) => t.music.id !== music.id)]
    return sendJson(res, item)
  }
  if (method === 'DELETE' && pathname.startsWith('/api/me/liked-songs/')) {
    const trackId = decodeURIComponent(pathname.split('/').pop() || '')
    likedSongs = likedSongs.filter((t) => t.id !== trackId && t.music.id !== trackId)
    return sendJson(res, null, 204)
  }

  // Helper for Room & Personal Playlists CRUD
  const isPersonal = pathname.startsWith('/api/me/playlists')
  const roomPlMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/playlists(\/.*)?$/)
  if (isPersonal || roomPlMatch) {
    const listRef = isPersonal ? personalPlaylists : roomPlaylists
    const sub = isPersonal ? pathname.slice('/api/me/playlists'.length) : (roomPlMatch[2] || '')

    if (method === 'GET' && (sub === '' || sub === '/')) {
      return sendJson(res, listRef.map(toSummary))
    }
    if (method === 'POST' && (sub === '' || sub === '/')) {
      const body = await readJsonBody(req)
      const created = {
        id: `${isPersonal ? 'ppl' : 'rpl'}-${Date.now()}`,
        ...(isPersonal ? { ownerPublicId: CURRENT_USER.publicId } : { roomId: decodeURIComponent(roomPlMatch[1]) }),
        name: body.name || '新建歌单',
        systemKey: null,
        description: '',
        coverUrl: '',
        sortOrder: listRef.length,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        tracks: []
      }
      listRef.push(created)
      return sendJson(res, toSummary(created))
    }

    const parts = sub.split('/').filter(Boolean)
    const plId = decodeURIComponent(parts[0] || '')
    if (isPersonal && plId === 'liked' && parts[1] === 'tracks' && parts[3] === 'notes' && method === 'PATCH') {
      const trackId = decodeURIComponent(parts[2] || '')
      const body = await readJsonBody(req)
      const trk = likedSongs.find((t) => t.id === trackId)
      if (trk) trk.notes = body.notes ?? ''
      return sendJson(res, trk || {})
    }
    const pl = listRef.find((p) => p.id === plId)

    if (parts.length === 1) {
      if (method === 'PATCH' && pl) {
        const body = await readJsonBody(req)
        if (body.name) pl.name = body.name
        pl.updatedAt = Date.now()
        return sendJson(res, toSummary(pl))
      }
      if (method === 'DELETE') {
        const idx = listRef.findIndex((p) => p.id === plId)
        if (idx >= 0) listRef.splice(idx, 1)
        return sendJson(res, null, 204)
      }
    }
    if (!pl) return sendJson(res, { message: 'Playlist not found' }, 404)

    if (parts[1] === 'description' && method === 'PATCH') {
      const body = await readJsonBody(req)
      pl.description = body.description ?? ''
      pl.updatedAt = Date.now()
      return sendJson(res, toSummary(pl))
    }
    if (parts[1] === 'cover' && method === 'PUT') {
      pl.coverUrl = '/media/cover/song-2.svg'
      pl.updatedAt = Date.now()
      return sendJson(res, null, 204)
    }
    if (parts[1] === 'import' && method === 'POST') {
      const added = SONGS.slice(0, 2).map((music, i) => ({
        id: `imp-${Date.now()}-${i}`,
        playlistId: pl.id,
        music,
        sortOrder: pl.tracks.length + i,
        createdAt: Date.now(),
        notes: ''
      }))
      pl.tracks.push(...added)
      pl.updatedAt = Date.now()
      return sendJson(res, { accepted: true, addedCount: added.length, skippedCount: 0, tracks: pl.tracks })
    }
    if (parts[1] === 'tracks') {
      if (parts.length === 2 && method === 'GET') return sendJson(res, pl.tracks)
      if (parts.length === 2 && method === 'POST') {
        const body = await readJsonBody(req)
        const track = {
          id: `trk-${Date.now()}`,
          playlistId: pl.id,
          music: body.music || SONGS[0],
          sortOrder: pl.tracks.length,
          createdAt: Date.now(),
          notes: ''
        }
        pl.tracks.push(track)
        pl.updatedAt = Date.now()
        return sendJson(res, track)
      }
      if (parts[2] === 'batch' && method === 'POST') {
        const body = await readJsonBody(req)
        const musics = Array.isArray(body.musics) ? body.musics : []
        const added = musics.map((m, i) => ({
          id: `trk-${Date.now()}-${i}`,
          playlistId: pl.id,
          music: m,
          sortOrder: pl.tracks.length + i,
          createdAt: Date.now(),
          notes: ''
        }))
        pl.tracks.push(...added)
        pl.updatedAt = Date.now()
        return sendJson(res, { accepted: true, addedCount: added.length, skippedCount: 0, tracks: pl.tracks })
      }
      if (parts[2] === 'reorder' && method === 'POST') {
        const body = await readJsonBody(req)
        const ids = Array.isArray(body.trackIds) ? body.trackIds : []
        const byId = new Map(pl.tracks.map((t) => [t.id, t]))
        pl.tracks = ids.map((tid, i) => {
          const item = byId.get(tid)
          return item ? { ...item, sortOrder: i } : null
        }).filter(Boolean)
        pl.updatedAt = Date.now()
        return sendJson(res, null, 204)
      }
      const trackId = decodeURIComponent(parts[2] || '')
      if (parts[3] === 'notes' && method === 'PATCH') {
        const body = await readJsonBody(req)
        const trk = pl.tracks.find((t) => t.id === trackId)
        if (trk) trk.notes = body.notes ?? ''
        pl.updatedAt = Date.now()
        return sendJson(res, trk || {})
      }
      if (parts.length === 3 && method === 'DELETE') {
        pl.tracks = pl.tracks.filter((t) => t.id !== trackId)
        pl.updatedAt = Date.now()
        return sendJson(res, null, 204)
      }
    }
  }

  // Fallback 200 empty array/object so no stray endpoint blocks UI
  sendJson(res, [])
})

// --- WebSocket Server (/ws) ---
const wss = new WebSocketServer({ server, path: '/ws' })
const clients = new Set()

function send(ws, envelope) {
  if (ws.readyState === 1) ws.send(JSON.stringify(envelope))
}

function broadcast(envelope) {
  const raw = JSON.stringify(envelope)
  for (const ws of clients) {
    if (ws.readyState === 1) ws.send(raw)
  }
}

function makePlayerState(roomId = 'lounge') {
  return {
    type: 'player.state',
    roomId,
    payload: {
      historyCursor: 0,
      isLoading: false,
      isPauseLocked: false,
      isPaused,
      isShuffle,
      isShuffleLocked: false,
      isSkipLocked: false,
      nowPlaying: buildNowPlaying(),
      playEpoch,
      queue,
      queueEpoch: 'epoch-1',
      queueVersion,
      serverTimestamp: Date.now(),
      stateVersion
    }
  }
}

function sendControlAck(ws, roomId, requestId, mutationId, outcome = 'applied') {
  send(ws, {
    type: 'control.ack',
    roomId,
    requestId,
    payload: {
      mutationId,
      outcome,
      committed: { stateVersion, playEpoch, queueVersion }
    }
  })
}

wss.on('connection', (ws, req) => {
  clients.add(ws)
  const url = new URL(req.url || '/ws', `http://127.0.0.1:${PORT}`)
  const roomId = url.searchParams.get('room-id') || 'lounge'

  // Push initial handshake & authoritative snapshot
  send(ws, { type: 'server.hello', roomId, payload: { apiVersion: '1', minimumClientVersion: '0.0.0' } })
  send(ws, {
    type: 'user.me',
    roomId,
    payload: {
      publicId: CURRENT_USER.publicId,
      name: CURRENT_USER.displayName,
      role: CURRENT_USER.role,
      isGuest: false,
      isAdmin: true
    }
  })
  send(ws, { type: 'rooms.list', roomId, payload: ROOMS })
  send(ws, { type: 'users.online', roomId, payload: { roomId, revision: 1, users: ONLINE_USERS } })
  send(ws, makePlayerState(roomId))

  ws.on('message', (raw) => {
    let msg
    try {
      msg = JSON.parse(raw.toString('utf8'))
    } catch {
      return
    }
    const { type, requestId, payload = {} } = msg
    const activeRoom = msg.roomId || roomId

    switch (type) {
      case 'client.hello':
        send(ws, { type: 'server.hello', roomId: activeRoom, requestId, payload: { apiVersion: '1', minimumClientVersion: '0.0.0' } })
        break
      case 'sync.ping': {
        const now = Date.now()
        send(ws, {
          type: 'sync.pong',
          roomId: activeRoom,
          requestId,
          payload: {
            pingId: payload.pingId || 'ping',
            clientSendTime: payload.clientSendTime || now,
            serverReceiveTime: now,
            serverSendTime: Date.now()
          }
        })
        break
      }
      case 'player.resync':
        send(ws, makePlayerState(activeRoom))
        break
      case 'users.online':
        send(ws, { type: 'users.online', roomId: activeRoom, requestId, payload: { roomId: activeRoom, revision: 1, users: ONLINE_USERS } })
        break
      case 'chat.history.fetch':
        send(ws, { type: 'chat.history', roomId: activeRoom, requestId, payload: roomChat })
        break
      case 'public-chat.history.fetch':
        send(ws, { type: 'public-chat.history', roomId: activeRoom, requestId, payload: publicChat })
        break
      case 'chat.message': {
        const chatMsg = {
          id: `cm-${Date.now()}`,
          userId: CURRENT_USER.publicId,
          userName: CURRENT_USER.displayName,
          content: String(payload.content || ''),
          timestamp: Date.now(),
          type: 'text'
        }
        roomChat.push(chatMsg)
        broadcast({ type: 'chat.message', roomId: activeRoom, payload: chatMsg })
        break
      }
      case 'public-chat.message': {
        const chatMsg = {
          id: `pm-${Date.now()}`,
          userId: CURRENT_USER.publicId,
          userName: CURRENT_USER.displayName,
          content: String(payload.content || ''),
          timestamp: Date.now(),
          type: 'text'
        }
        publicChat.push(chatMsg)
        broadcast({ type: 'public-chat.message', roomId: activeRoom, payload: chatMsg })
        break
      }
      case 'control.toggle-pause': {
        const now = Date.now()
        if (!isPaused) {
          currentPositionMs = Math.min(SONGS[nowPlayingIdx % SONGS.length].duration, currentPositionMs + (now - positionUpdatedAt))
        }
        isPaused = !isPaused
        positionUpdatedAt = now
        stateVersion++
        sendControlAck(ws, activeRoom, requestId, payload.mutationId)
        broadcast(makePlayerState(activeRoom))
        break
      }
      case 'control.next': {
        if (queue.length > 0) {
          const nextItem = queue.shift()
          const foundIdx = SONGS.findIndex((s) => s.id === nextItem.music.id)
          nowPlayingIdx = foundIdx >= 0 ? foundIdx : (nowPlayingIdx + 1) % SONGS.length
          queueVersion++
        } else {
          nowPlayingIdx = (nowPlayingIdx + 1) % SONGS.length
        }
        playEpoch++
        stateVersion++
        currentPositionMs = 0
        positionUpdatedAt = Date.now()
        isPaused = false
        sendControlAck(ws, activeRoom, requestId, payload.mutationId)
        broadcast(makePlayerState(activeRoom))
        break
      }
      case 'control.previous': {
        nowPlayingIdx = (nowPlayingIdx - 1 + SONGS.length) % SONGS.length
        playEpoch++
        stateVersion++
        currentPositionMs = 0
        positionUpdatedAt = Date.now()
        isPaused = false
        sendControlAck(ws, activeRoom, requestId, payload.mutationId)
        broadcast(makePlayerState(activeRoom))
        break
      }
      case 'control.seek': {
        currentPositionMs = Math.max(0, Number(payload.positionMs || 0))
        positionUpdatedAt = Date.now()
        stateVersion++
        sendControlAck(ws, activeRoom, requestId, payload.mutationId)
        broadcast(makePlayerState(activeRoom))
        break
      }
      case 'control.toggle-shuffle': {
        isShuffle = !isShuffle
        stateVersion++
        sendControlAck(ws, activeRoom, requestId, payload.mutationId)
        broadcast(makePlayerState(activeRoom))
        break
      }
      case 'control.like': {
        if (!likedUserIds.includes(CURRENT_USER.publicId)) likedUserIds.push(CURRENT_USER.publicId)
        stateVersion++
        sendControlAck(ws, activeRoom, requestId, payload.mutationId)
        broadcast(makePlayerState(activeRoom))
        break
      }
      case 'control.unlike': {
        likedUserIds = likedUserIds.filter((id) => id !== CURRENT_USER.publicId)
        stateVersion++
        sendControlAck(ws, activeRoom, requestId, payload.mutationId)
        broadcast(makePlayerState(activeRoom))
        break
      }
      case 'queue.remove': {
        queue = queue.filter((q) => q.queueId !== payload.queueId)
        queueVersion++
        stateVersion++
        send(ws, { type: 'queue.mutation.ack', roomId: activeRoom, requestId, payload: { mutationId: payload.mutationId } })
        broadcast(makePlayerState(activeRoom))
        break
      }
      case 'queue.batch-remove': {
        const set = new Set(payload.queueIds || [])
        queue = queue.filter((q) => !set.has(q.queueId))
        queueVersion++
        stateVersion++
        send(ws, { type: 'queue.mutation.ack', roomId: activeRoom, requestId, payload: { mutationId: payload.mutationId } })
        broadcast(makePlayerState(activeRoom))
        break
      }
      case 'queue.top': {
        const idx = queue.findIndex((q) => q.queueId === payload.queueId)
        if (idx > 0) {
          const [item] = queue.splice(idx, 1)
          queue.unshift(item)
          queueVersion++
          stateVersion++
        }
        send(ws, { type: 'queue.mutation.ack', roomId: activeRoom, requestId, payload: { mutationId: payload.mutationId } })
        broadcast(makePlayerState(activeRoom))
        break
      }
      case 'queue.batch-top': {
        const set = new Set(payload.queueIds || [])
        const top = queue.filter((q) => set.has(q.queueId))
        const rest = queue.filter((q) => !set.has(q.queueId))
        queue = [...top, ...rest]
        queueVersion++
        stateVersion++
        send(ws, { type: 'queue.mutation.ack', roomId: activeRoom, requestId, payload: { mutationId: payload.mutationId } })
        broadcast(makePlayerState(activeRoom))
        break
      }
      case 'queue.reorder': {
        const from = queue.findIndex((q) => q.queueId === payload.queueId)
        let to = typeof payload.newIndex === 'number' ? payload.newIndex : -1
        if (to < 0 && payload.targetQueueId) {
          to = queue.findIndex((q) => q.queueId === payload.targetQueueId)
        }
        if (from >= 0 && to >= 0 && from !== to) {
          const [item] = queue.splice(from, 1)
          queue.splice(to, 0, item)
          queueVersion++
          stateVersion++
        }
        send(ws, { type: 'queue.reorder.ack', roomId: activeRoom, requestId, payload: { mutationId: payload.mutationId } })
        broadcast(makePlayerState(activeRoom))
        break
      }
      case 'queue.clear': {
        queue = []
        queueVersion++
        stateVersion++
        send(ws, { type: 'queue.mutation.ack', roomId: activeRoom, requestId, payload: { mutationId: payload.mutationId } })
        broadcast(makePlayerState(activeRoom))
        break
      }
      case 'enqueue': {
        const song = SONGS.find((s) => s.id === payload.musicId) || SONGS[0]
        const qItem = { queueId: `q-${++queueSeq}`, music: song, enqueuedBy: ONLINE_USERS[0], status: 'queued' }
        queue.push(qItem)
        queueVersion++
        stateVersion++
        send(ws, { type: 'enqueue.ack', roomId: activeRoom, requestId, payload: { accepted: true, count: 1, mutationId: payload.mutationId, queueId: qItem.queueId } })
        broadcast(makePlayerState(activeRoom))
        break
      }
      case 'enqueue.room-playlist':
      case 'playlist.enqueue': {
        const allPl = [...roomPlaylists, ...personalPlaylists]
        const pl = allPl.find((p) => p.id === payload.playlistId)
        const tracks = pl?.tracks || []
        for (const trk of tracks) {
          queue.push({ queueId: `q-${++queueSeq}`, music: { ...trk.music, url: '', needsProxy: false }, enqueuedBy: ONLINE_USERS[0], status: 'queued' })
        }
        queueVersion++
        stateVersion++
        send(ws, { type: 'enqueue.ack', roomId: activeRoom, requestId, payload: { accepted: true, count: tracks.length, mutationId: payload.mutationId } })
        broadcast(makePlayerState(activeRoom))
        break
      }
      case 'history.list':
        send(ws, { type: 'history.page', roomId: activeRoom, requestId, payload: { items: [], offset: 0, roomId: activeRoom, total: 0 } })
        break
      default:
        break
    }
  })

  ws.on('close', () => clients.delete(ws))
})

server.listen(PORT, () => {
  console.log(`Mock MusicParty backend running at http://localhost:${PORT} (REST + WS /ws)`)
})
