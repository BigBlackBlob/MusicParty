# YouTube 端到端验证 —— 解除阻塞的操作指导

本文件针对 `docs/youtube-regression-verification.md` 中被阻塞的验证项，给出**不依赖真实 YouTube 搜索 API key** 也能推进的完整路径。

> 结论先行：YouTube 的可用性门禁 (`youtube.go:34`) 只影响 **搜索目录** 与 **平台列举**，**不影响**「把一个已知 video ID 送进房间队列并播放」。因此真实搜索可以缺省，其余 21 项验证都可以推进。

---

## 1. 先纠正一个前提：API key 的影响范围比想象中窄

```34:34:backend-go/internal/platform/youtube/youtube.go
func (s *Service) Available() bool { return s.enabled && s.apiKey != "" }
```

这个门禁只有一个入口：`/api/platforms` 的列表渲染。

```340:346:backend-go/internal/httpapi/platforms.go
	for _, name := range []string{"netease", "bilibili", "youtube", "soundcloud", "qq", "local"} {
		if service := services[name]; service != nil && service.Available() {
			if !api.PlatformAllowed(r.Context(), name, sessionToken(r)) {
				continue
			}
			out = append(out, item{name, name, albumSearchSupported(name), false})
		}
	}
```

`Available()` 同时被 `authorizedPlatform` / `MediaSourceFor` 复用，所以**没有 key 时**：

| 能力 | 是否可用 | 依据 |
|---|---|---|
| `/api/platforms` 里出现 YouTube | ❌ | `Available()` 门禁 |
| 文本搜索 `/api/search/youtube/{kw}` | ❌ | `authorizedPlatform` → `Available()` |
| 直接链接/ID 解析 `Search()` | ⚠️ | 走 `fetchTrack` → 仍需 key 发 API 请求 |
| **队列播放（`video-embed` / `youtube-embed`）** | ✅ | `playableMusic()` 只看 `music.Platform` |
| **yt-dlp 音频回退** | ✅ | `PreResolveMedia` → `Download()`，不读 key |

关键在 `playableMusic()`：

```1385:1392:backend-go/internal/realtime/runtime.go
	if music.Platform == "youtube" {
		if music.PreferredStream == mediasource.PreferredStreamVideo {
			playerType, embedID = "video-embed", music.ID
		} else {
			playerType, embedID = "youtube-embed", music.ID
		}
	} else if playerType == "" && music.Platform == "soundcloud" {
		playerType, embedID = "soundcloud-widget", music.ID
	}
```

这里**完全不调用 YouTube 服务**，只看队列项自身的 `platform` 和 `preferredStream`。只要能把 `platform: "youtube"` 的条目塞进队列，引擎分派就是可验证的。

---

## 2. 三条可选路径（按推荐度排序）

### 路径 A（推荐）：真实 API key + 域名来源 —— 唯一能验证画面的路径

只有这条路径能真正证明「YouTube iframe 在正式域名来源下能播放」。

**A-1 申请 key**
到 Google Cloud Console → 启用 YouTube Data API v3 → 创建 API key。免费额度足够验证。

**A-2 注入 key**

编辑 `.env.local`（当前**该文件不存在**，需新建；`start-dev.sh` 会 `source` 它）：

```bash
YOUTUBE_ENABLED=true
YOUTUBE_API_KEY=AIzaSy...你的key...
```

> 注意：`start-dev.sh` 只从 `cookies.json` 读取 `neteaseCookie` / `bilibiliSessdata` / `navidrome.*`，
> **没有** `youtubeApiKey` 字段。所以必须走 `.env.local` 或环境变量，不能指望 cookies.json。

**A-3 域名映射**（解决 iframe origin 限制）

在 `C:\Windows\System32\drivers\etc\hosts` 追加（需管理员权限）：

```
127.0.0.1  linkle.local
```

**A-4 配置后端允许该来源**

`start-dev.sh` 的默认 `ALLOWED_ORIGINS` 只有 IP 和 localhost：

```162:162:start-dev.sh
  export ALLOWED_ORIGINS="${ALLOWED_ORIGINS:-http://127.0.0.1:$FRONTEND_PORT,http://localhost:$FRONTEND_PORT}"
```

需要额外导出：

```bash
export ALLOWED_ORIGINS="http://127.0.0.1:5173,http://localhost:5173,http://linkle.local:5173"
export BASE_URL="http://linkle.local:5173"
```

**A-5 配置 Vite 放行该 Host**（⚠️ 这一步容易被忽略，Vite 7 会直接 403）

Vite 7 的默认 `allowedHosts` 是空数组，会拦截非 IP / 非 localhost 的 Host：

```js
// vite 7.3.7 dist/node/chunks/config.js
const _serverConfigDefaults = Object.freeze({
	port: DEFAULT_DEV_PORT,
	strictPort: false,
	host: "localhost",
	allowedHosts: [],
	...
```

且 `isHostAllowedInternal` 只放行 IPv4/IPv6/`localhost`/`*.localhost`，自定义域名必须显式加入：

```js
	const hostname = extracted.value;
	if (hostname === "localhost" || hostname.endsWith(".localhost")) return true;
	for (const allowedHost of allowedHosts) {
		if (allowedHost === hostname) return true;
		if (allowedHost[0] === "." && (allowedHost.slice(1) === hostname || hostname.endsWith(allowedHost))) return true;
	}
	return false;
```

→ 需要在 `linkle-web/vite.config.ts` 的 `server` 段加 `allowedHosts`：

```ts
  server: {
    allowedHosts: ['linkle.local'],
    proxy: { /* 保持原样 */ }
  }
```

**A-6 用域名打开**

访问 `http://linkle.local:5173`，而不是 `http://127.0.0.1:5173`。

此时 `useYouTubeIframeEngine.ts` 的 IP 检测不会命中：

```163:167:linkle-web/src/composables/useYouTubeIframeEngine.ts
    const hostname = window.location.hostname
    const ipOrigin = /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.startsWith('[')
    const embedMessage = ipOrigin
      ? (zh ? 'YouTube 拒绝嵌入播放，当前通过 IP 地址访问，请改用域名打开页面。' : 'YouTube refused embedded playback from this IP address. Open this page using a domain name.')
```

且 `playerVars.origin` 会传 `http://linkle.local:5173`，YouTube 的 origin 校验即可通过。

> 📌 **WebSocket Origin 不需要额外放行**。后端 `OriginAllowed` 先比对
> `scheme://r.Host`（即 `http://linkle.local:5173`，与页面 origin 完全一致），
> 只有不匹配时才回退到 `ALLOWED_ORIGINS` 白名单。
> 前端 WS URL 也直接取 `window.location.host`：
>
> ```165:172:linkle-web/src/transport/realtimeClient.ts
>   buildUrl(authParams: Record<string, string> = {}): string {
>     const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
>     const url = new URL(`${protocol}//${window.location.host}/ws`)
> ```
>
> 所以 `ALLOWED_ORIGINS` 里的 `linkle.local` 条目是**双保险**，不是必需 —— 但建议保留，
> 因为 `start-dev.sh` 显式导出该变量，且其他部署形态可能走白名单。

> ⚠️ **不要**把 `allowedHosts: true` 提交进仓库 —— 它会关闭全部 Host 校验。
> 建议改成读环境变量，例如 `allowedHosts: process.env.VITE_ALLOWED_HOSTS?.split(',') ?? []`。

---

### 路径 B：假 key —— 能验证「分发」，不能验证「画面」

若拿不到真 key，可以塞一个占位值：

```bash
YOUTUBE_ENABLED=true
YOUTUBE_API_KEY=dummy-key-for-dispatch-verification
```

这样：

- ✅ `/api/platforms` 会出现 `youtube`，前端搜索面板能看到 YouTube 选项（可以验证 UI 分派）
- ✅ `enqueue` 时 `ResolvePlayable` → `fetchTrack` 会失败 → 收到 `player.failed` + `enqueue.nack(PLATFORM_FAILED)`，**这本身就是一条有效的错误路径验证**（对应清单第 20 条）
- ❌ 真实搜索无结果、真实视频无法入队

**结论：假 key 只能验证错误路径，不能验证主流程。** 别把它当成主路径的替代品。

---

### 路径 C：不配 key，用「房间歌单」直接注入 YouTube 条目 —— 可绕过搜索与解析

这是**唯一能在无 key 情况下验证播放分发与 iframe 挂载**的路径。

原理：`roomAddTrack` 只做结构校验，**不解析平台**：

```483:506:backend-go/internal/httpapi/playlists.go
func (api *PlaylistAPI) roomAddTrack(w http.ResponseWriter, r *http.Request) error {
	if err := api.roomAccess(r); err != nil {
		return roomAccessError(w, err)
	}
	var request struct {
		Music storesqlite.Music `json:"music"`
	}
	if err := decodeJSONBody(r, &request); err != nil {
		return badRequest("Invalid request body")
	}
	if !validPlaylistMusic(request.Music) {
		return badRequest("Invalid playlist music")
	}
	value, err := api.roomPlaylists.AddTrack(r.Context(), chi.URLParam(r, "roomId"), chi.URLParam(r, "playlistId"), &request.Music)
	...
```

而 `validPlaylistMusic` 只校验长度与必填：

```22:39:backend-go/internal/httpapi/music_payload.go
func validPlaylistMusic(music storesqlite.Music) bool {
	bounded := func(value string, min, max int) bool {
		length := len([]rune(value))
		return min <= length && length <= max
	}
	if !bounded(music.ID, 1, 128) || !bounded(music.Platform, 1, 64) || !bounded(music.Name, 1, 256) || !bounded(music.CoverURL, 0, 512) {
		return false
	}
	...
```

**步骤：**

1. `POST /api/rooms/{roomId}/playlists`，body `{"name":"yt-test"}` → 拿 `playlistId`
2. `POST /api/rooms/{roomId}/playlists/{playlistId}/tracks`，body：

```json
{
  "music": {
    "id": "dQw4w9WgXcQ",
    "name": "YT Regression Fixture",
    "artists": ["Regression"],
    "duration": 212000,
    "platform": "youtube",
    "coverUrl": "",
    "preferredStream": "video"
  }
}
```

3. 通过 UI 或 WS 发 `enqueue.room-playlist` 入队：

```json
{
  "type": "enqueue.room-playlist",
  "payload": { "playlistId": "<playlistId>", "mutationId": "<uuid>" }
}
```

`enqueueRoomPlaylist` 不做平台解析，直接取存储的 `Music` 入队：

```546:556:backend-go/internal/httpapi/websocket.go
	musics := make([]storesqlite.Music, len(tracks))
	for i := range tracks {
		musics[i] = tracks[i].Music
		// A stored track keeps its own intent unless the request overrides it.
		if request.PreferredStream != "" {
			musics[i].PreferredStream = request.PreferredStream
		}
	}
	items, err := runtime.EnqueueMany(ctx, session, musics, queueMutationID(session, request.MutationID), "room-playlist", request.PlaylistID)
```

> `preferredStream` 能原样往返：`storesqlite.Music` 有 `json:"preferredStream,omitempty"` 标签，
> 落库走 `marshalJavaJSON`（标准 `encoding/json`），因此 `"video"` 会被保留。

**路径 C 能验证：** 引擎分派、`video-embed` / `youtube-embed` 选择、`preferredStream` 意图保留、房间同步、iframe 生命周期、seek/pause/resume 同步、错误上报。
**路径 C 不能验证：** 真实 YouTube 搜索、真实视频元数据（标题/封面/时长）、yt-dlp 音频回退（无 key 时 `MediaSourceFor` 仍会被 `Available()` 拦住）。

> 💡 **个人歌单是等价替代**：访客可以 `POST /api/me/playlists` 创建歌单 →
> `POST /api/me/playlists/{id}/tracks/batch` 批量加曲目 →
> `POST /api/me/playlists/{id}/enqueue?roomId=lounge` 入队。
> 这条路同样不做平台解析，且 `preferredStream` 在 `Music` JSON 里原样往返。
> 两条路选一条即可，房间歌单更贴近「房间内共享歌单」的真实场景。

> 📌 **访客身份即可使用**，无需登录。房间歌单的读写只校验房间访问权（`roomAccess`），
> 而 Lounge 是公开房间，访客天然满足。`session.Guest` 的 403 只作用于
> 「 liked songs 」相关端点（`likeSong` / `unlikeSong` / `likedSongs`），
> **不影响** `roomCreate` / `roomAddTrack` / `userCreate` / `userAddBatch` / `userEnqueue`。

---

## 3. 域名路径的完整环境变量清单

```bash
# .env.local
YOUTUBE_ENABLED=true
YOUTUBE_API_KEY=<真实key>
ALLOWED_ORIGINS=http://127.0.0.1:5173,http://localhost:5173,http://linkle.local:5173
BASE_URL=http://linkle.local:5173
AUTH_MAX_ATTEMPTS=500
```

`AUTH_MAX_ATTEMPTS` 是必须的 —— 默认 `5/60s`，反复重跑会撞 429（交接文档已记录这个坑）。

---

## 4. 给验证 agent 的执行顺序

```
第 1 步  确认环境
           GET /api/platforms → 是否含 youtube
           未含 → 检查 YOUTUBE_ENABLED / YOUTUBE_API_KEY 是否真的被进程读到

第 2 步  （路径 A）配 hosts + allowedHosts + ALLOWED_ORIGINS
           用 http://linkle.local:5173 打开
           确认 Vite 没有返回 "Blocked request. This host ... is not allowed."

第 3 步  跑自动化基线
           cd linkle-web
           pnpm typecheck
           pnpm test:run src/components/YouTubePlayerAdapter.test.ts \
                         src/components/VideoEmbedPlayerAdapter.test.ts \
                         src/utils/audioEngine.test.ts
           pnpm test:e2e
           → 已知基线失败：视觉快照 diff（SHA256 27A6279F...）、z-local-queue:131 拖拽
           → 若见 429，属访客登录限流，等窗口过去或调 AUTH_MAX_ATTEMPTS

第 4 步  主流程（路径 A）
           搜索 "never gonna give you up" → 预期命中 dQw4w9WgXcQ
           分别以 audio / video 意图入队 → 检查 queue 项 preferredStream

第 5 步  播放与同步
           video 意图 → 断言 .video-embed-player-host 存在且内部 iframe 指向 youtube.com/embed/dQw4w9WgXcQ
           audio 意图 → 断言隐藏的 youtube-embed 通道挂载、可见 video 面板不出现
           测 pause / seek / volume / 切歌 / 断线重连

第 6 步  移动端 430×932
           video 意图下 iframe 不遮挡底部导航与播放控件
           旋转视口后保持比例

第 7 步  错误路径
           非法 ID / 私密视频 / 断网 → 断言一条 player.failed，不重复上报
           IP 来源打开 → 断言提示「请改用域名打开页面」（清单第 19 条）
```

---

## 5. 关键断言锚点（写自动化脚本时直接用）

| 想断言的东西 | 选择器 / 字段 |
|---|---|
| 可见视频面板挂载 | `.video-embed-player-host` |
| iframe 容器 | `#yt-video-player-container` |
| 当前曲目 ID | `player.nowPlaying.music.embedId` |
| 播放意图 | `player.nowPlaying.music.preferredStream` ∈ `audio` \| `video` |
| 服务端下发的引擎 | `player.nowPlaying.music.playerType` ∈ `youtube-embed` \| `video-embed` |
| 音频回退 URL | `player.nowPlaying.music.url` = `/api/youtube/stream/<id>` |

引擎分派表：

```1:7:linkle-web/src/components/AudioEngine.vue
<template>
  <VideoEmbedPlayerAdapter v-if="engine === 'video-embed'" />
  <NativeVideoPlayerAdapter v-else-if="engine === 'native-video'" />
  <YouTubePlayerAdapter v-else-if="engine === 'youtube-embed'" />
  <SoundCloudPlayerAdapter v-else-if="engine === 'soundcloud-widget'" />
  <NativeAudioPlayerAdapter v-else @youtube-fallback="useYouTubeFallback" />
</template>
```

> ⚠️ `playerType` **只来自服务端**。前端 `resolvePlaybackEngine` 不做任何推断，
> 它把服务端的 `playerType` 一对一映射成引擎名：
>
> ```33:40:linkle-web/src/utils/audioEngine.ts
> export function resolvePlaybackEngine(input: PlaybackEngineInput): PlaybackEngine {
>   if (input.playerType === 'video-embed') return 'video-embed'
>   if (input.playerType === 'native-video') return 'native-video'
>   if (input.playerType === 'soundcloud-widget') return 'soundcloud-widget'
>   if (input.playerType === 'youtube-embed') return 'youtube-embed'
>   if (shouldUseYouTubeEmbed(input)) return 'youtube-embed'
>   return 'native-audio'
> }
> ```
>
> 唯一的「前端兜底」是 `shouldUseYouTubeEmbed` 的第三条：当 `platform === 'youtube'`
> 且原生音频加载失败（`fallbackKey === playbackKey`）时，才退回 iframe 通道。
>
> → 所以验证时**只要断言服务端的 `playerType`**，就能确定引擎分派；
> 若观察到 `youtube-embed` 但 `preferredStream` 是 `video`，说明服务端分派有问题，
> 而不是因为前端兜底。

---

## 6. 明确排除的干扰项（不要误报为缺陷）

1. **IP 来源下 iframe 空白 / 提示"请改用域名打开"** —— 设计如此，见清单第 19 条，属于环境限制。
2. **yt-dlp 音频回退超时** —— 需要真实网络与 key，且 `youtubeReady` 走的是缓存命中路径，可能本来就拿不到。
3. **视觉快照 diff** —— 已确认是基线漂移（Chromium 151 vs 11 月 15 日基线），基线与当前 worktree 字节一致。
4. **429** —— 访客登录限流，非 YouTube 变更导致。
5. **`video-embed` 不预热音频缓存** —— 有意设计，见 `prepareStartedYouTube` 只处理 `youtube-embed`。

---

## 7. 报告必须记录的内容

沿用 `docs/youtube-regression-verification.md` 的报告格式，**额外**加三项：

- 使用的验证路径（A / B / C，或组合）
- 是否为域名来源；若非域名来源，哪些检查项因 origin 限制被跳过
- 若用了路径 C（注入歌单条目），明确标注「搜索与元数据未经真实上游验证」
