# Handoff · Bilibili 视频支持（路径 A：`native-video` + 后端代理 DASH 视频轨）

**交接日期**：2026-11-30
**范围**：后端 + 前端功能实现
**基准提交**：`ed59ec1b`（分支 `NRT-Base`）
**性质**：实现任务。**先读 §0 和 §1 再动手**，这两个章节决定了方案边界。

---

## 0. 给接手 agent 的一句话

Bilibili 已经有完整的**音频**链路，但**完全没有视频能力**。本任务让 Bilibili 走
`native-video` 引擎（原生 `<video>` + 后端代理 DASH 视频轨），**复用已经写好的
`NativeVideoPlayerAdapter.vue`，前端几乎零改动**。

**最大的技术风险不是代码，是 Bilibili 的防盗链**：视频轨直链有 Referer 校验和时效性，
**必须由后端代理，绝不能把直链给前端**。

---

## 1. 为什么是路径 A（以及为什么不选其他路径）

### 已评估的三个路径

| 路径 | 结论 | 理由 |
|---|---|---|
| **A. `native-video` + 后端代理 DASH 视频轨** | ✅ **采用** | 复用已实现的 `NativeVideoPlayerAdapter.vue`；`native-video` 枚举值已在契约里；不碰 iframe 通道，风险隔离 |
| B. Bilibili 官方 iframe（`player.bilibili.com`） | ❌ | B 站对第三方嵌入限制极严（域名白名单 + Referer 校验）；且 API 与 YouTube IFrame API 完全不同，要写第四个引擎，抽象会破 |
| C. Bilibili 也用 `video-embed` | ❌ | `video-embed` 语义已绑定 YouTube IFrame API，硬塞会污染 `PlaybackEngine` 契约 |

### 关键事实：Bilibili 不是 iframe 源

Bilibili 的视频是 **DASH 分片流**（音视频分离）。后端 `bilibili.go:376-398` 已经解析到结构：

```go
Dash struct {
    Audio []struct {
        BaseURL string   `json:"baseUrl"`
        Backup  []string `json:"backupUrl"`
    } `json:"audio"`
} `json:"dash"`
DURL []struct {
    URL string `json:"url"`
} `json:"durl"`
```

但当前 `StreamURL()` **只取 `Dash.Audio[0]`**（`bilibili.go:392-394`），视频轨被丢弃。
本任务要做的核心就是**取到 `Dash.Video[0].BaseURL` 并代理出去**。

---

## 2. 现状：三处硬编码把 Bilibili 挡在门外

### 2.1 前端平台白名单

```12:14:linkle-web/src/domains/playback/streamPreference.ts
// Only YouTube carries a real video rendition. Every other platform is
// audio-only, so asking for video there would be a promise the runtime
// cannot keep.
const VIDEO_CAPABLE_PLATFORMS = new Set(['youtube'])
```

### 2.2 服务端平台分支

```1384:1392:backend-go/internal/realtime/runtime.go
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

### 2.3 视频引擎是 YouTube 专属的

`linkle-web/src/components/VideoEmbedPlayerAdapter.vue` 直接调用
`useYouTubeIframeEngine`，走 **YouTube IFrame API**（`https://www.youtube.com/iframe_api`）。
Bilibili 没有这套 API，所以**不能**复用它。

### 2.4 但 `native-video` 引擎已经写好了 ✅

```25:28:linkle-web/src/components/NativeVideoPlayerAdapter.vue
// The native video engine renders a direct video URL with a plain <video>
// element. No platform currently emits `native-video`; the engine exists so a
// direct-link source has a home that is independent of the iframe channel.
```

这个引擎**已经完整实现**了：
- 原生 `<video>` 渲染、`crossorigin`、`playsinline`、`preload="auto"`
- 房间时钟 seek 同步（`forceNextSyncSeek`）
- 250ms 进度回报（`player.setPlaybackPosition`）
- `playback.started` / `playback.stalled` / `playback.ended` / `playback.error` 上报
- 音量同步（`getEffectiveVolume`）
- 自动播放被拒时的「点击启用声音」按钮

**这是当初专门为「未来的直链视频源」预留的落点**（见
`docs/phase1d-completion-and-next-steps.md` 决策 4）。本任务让它落地。

---

## 3. 改动清单

### 3.1 后端 · 平台层：新增视频轨解析

**文件**：`backend-go/internal/platform/bilibili/bilibili.go`

新增一个方法，取 DASH 的视频轨：

```go
// VideoStreamURL resolves the DASH video rendition for a Bilibili video.
// The audio and video tracks are separate streams, so the audio URL cannot
// be reused for picture. The returned URL is short-lived and must not be
// handed to the browser directly: Bilibili rejects requests without a
// matching Referer.
func (s *Service) VideoStreamURL(ctx context.Context, bvid string) (string, error)
```

实现要点：
1. 复用现有的 `/x/web-interface/view` 拿 `cid`
2. 请求 `/x/player/playurl`，参数参考现有的 `StreamURL`：
   ```
   bvid, cid, fnval=16, qn=64
   ```
3. 从 `Dash.Video[0].BaseURL` 取视频轨（**注意字段名是 `Video` 不是 `Audio`**）
4. `Dash.Video` 为空时，降级考虑 `DURL`（部分老视频没有 DASH）
5. 找不到时返回明确错误，**不要**返回空字符串（上层会用 404 掩盖原因）

**参考现有实现**（`bilibili.go:361-399`）的 `StreamURL`，保持风格一致。

> ⚠️ `fnval=16` 请求的是 DASH。视频轨可能需要不同的 `fnval`（如 `4048` 才有更高清晰度）。
> **先用现有的 `fnval=16` 拿到能用的视频轨**，清晰度不是本任务目标。

### 3.2 后端 · HTTP 层：新增代理端点

**文件**：`backend-go/internal/httpapi/media.go`

```
r.Get("/api/bilibili/video/{bvid}", Adapt(api.bilibiliVideo))
```

**关键：Referer 必须精确到视频页**

现有的音频代理已经这么做了（`media.go:446-449`）：
```go
	if name == "bilibili" {
		headers.Set("Referer", "https://www.bilibili.com/video/"+id)
		headers.Set("User-Agent", "Mozilla/5.0")
	}
```

**视频轨的 Referer 校验更严**，必须带上视频 ID，不能只带域名。

**好消息**：`Proxy.ServeWithStatus` **已经完整支持 Range 透传**，
无需改代理层：

```26:28:backend-go/internal/media/proxy.go
	if value := r.Header.Get("Range"); value != "" {
		request.Header.Set("Range", value)
	}
```
并且会回传 `Content-Range` / `Accept-Ranges`（`proxy.go:49-58`），
所以 `<video>` 的**拖动进度条**能正常工作。这是本任务的关键利好。

**不要**把这个端点接进 `proxyPlatform` 的缓存路径 —— 视频文件大，
且 Bilibili 直链有时效性。要么单独实现，要么复用 `proxyPlatform` 但跳过缓存。
建议**单独实现一个精简版**（不碰 `api.cache`）。

### 3.3 后端 · 运行时：分派 `native-video`

**文件**：`backend-go/internal/realtime/runtime.go`（`playableMusic()`，约 1361-1401 行）

当前逻辑：
```go
	playerType := music.PlayerType
	embedID := music.EmbedID
	if music.Platform == "youtube" {
		if music.PreferredStream == mediasource.PreferredStreamVideo {
			playerType, embedID = "video-embed", music.ID
		} else {
			playerType, embedID = "youtube-embed", music.ID
		}
	} else if playerType == "" && music.Platform == "soundcloud" {
		playerType, embedID = "soundcloud-widget", music.ID
	}
	if playerType == "youtube-embed" || playerType == "video-embed" || playerType == "soundcloud-widget" {
		streamURL = ""
	}
```

**要改成**：
1. `music.Platform == "bilibili"` 且 `music.PreferredStream == video` →
   `playerType = "native-video"`，且 `streamURL` 指向 **新的视频端点**
   （`/api/bilibili/video/{id}`），**不是**现有的音频端点
2. `native-video` **不能**被加进那个「清空 streamURL」的列表
   —— 它和 `youtube-embed` 不同，**需要**一个可加载的 URL

> ⚠️ **这是最容易出错的地方**。`native-video` 与 `video-embed` 语义不同：
> `video-embed` 走 iframe 不需要 URL，`native-video` 走 `<video>` **必须有 URL**。

**建议的改法**：把平台分支从 `if/else` 改成更清晰的结构，例如：

```go
	switch {
	case music.Platform == "youtube":
		...
	case music.Platform == "bilibili" && music.PreferredStream == mediasource.PreferredStreamVideo:
		playerType = "native-video"
		streamURL = "/api/bilibili/video/" + escapedID
	case playerType == "" && music.Platform == "soundcloud":
		...
	}
```

### 3.4 后端 · 媒体种类

**文件**：`backend-go/internal/domain/media/source.go`

```37:47:backend-go/internal/domain/media/source.go
// DeriveKind keeps pre-kind queue entries compatible with the new model.
func DeriveKind(platform string) MediaKind {
	switch platform {
	case "youtube":
		return MediaKindVideoTrack
	case "local":
		return MediaKindMediaFile
	default:
		return MediaKindAudioTrack
	}
}
```

**注意**：`bilibili` 当前落到 `default` → `MediaKindAudioTrack`。
本任务**可以不改**这个函数（`kind` 与 `playerType` 是正交的两个概念，
`kind` 描述源的业务类别，`playerType` 描述用哪个引擎）。

但如果认为 Bilibili 视频源应当是 `video_track`，则需要加 `case "bilibili"`。
**这是一个判断题**：改了会影响 `kind` 的语义一致性。
建议**保持现状**，因为同一个平台既可以音频也可以视频，`kind` 描述不了这种二义性。
在提交说明里写清楚这个决定。

### 3.5 前端 · 平台白名单

**文件**：`linkle-web/src/domains/playback/streamPreference.ts`

```12:14:linkle-web/src/domains/playback/streamPreference.ts
const VIDEO_CAPABLE_PLATFORMS = new Set(['youtube'])
```

改为：
```ts
const VIDEO_CAPABLE_PLATFORMS = new Set(['youtube', 'bilibili'])
```

**同时更新上面的注释** —— 现有注释说「Only YouTube carries a real video rendition」，
这句话在改完后就是错的，注释与代码不一致比没注释更糟。

**影响面**：`platformSupportsVideo()` 被这两处消费，改完自动生效：
- `linkle-web/src/components/SearchModal.vue:73` → 切换器显隐
- `linkle-web/src/components/mobile/MobileSearchView.vue:95` → 切换器显隐

### 3.6 前端 · `NativeVideoPlayerAdapter.vue` —— 预期零改动

按上面的方案，`NativeVideoPlayerAdapter.vue` **不需要改**。

它通过 `withPlaybackToken(player.nowPlaying?.music)` 取 URL，
也就是直接用契约里的 `music.url`。只要后端把 `url` 指向新端点，前端就自动工作。

**但你必须验证这一点**（见 §5 验收点 6）。如果发现前端确实需要改，
说明后端契约或 `playableMusic()` 的实现与预期不符。

---

## 4. 契约

**预期不需要改契约**：
- `playerType` 已经是 `string`（可选字段），`"native-video"` 是合法值
- `backend-go/internal/platform/model.go:21` 的注释**已经**列出了 `"native-video"`
- `enqueue` 的 `preferredStream` 字段已存在
- `PlayableMusic.url` 已存在

```254:254:backend-go/internal/contractspec/frontend.go
export interface PlayableMusic extends Music { url: string; needsProxy: boolean; playerType?: string; embedId?: string }
```

**如果确实改了契约**（例如新增字段），必须走：

```powershell
cd backend-go
go run ./cmd/contractgen -repo ..
go run ./cmd/contractgen -check -repo ..
```

**禁止手改** `linkle-web/src/contracts/generated/` 下的文件。

---

## 5. 验收清单

### 5.1 后端单元测试

| # | 验证点 | 说明 |
|---|---|---|
| 1 | `VideoStreamURL` 能从 DASH 解析出视频轨 | 用 `httptest` mock playurl 响应 |
| 2 | `Dash.Video` 为空时降级到 `DURL` | 覆盖老视频格式 |
| 3 | 视频轨与音频轨解析结果**不同** | 证明没有误取 `Dash.Audio` |
| 4 | 找不到视频轨时返回明确错误 | 不是空字符串 |
| 5 | `playableMusic()` 在 `bilibili + video` 时返回 `playerType == "native-video"` | 照抄 `youtube_playback_test.go:78-93` 的结构 |
| 6 | `playableMusic()` 在 `bilibili + audio` 时**保持原有行为** | `playerType` 为空、`url` 指向音频端点 |
| 7 | `playableMusic()` 在 `bilibili + video` 时 `url` 指向**视频**端点 | 不是音频端点 |

**参考现有测试**：`backend-go/internal/realtime/youtube_playback_test.go`

### 5.2 端到端手测

| # | 步骤 | 预期 |
|---|---|---|
| 8 | 后端日志确认代理请求带了正确 Referer | `Referer: https://www.bilibili.com/video/{bvid}` |
| 9 | 直接 curl 新端点 | `curl -H "Referer: https://www.bilibili.com/video/BVxxx" -o /dev/null -w "%{http_code}" http://127.0.0.1:18081/api/bilibili/video/BVxxx` → 200 |
| 10 | 搜索弹窗选 Bilibili 平台 | 「听音频 / 看视频」切换器**应该可见** |
| 11 | 切「看视频」→ 加入队列 → 播放 | 右下角出现 320×180 视频面板 |
| 12 | 拖动视频进度条 | 能跳转（验证 Range 支持） |
| 13 | 切「听音频」→ 加入队列 → 播放 | 走**原生音频**（`/api/bilibili/stream/`），**不出现**视频面板 |
| 14 | 两个客户端 | 位置同步、暂停同步 |

### 5.3 质量门禁

```powershell
cd backend-go
go test ./...                                   # 全绿
go run golang.org/x/vuln/cmd/govulncheck@v1.6.0 ./...

cd ../linkle-web
pnpm typecheck      # 0 错误
pnpm lint           # 0 error
pnpm test:run       # 测试数只增不减
pnpm build          # 成功
```

**基线（2026-11-30，`ed59ec1b`）**：
```
backend-go: go test ./... 全绿
linkle-web:  typecheck ✅ / lint ✅ 0 error, 11 warning / test:run ✅ 285 passed / build ✅
```

---

## 6. 已知风险

| # | 风险 | 等级 | 对策 |
|---|---|---|---|
| 1 | **Bilibili 防盗链** | 高 | 必须后端代理，Referer 精确到视频页；发现 403 时先查 Referer 再查直链时效 |
| 2 | **DASH 直链有时效** | 中 | `VideoStreamURL` 每次都重新解析，不要缓存 URL（可缓存 CID，但 CID 也随视频变） |
| 3 | **清晰度受限** | 低 | `fnval=16` 只拿到有限清晰度。本任务目标是「能看视频」，不是高画质 |
| 4 | **视频带宽** | 中 | 已在 `phase1-media-source-abstraction-plan.md` 风险表第 3 条：大文件走 MKV 直连；本任务不改这一点，但要在报告里提 |
| 5 | **`<video>` 的跨域要求** | 低 | `NativeVideoPlayerAdapter.vue` 已有 `crossorigin="anonymous"`；后端 `Access-Control-Allow-Origin: *` 已设（`proxy.go:57`） |
| 6 | **B 站需要 Cookie 才给高画质** | 低 | `headers()` 已带 `Cookie: cookieHeader(s.credential())`；无凭据时降级到低画质，不报错 |

---

## 7. 明确不做的事

1. ❌ **不改** `useYouTubeIframeEngine.ts` —— 那是 YouTube 专属通道
2. ❌ **不改** `VideoEmbedPlayerAdapter.vue` —— Bilibili 不走 iframe
3. ❌ **不实现**播放中途切换引擎（听↔看）—— 那是独立功能，
   且按既有决策**必须 bump `playEpoch`**（见 `phase1-media-source-abstraction-plan.md`）
4. ❌ **不做** Bilibili 官方 iframe 播放器 —— 见 §1 路径 B
5. ❌ **不改** `NativeVideoPlayerAdapter.vue`，除非 §5.2 第 11 项验证失败
6. ❌ **不手改** `contracts/generated/` 下的任何文件
7. ❌ **不碰** 移动端 UI 布局 —— 视频面板尺寸 320×180 是已知遗留，不在本任务范围

---

## 8. 提交建议

拆成两个提交，便于回滚：

```
1. feat(bilibili): resolve and proxy the DASH video rendition
   └─ backend-go/internal/platform/bilibili/bilibili.go
   └─ backend-go/internal/httpapi/media.go
   └─ backend-go/internal/realtime/runtime.go
   └─ 对应的 Go 测试

2. feat(frontend): offer the video stream toggle for Bilibili
   └─ linkle-web/src/domains/playback/streamPreference.ts
   └─ 前端测试（若有）
```

---

## 9. 相关文档

| 文档 | 用途 |
|---|---|
| `docs/phase1-media-source-abstraction-plan.md` | 音视频抽象总设计、`playerType` 枚举表、`playEpoch` 决策、风险表 |
| `docs/phase1d-completion-and-next-steps.md` | P1-D 交付物、`native-video` 保留理由（决策 4） |
| `docs/go-first-frontend.md` | 架构边界基准（**播放引擎边界**一节必读） |
| `docs/mobile-frontend-agent-guardrails.md` | 若验证涉及移动端 |
| `docs/local-verification-guide.md` | 本地起服务 |

## 10. 前序提交

```
ed59ec1b  refactor(frontend): migrate the layout, search and i18n islands to TypeScript
fc1fe514  refactor(frontend): migrate the remaining P0 modules to TypeScript
1f07e193  fix(frontend): extend the import-cycle guard to cover TypeScript and @/ imports
3db8c77e  docs: add a JS-to-TypeScript migration handoff for the remaining frontend JS inventory
```

## 11. 相关的并行任务

另有一个**独立的** YouTube 视频回归验证任务，见
`docs/handoff-youtube-video-regression.md`。两者**互不依赖**，可以并行，
但都涉及 `runtime.go` 的 `playableMusic()` 函数 —— 如果同时改，
**注意合并冲突**。
