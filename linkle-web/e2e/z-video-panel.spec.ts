import { expect, test, type Locator, type Page } from '@playwright/test'
import type { PlayableMusic, PlatformDescriptor } from '../src/contracts/generated/models'
import type { PlayerStateServerEnvelope } from '../src/contracts/generated/websocket'
import { decodeServerEnvelope } from '../src/transport/realtimeDecoder'

const frame = (page: Page) => page.locator('[data-video-mode]')
const picture = (page: Page) => frame(page).locator('.room-video-frame__picture')
const nowTab = /^(Now|播放)$/
const searchTab = /^(Search|搜索)$/
const queueTab = /^(Queue|队列)$/
const settingsButton = /^(Settings|设置)$/
const dockButton = /^(Dock picture|停靠画面)$/
const floatButton = /^(Float picture|浮动画面)$/
const hideButton = /^(Hide picture|收起画面)$/
const restoreButton = /^(Show picture|显示画面)$/
const videoOption = /^(Video|看视频)$/

const audioTrack: PlayableMusic = {
  id: 'fixture-audio', name: 'After hours', artists: ['Linkle Sessions'], platform: 'local',
  coverUrl: '', url: '', needsProxy: false, duration: 180_000, playerType: 'audio',
}
const nativeTrack: PlayableMusic = {
  ...audioTrack, id: 'fixture-video', name: 'Room picture', platform: 'bilibili', videoUrl: '/__video-fixture.webm',
  playerType: 'native-video', preferredStream: 'video',
}
const embeddedTrack: PlayableMusic = {
  ...nativeTrack, id: 'fixture-embed', platform: 'youtube', playerType: 'video-embed', embedId: 'fixture-embed',
}
const queueTrack = { ...nativeTrack, id: 'next', name: 'Up next' }
const longQueueTracks = [
  queueTrack,
  ...Array.from({ length: 23 }, (_, index) => ({ ...nativeTrack, id: `next-${index + 1}`, name: `Queue track ${index + 1}` })),
]

async function enterAsAdmin(page: Page, url = '/') {
  await page.goto(url)
  await page.getByRole('button', { name: '平台管理员登录' }).click()
  await page.getByLabel('管理员账号').fill(process.env.E2E_ADMIN_USERNAME || 'e2e-admin')
  await page.getByLabel('管理员密码').fill(process.env.E2E_ADMIN_PASSWORD || 'E2E-Password-2026!')
  await page.getByRole('button', { name: '平台管理员登录' }).click()
  await page.getByRole('button', { name: /Enter Lounge|进入 Lounge/ }).click()
  await expect(page.getByRole('button', { name: settingsButton })).toBeVisible({ timeout: 15_000 })
}

// Keep the real room connection and replace only its playback snapshot. The
// video, iframe, slots and controls all mount through their app entry points.
async function stubPlayback(page: Page, initialTrack = nativeTrack) {
  const platform: PlatformDescriptor = { id: 'bilibili', label: 'bilibili', supportsAlbumSearch: false, subsonic: false }
  await page.route('**/api/platforms?**', route => route.fulfill({ json: [platform] }))
  await page.route('**/api/music/lyric-detail/**', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ lyric: '[00:00.00]Room picture\n[00:01.00]Long queue fixture\n[00:02.00]Controls stay clear' }),
  }))
  await page.route('**/api/music/lyric/**', route => route.fulfill({
    contentType: 'text/plain',
    body: '[00:00.00]Room picture\n[00:01.00]Long queue fixture\n[00:02.00]Controls stay clear',
  }))
  await page.route('**/__video-fixture.webm', async route => {
    // A known frame for layout screenshots without upstream credentials.
    const bytes = await page.evaluate(async () => {
      const canvas = document.createElement('canvas')
      canvas.width = 640
      canvas.height = 360
      const ctx = canvas.getContext('2d')!
      const sky = ctx.createLinearGradient(0, 0, 0, 360)
      sky.addColorStop(0, '#101a37')
      sky.addColorStop(0.6, '#41486c')
      sky.addColorStop(1, '#bd8072')
      ctx.fillStyle = sky
      ctx.fillRect(0, 0, 640, 360)
      ctx.fillStyle = '#ffbd94'
      ctx.beginPath()
      ctx.arc(452, 137, 44, 0, 2 * Math.PI)
      ctx.fill()
      for (const [color, height] of [['#314669', 200], ['#192b49', 231], ['#101b30', 268]] as const) {
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.moveTo(0, height)
        for (let x = 0; x <= 640; x += 64) {
          ctx.lineTo(x, height + 32 * Math.sin(x / 88 + height) + 16 * Math.cos(x / 53))
        }
        ctx.lineTo(640, 360)
        ctx.lineTo(0, 360)
        ctx.fill()
      }
      const stream = canvas.captureStream(12)
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' })
      const chunks: Blob[] = []
      recorder.ondataavailable = event => chunks.push(event.data)
      const finished = new Promise<void>(resolve => recorder.addEventListener('stop', () => resolve(), { once: true }))
      recorder.start()
      const redraw = setInterval(() => ctx.fillRect(0, 359, 640, 1), 30)
      await new Promise(resolve => setTimeout(resolve, 280))
      recorder.stop()
      await finished
      clearInterval(redraw)
      for (const track of stream.getTracks()) track.stop()
      return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()))
    })
    await route.fulfill({ contentType: 'video/webm', body: Buffer.from(bytes) })
  })

  let track = initialTrack
  let snapshot: PlayerStateServerEnvelope | undefined
  let publish = () => { throw new Error('Room snapshot has not arrived') }
  await page.routeWebSocket('**/ws?**', socket => {
    const server = socket.connectToServer()
    server.onMessage(message => {
      const envelope = typeof message === 'string' ? decodeServerEnvelope(message) : undefined
      if (envelope?.type === 'player.state') {
        if (snapshot) return
        snapshot = envelope
        let version = envelope.payload.stateVersion - 1
        const state = envelope.payload
        publish = () => {
          version += 1
          const serverTimestamp = Date.now()
          const playEpoch = state.playEpoch + version - state.stateVersion + 1
          const payload: PlayerStateServerEnvelope['payload'] = {
            ...state, stateVersion: version, serverTimestamp, playEpoch, isLoading: false,
            isPaused: track.playerType !== 'video-embed',
            queue: longQueueTracks.map((music, index) => ({
              queueId: index === 0 ? 'fixture-up-next' : `fixture-queue-${index}`,
              music, status: 'READY',
              enqueuedBy: { publicId: 'fixture', name: 'Linkle Sessions', isGuest: false },
            })),
            nowPlaying: {
              music: track, queueId: track.id, playEpoch, currentPosition: 0, positionUpdatedAt: serverTimestamp,
              likedUserIds: [], likeMarkers: [], sessionState: 'ready',
            },
          }
          socket.send(JSON.stringify({ ...envelope, payload } satisfies PlayerStateServerEnvelope))
        }
        publish()
        return
      }
      if (envelope?.type === 'player.events' || envelope?.type === 'player.failed' || envelope?.type === 'queue.patch') return
      socket.send(message)
    })
  })
  return (next: PlayableMusic) => {
    track = next
    publish()
  }
}

async function expectReachable(...controls: Locator[]) {
  for (const control of controls) {
    await expect(control).toBeVisible()
    await expect.poll(() => control.evaluate(element => {
      const { x, y, width, height } = element.getBoundingClientRect()
      const hit = document.elementFromPoint(x + width / 2, y + height / 2)
      return element === hit || element.contains(hit)
    }), { message: 'elementFromPoint must hit ' + control }).toBe(true)
  }
}

async function expectVisibleInteractiveReachable(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const viewport = { width: window.innerWidth, height: window.innerHeight }
    return Array.from(document.querySelectorAll<HTMLElement>('button, [role="button"], a, input'))
      .filter(element => {
        const rect = element.getBoundingClientRect()
        const style = getComputedStyle(element)
        return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
          && rect.right > 0 && rect.bottom > 0 && rect.left < viewport.width && rect.top < viewport.height
      })
      .filter(element => {
        const rect = element.getBoundingClientRect()
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
        return hit !== element && !element.contains(hit)
      })
      .map(element => `${element.tagName}.${element.className}`)
  }), { message: 'every visible room control must remain reachable' }).toEqual([])
}

async function expectInViewport(page: Page, element: Locator) {
  await expect(element).toBeVisible()
  await expect.poll(async () => {
    const box = await element.boundingBox()
    const viewport = page.viewportSize()
    if (!box || !viewport) return false
    const margin = 0.5
    return box.x >= -margin && box.y >= -margin
      && box.x + box.width <= viewport.width + margin && box.y + box.height <= viewport.height + margin
  }, { message: element + ' must fit in the viewport' }).toBe(true)
}

async function expectPicture(page: Page, mode: 'float' | 'anchored') {
  await expect(frame(page)).toHaveAttribute('data-video-mode', mode)
  await expectInViewport(page, picture(page))
  await expect.poll(async () => {
    const box = await picture(page).boundingBox()
    return box ? box.width / box.height : 0
  }).toBeCloseTo(16 / 9, 2)
  if (mode === 'anchored') {
    await expect.poll(() => frame(page).evaluate(el => getComputedStyle(el).clipPath.match(/^inset\((.*?)\)/)?.[1]?.split(' round ')[0])).toBe('0px')
  }
}

async function expectHidden(page: Page) {
  await expect(frame(page)).toHaveAttribute('data-video-mode', 'hidden')
  await expect(frame(page)).toHaveCSS('visibility', 'hidden')
  await expect(frame(page)).toHaveCSS('pointer-events', 'none')
}

async function checkMobileControls(page: Page) {
  const controls = page.locator('.mobile-now-playing-controls')
  await expectInViewport(page, controls)
  await expectInViewport(page, page.locator('.mobile-now-playing-progress'))
  await expectInViewport(page, page.locator('nav'))
  await expectReachable(page.getByLabel('播放进度', { exact: true }), ...await controls.getByRole('button').all(), ...await page.getByRole('tab').all())
}

async function checkSearch(page: Page) {
  const video = page.getByRole('radio', { name: videoOption })
  await expectReachable(page.getByRole('radio', { name: /^(Audio|听音频)$/ }), video)
  await video.click()
  await expect(video).toHaveAttribute('aria-checked', 'true')
}

async function screenshot(page: Page, name: string) {
  if (process.env.E2E_VIDEO_SCREENSHOTS !== '1') return
  await page.screenshot({ path: '.tmp/video-layouts/' + name + '.png', animations: 'disabled' })
}

test.describe('desktop room picture', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('floats, snaps below the top bar, docks, collapses and restores the grid', async ({ page }) => {
    const changeTrack = await stubPlayback(page)
    await enterAsAdmin(page)
    const frameVideo = frame(page).locator('video')
    await expect(frameVideo).toHaveJSProperty('readyState', 4)
    const videoNode = await frameVideo.elementHandle()
    const search = page.locator('.desktop-top-bar__search')
    const topBar = page.locator('.desktop-top-bar__actions')
    const topControls = [
      topBar.getByRole('button', { name: /^(Active users|活跃用户)$/ }),
      topBar.getByRole('button', { name: /^(Toggle theme|切换主题)$/ }),
      topBar.getByRole('button', { name: settingsButton }),
      search,
    ]
    const queue = page.locator('[data-queue-id="fixture-up-next"]')
    const seek = page.locator('.np-seek-bar')
    const play = page.locator('.player-play-button')
    const originalLayout = await page.evaluate(() => localStorage.getItem('mp-layout-v1'))
    const checkDesktop = async () => {
      await expectReachable(...topControls, seek, play)
      if (await queue.count()) {
        await queue.hover()
        await expectReachable(...await queue.getByRole('button').all())
      }
      await search.click()
      await checkSearch(page)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toBeHidden()
      const lyrics = page.locator('.lyrics-shell')
      const lyricsControls = page.locator('.lyrics-controls')
      if (await lyrics.count() && await lyricsControls.count()) {
        await lyrics.hover()
        await expect(lyricsControls).toHaveClass(/lyrics-controls--visible/)
      }
      await expectVisibleInteractiveReachable(page)
    }

    const snapCorner = async (x: number, y: number, screenshotName: string) => {
      const handle = page.locator('.room-video-toolbar__handle')
      const start = await handle.boundingBox()
      if (!start) throw new Error('Missing float drag handle')
      await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
      await page.mouse.down()
      await page.mouse.move(x, y, { steps: 8 })
      await page.mouse.up()
      await expectPicture(page, 'float')
      await page.locator('.qp-scroll').evaluate(element => { element.scrollTop = element.scrollHeight })
      await page.locator('[data-queue-id]').last().hover()
      await checkDesktop()
      await screenshot(page, screenshotName)
    }

    await expectPicture(page, 'float')
    await checkDesktop()
    await screenshot(page, 'desktop-1440x900-float')
    await snapCorner(20, 100, 'desktop-1440x900-float-top-left')
    await snapCorner(1420, 100, 'desktop-1440x900-float-top-right')
    await snapCorner(20, 840, 'desktop-1440x900-float-bottom-left')
    await snapCorner(1420, 840, 'desktop-1440x900-float-bottom-right')
    await page.setViewportSize({ width: 1280, height: 720 })
    await snapCorner(20, 100, 'desktop-1280x720-float-top-left')
    await snapCorner(1260, 100, 'desktop-1280x720-float-top-right')
    await snapCorner(20, 680, 'desktop-1280x720-float-bottom-left')
    await snapCorner(1260, 680, 'desktop-1280x720-float-bottom-right')
    await page.setViewportSize({ width: 1440, height: 900 })
    const handle = page.locator('.room-video-toolbar__handle')
    const start = await handle.boundingBox()
    if (!start) throw new Error('Missing float drag handle')
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
    await page.mouse.down()
    await page.mouse.move(1410, 44, { steps: 8 })
    await page.mouse.up()
    await expect(frame(page)).toHaveClass(/is-top/)
    const pictureTop = (await picture(page).boundingBox())!.y
    expect(pictureTop).toBeGreaterThanOrEqual((await topBar.boundingBox())!.y + (await topBar.boundingBox())!.height)
    await checkDesktop()

    await page.getByRole('button', { name: dockButton }).click()
    await expectPicture(page, 'anchored')
    await expect(queue).toHaveCount(0)
    await expect(page.locator('.desktop-top-bar__actions').getByRole('button', { name: /Edit Layout|编辑布局/ })).toBeVisible()
    await expectReachable(page.getByRole('button', { name: floatButton }), page.getByRole('button', { name: hideButton }))
    await screenshot(page, 'desktop-1440x900-docked')
    await checkDesktop()
    await page.getByRole('button', { name: /Edit Layout|编辑布局/ }).click()
    await expect(queue).toBeVisible()
    await expectPicture(page, 'float')
    await page.locator('.edit-toolbar').getByRole('button', { name: /Done|完成/ }).click()
    await expectPicture(page, 'anchored')

    await page.getByRole('button', { name: hideButton }).click()
    await expectHidden(page)
    await expect(queue).toBeVisible()
    await screenshot(page, 'desktop-1440x900-collapsed')
    await checkDesktop()
    await page.getByRole('button', { name: restoreButton }).click()
    await expectPicture(page, 'anchored')
    await page.getByRole('button', { name: floatButton }).click()
    await expectPicture(page, 'float')
    await page.setViewportSize({ width: 932, height: 430 })
    await expectPicture(page, 'float')
    await expectInViewport(page, play)
    await page.setViewportSize({ width: 1440, height: 900 })

    expect(await frameVideo.evaluate((element, original) => element === original, videoNode)).toBe(true)
    expect(await page.evaluate(() => localStorage.getItem('mp-layout-v1'))).toBe(originalLayout)
    await page.getByRole('button', { name: dockButton }).click()
    changeTrack(audioTrack)
    await expect(frame(page)).toHaveCount(0)
    await expect(page.locator('[data-video-slot="stage"]')).toHaveCount(0)
    await expect(queue).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('mp_video_layout'))).toBe('docked')
    await screenshot(page, 'desktop-1440x900-audio')
  })
})

test.describe('phone room picture', () => {
  test.use({ viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true })

  test('fits the artwork slot and keeps transport reachable at phone sizes', async ({ page }) => {
    await stubPlayback(page)
    await enterAsAdmin(page, '/?mobilePreview=1')
    await page.getByRole('tab', { name: nowTab }).click()
    await expect(frame(page).locator('video')).toHaveJSProperty('readyState', 4)
    for (const viewport of [{ width: 430, height: 932 }, { width: 390, height: 844 }, { width: 390, height: 667 }, { width: 932, height: 430 }]) {
      await page.setViewportSize(viewport)
      await expectPicture(page, 'anchored')
      const slot = page.locator('[data-video-slot="mobile-now"]')
      const slotBox = await slot.boundingBox()
      expect((await picture(page).boundingBox())?.width).toBeCloseTo(slotBox!.width, 1)
      await checkMobileControls(page)
      if (viewport.width !== 430) await screenshot(page, 'mobile-' + viewport.width + 'x' + viewport.height + '-now')
    }

    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: /^(Lyrics|歌词)$/ }).click()
    await expectHidden(page)
    await expectReachable(page.getByRole('dialog').getByRole('button', { name: /Close|关闭/ }))
    await page.getByRole('dialog').getByRole('button', { name: /Close|关闭/ }).click()
    await expectPicture(page, 'anchored')

    await page.getByRole('button', { name: settingsButton }).click()
    await expectHidden(page)
    await expectReachable(page.locator('.settings-center__close'))
    await page.locator('.settings-center__close').click()
    await expectPicture(page, 'anchored')
    await page.getByRole('tab', { name: searchTab }).click()
    await expectHidden(page)
    await checkSearch(page)
    await screenshot(page, 'mobile-390x844-search')
    await page.getByRole('tab', { name: queueTab }).click()
    await expectHidden(page)
    const row = page.locator('[data-queue-id="fixture-up-next"]')
    await expect(row).toBeVisible()
    const actions = await row.getByRole('button').all()
    expect(actions).toHaveLength(2)
    await expectReachable(...actions)
    await expect(page.getByRole('img', { name: /Queued as video|以视频模式加入队列/ }).first()).toBeVisible()
    await screenshot(page, 'mobile-390x844-queue')
  })

  test('keeps the same iframe across tabs and gives its sound prompt a separate row', async ({ page }) => {
    await page.route('https://www.youtube.com/iframe_api', route => route.fulfill({
      contentType: 'text/javascript',
      body: 'window.YT = { PlayerState: { PLAYING: 1, PAUSED: 2, BUFFERING: 3, ENDED: 0 }, Player: class {' +
        'constructor(id, options) { this.events = options.events; const iframe = document.createElement("iframe");' +
        'iframe.id = id; iframe.srcdoc = "<body style=background:black>"; document.getElementById(id).replaceWith(iframe);' +
        'queueMicrotask(() => this.events.onReady()); } setVolume() {} seekTo() {}' +
        'loadVideoById() { this.events.onStateChange({ data: 2 }); } cueVideoById() {} pauseVideo() {}' +
        'playVideo() { this.events.onStateChange({ data: 1 }); } getCurrentTime() { return 0; } getDuration() { return 180; } destroy() {}' +
        '} }; window.onYouTubeIframeAPIReady();',
    }))
    await stubPlayback(page, embeddedTrack)
    await enterAsAdmin(page)
    await page.getByRole('tab', { name: nowTab }).click()
    await expectPicture(page, 'anchored')
    const iframe = frame(page).locator('iframe')
    const original = await iframe.elementHandle()
    await iframe.evaluate(el => { el.contentWindow!.name = 'room-video-frame-fixture' })

    const detached = page.locator('[data-video-gesture="detached"]')
    for (const tab of [searchTab, queueTab, /^(Chat|聊天)$/, /^(Members|成员)$/]) {
      await page.getByRole('tab', { name: tab }).click()
      await expectHidden(page)
      await expectReachable(detached, ...await page.getByRole('tab').all())
      const promptBox = (await detached.boundingBox())!
      expect(promptBox.y + promptBox.height).toBeLessThanOrEqual((await page.locator('nav').boundingBox())!.y)
      if (tab === searchTab) await checkSearch(page)
      if (tab === queueTab) {
        const row = page.locator('[data-queue-id="fixture-up-next"]')
        await expect(row).toBeVisible()
        const actions = await row.getByRole('button').all()
        expect(actions).toHaveLength(2)
        await expectReachable(...actions)
      }
    }
    await detached.click()
    await expect(detached).toHaveCount(0)
    await page.getByRole('tab', { name: nowTab }).click()
    await expectPicture(page, 'anchored')
    await checkMobileControls(page)
    expect(await iframe.evaluate((element, previous) => element === previous && element.contentWindow?.name === 'room-video-frame-fixture', original)).toBe(true)
  })
})
