# Phase 1 · 媒体源与播放层抽象方案

> 生成日期：2026-11-25
> 前置：Phase 0 Commit 1 已完成（commit `cf59d57`，branding → Linkle）
> 目标：把「一起听」扩展为「一起听 + 一起看」，并抽出统一的播放层，使 YouTube 等源可选**音频流**或**视频流**
> 范围：`D:\NRT-GIT\musicparty\MusicParty` + `D:\NRT-GIT\watchparty`（WatchParty 作为能力来源，不整体合并）

---

## 0. 执行摘要

### 0.1 最重要的发现：**MusicParty 已经有播放层抽象了**

初看之下需要从零设计，但实际扫描后发现 MusicParty 已经具备一套**可用的播放器引擎分派机制**：

```go
// backend-go/internal/platform/model.go:19-23
// PlayerType distinguishes native audio from embed players.
PlayerType string `json:"playerType,omitempty"`
// EmbedID is the platform-native video/track ID used to construct the embed.
EmbedID    string `json:"embedId,omitempty"`
```

现有取值（实测自 `internal/realtime/runtime.go:1318-1389`）：

| PlayerType | 含义 | URL | EmbedID |
|---|---|---|---|
| `audio` | 原生 `<audio>` 流 | `/api/{platform}/stream/{id}` | 空 |
| `youtube-embed` | YouTube IFrame 嵌入 | 空 | YouTube videoId |
| `soundcloud-widget` | SoundCloud Widget | 空 | SoundCloud trackId |

> ⚠️ **顺带发现一处陈旧注释**：`internal/platform/model.go:21,24` 的文档注释写的是 `"audio-url"`，但代码实际用的是 `"audio"`（全仓 17 处 `"audio"` vs 2 处 `"audio-url"`，后者**只存在于注释里**）。Phase 1 Step 2 顺手修正这两行注释，避免后来者踩坑。

前端分派在 `linkle-web/src/components/AudioEngine.vue`：

```vue
<YouTubePlayerAdapter v-if="useEmbed" />
<SoundCloudPlayerAdapter v-else-if="runtime.nowPlaying?.music.playerType === 'soundcloud-widget'" />
<NativeAudioPlayerAdapter v-else @youtube-fallback="useYouTubeFallback" />
```

**这意味着 Phase 1 不是「新建抽象」，而是「把已有的三档扩展成完整的媒体种类体系」**。工作量和风险都远低于预期。

### 0.2 方案要点

1. **保留 `playerType`**，扩展为受控枚举；新增 `video-embed` / `video-stream` 两档。
2. **新增 `mediaKind` 判别联合**，与 `playerType` 正交：
   - `mediaKind` = **这个源是什么**（音轨 / 视频 / 本地媒体文件）
   - `playerType` = **用什么引擎播**（原生音频 / iframe 嵌入 / 原生视频 / MKV 解码）
3. **YouTube 音频/视频二选一**做成**用户可表达的意图**，落在 `MediaSource` 上，而非运行时猜测。
4. **契约兼容策略**：现有 `playerType` / `embedId` / `url` 字段**全部保留**，只做**增量扩展**，旧客户端不受影响。

### 0.3 与 WatchParty 的关系

WatchParty 的 `MediaSource`（`server/core/protocol.ts:3-11`）是一个干净的 tagged union：

```typescript
export type MediaSource =
  | { kind: "openlist"; mediaId: string; title: string; container: string; displayPath?: string }
  | { kind: "http"; url: string; title?: string }
  | { kind: "hls"; url: string; title?: string }
  | { kind: "youtube"; videoId: string; title?: string };
```

**建议：借用这个 union 的「判别联合」形状，但只取其中与主线相关的变体**：

| WatchParty 变体 | 处理 | 理由 |
|---|---|---|
| `http` | ✅ 采纳 | 通用直链源（MP4/HLS 等），属于播放源范畴 |
| `hls` | ✅ 采纳 | 对应 `hls-video` 引擎 |
| `youtube` | ✅ 采纳 | 核心场景（音频/视频二选一） |
| `openlist` | ❌ **不采纳** | 媒体库不并入主线 |

即主线只需 `audio_track` / `video_track` / `media_file` 三类（§2.2）。**不把 MusicParty 现有的音乐平台塞进同一个 union**——它们已经由 `platform` 字段 + `DeriveKind()` 覆盖，强行合并会引发整个契约的重构。

## 0.4 阶段完成状态

| 阶段 | 目标 | 状态 | 注记 |
|---|---|---|---|
| **Phase 1-A** | 后端：模型抽象 | ✅ 完成 2026-11-25 | 新增 media domain、队列字段与契约 |
| **Phase 1-B** | 后端：YouTube 音视频分离 | ✅ 完成 2026-11-25 | 意图落队列、运行时选引擎，视频意图不被音频缓存覆盖 |
| **Phase 1-B2** | 前端：兜底 + 决策文档 | ✅ 完成 2026-11-25 | `video-embed` 走 YouTube embed 分派；设计决策已记录 |
| **Phase 1-C** | 前端：架构边界审计 | ✅ 审计完成 2026-11-29 | 前端早已是 Vue 3，不存在 React→Vue 迁移；审计产出缺口清单，**代码整改待排期** |
| **Phase 1-D** | 前端：播放器 + UI | ✅ 完成 2026-11-29 | 音视频切换 UI + 独立的 `VideoEmbedPlayerAdapter` / `NativeVideoPlayerAdapter` |
| **Phase 1-E** | MKV 移植 | ⏳ 待开始 | 可与 P1-C 并行 |

> **Phase 1-C 完成说明**：P1-C 原写作「前端：Vue 重写」，但审计确认前端早已是 Vue 3
> （Vue 3 + Vite + Pinia + Vue Query），不存在 React → Vue 的迁移余量。P1-C 已重新定义为
> 「确认并收尾前端迁移，使现有 Vue 应用满足 Go-first 边界」。本轮完成**只读审计**，
> 七条边界中六条符合，发现 1 处真实缺口（`useLikedSongsStore` 绕过 Vue Query）
> 与 5 个死代码文件。整改代码尚未实施，见 `docs/phase1c-frontend-architecture-audit.md`。

> **Phase 1-D 完成说明**：P1-D 已落地（commit `0b997bb` + 结构对齐提交）。前端现在按
> `playerType` 分派到五个独立引擎（`youtube-embed` / `video-embed` / `native-video` /
> `soundcloud-widget` / `native-audio`），并提供「听音频 / 看视频」切换 UI。详见
> `docs/phase1d-completion-and-next-steps.md`。

---

## 1. 现状盘点

### 1.1 后端媒体模型

```go
// backend-go/internal/store/sqlite/models.go:74-96
type Music struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Artists    []string `json:"artists"`
	Duration   int64    `json:"duration"`
	Platform   string   `json:"platform"`
	CoverURL   string   `json:"coverUrl"`
	PlayerType string   `json:"playerType,omitempty"`
	EmbedID    string   `json:"embedId,omitempty"`
}

type PlayableMusic struct {
	// ... 同上
	URL        string `json:"url"`
	NeedsProxy bool   `json:"needsProxy"`
	PlayerType string `json:"playerType,omitempty"`
	EmbedID    string `json:"embedId,omitempty"`
}
```

### 1.2 现有平台

`internal/platform/` 下：`netease` / `bilibili` / `qq` / `soundcloud` / `youtube` / `subsonic` / `local`。

平台接口（`internal/platform/model.go`）实际有两个，都叫 `MediaSource` 的那个容易和本文档的概念混淆：

```go
// internal/platform/model.go:72-75 —— 注意：这是「上游平台」的接口，不是本文档的媒体源模型
type MediaSource interface {
	StreamURL(context.Context, string) (string, error)
	CoverURL(context.Context, string) (string, error)
}

// internal/platform/model.go:74-79 —— 搜索/歌单/歌词等能力
type Service interface {
	Name() string
	Available() bool
	Search(context.Context, string, int, int) ([]Music, error)
	// ...
}
```

> ⚠️ **命名冲突提醒**：`platform.MediaSource`（上游取流接口）与本文档建议的 `media.MediaSource`（媒体源描述）**同名不同义**。落地时建议把新的那个命名为 **`media.Source`** 或 **`media.MediaRef`**，避免 import 后产生混淆。这是 Step 1 落地前必须定名的一个决策点。

### 1.3 现有流端点

```go
// backend-go/internal/httpapi/media.go:66-74
r.Get("/api/youtube/stream/{videoId}", Adapt(api.youtubeStream))
r.Get("/api/soundcloud/stream/{trackId}", Adapt(api.soundCloudStream))
r.Get("/api/qq/stream/{songId}", Adapt(api.qqStream))
r.Get("/api/navidrome/stream/{songId}", Adapt(api.navidromeStream))
r.Get("/api/local/media/{songId}", Adapt(api.localMedia))
```

### 1.4 前端适配器

| 组件 | 职责 |
|---|---|
| `AudioEngine.vue` | 引擎分派（3 路） |
| `NativeAudioPlayerAdapter.vue` | 原生 `<audio>` |
| `YouTubePlayerAdapter.vue` | YouTube IFrame API |
| `SoundCloudPlayerAdapter.vue` | SoundCloud Widget API |
| `utils/audioEngine.ts` | `shouldUseYouTubeEmbed()` 判定 |

### 1.5 WatchParty 可复用的能力

> **范围声明**：OpenList 媒体库**不并入主线**——它只是当前为方便临时启用的旁支能力。后续处理播放源时再单独规划。因此本方案**不设计 OpenList 相关的媒体源、目录浏览或 catalog 审批**，`mediaKind` 也不包含 `catalog_item`。
> 若将来决定引入，只需按 §2.2 的判别联合形态新增一个 `MediaKind` 变体，不影响已有分支。

| 能力 | 位置 | 规模 | 复用方式 |
|---|---|---|---|
| 浏览器 MKV 解码 | `web/lib/mkv/*` | ~950 行 | **移植**（框架无关） |
| 房间 PIN / 访客只读 | `server/core/guest-access.ts` | 中 | 移植 |
| MPV handoff | `server/core/http/mpv-routes.ts` | 中 | 移植 |
| 字幕存储 | `server/media/subtitle-store.ts` | 中 | 移植 |
| 前端 UI | `web/components/room-player.tsx` | 1625 行 | ❌ **不移植**（React → Vue 重写） |
| ~~OpenList 媒体库~~ | `server/media/*` | 大 | ⏸ **不并入主线**，后续单独立项 |

---

## 2. 目标架构

### 2.1 两个正交维度

当前 `playerType` 把「源类型」和「播放引擎」混在一起：

```go
// runtime.go:1384 —— 硬编码推导
if music.Platform == "youtube" {
    playerType, embedID = "youtube-embed", music.ID
}
```

问题：同一个 YouTube 源既可能走音频流也可能走视频流，但 `playerType` 只能表达「这是 YouTube」，无法表达「我要看视频」。

**方案：拆成两个正交字段。**

```
┌─────────────────────────────────────────────────────────┐
│ mediaKind —— 源是什么（业务语义）                        │
│   audio_track | video_track | media_file               │
├─────────────────────────────────────────────────────────┤
│ playerType —— 用什么引擎播（技术实现）                   │
│   audio | video-embed | audio-embed | native-video |    │
│   mkv-video | hls-video | external-video                │
└─────────────────────────────────────────────────────────┘
```

### 2.2 判别联合

```go
// backend-go/internal/media/source.go（新增）

// MediaKind 标识媒体源的业务类别。
type MediaKind string

const (
	MediaKindAudioTrack MediaKind = "audio_track" // 音乐平台的音轨
	MediaKindVideoTrack MediaKind = "video_track" // 视频平台的视频（YouTube 等）
	MediaKindMediaFile  MediaKind = "media_file"  // 本地/远程媒体文件（MKV、MP4…）
	// 注意：不包含 catalog_item / openlist —— 媒体库不并入主线，
	// 后续处理播放源时再单独规划，届时按同一形态新增变体即可。
)

// MediaSource 是统一的媒体源描述。
//
// 现有 Music / PlayableMusic 字段保持不变；新增字段全部 omitempty，
// 保证旧客户端解析新消息时不报错。
type MediaSource struct {
	// ---- 身份（必填）----
	Kind      MediaKind `json:"kind"`
	Platform  string    `json:"platform,omitempty"` // netease / youtube / local / bilibili / qq …
	ID        string    `json:"id,omitempty"`

	// ---- 展示信息 ----
	Title      string   `json:"title,omitempty"`
	Artists    []string `json:"artists,omitempty"`
	DurationMs int64    `json:"durationMs,omitempty"`
	CoverURL   string   `json:"coverUrl,omitempty"`
	Container  string   `json:"container,omitempty"` // mkv / mp4 …

	// ---- 播放意图（新增，本次核心）----
	// PreferredStream 表达用户的点播意图，在源本身支持多种流时消歧。
	//   ""    = 由服务端按既有规则推导（向后兼容）
	//   "audio" = 强制音频流
	//   "video" = 强制视频流
	PreferredStream string `json:"preferredStream,omitempty"`

	// ---- 引擎解析结果（服务端下发）----
	PlayerType string `json:"playerType,omitempty"`
	EmbedID    string `json:"embedId,omitempty"`
	URL        string `json:"url,omitempty"`
	NeedsProxy bool   `json:"needsProxy,omitempty"`
}
```

### 2.3 扩展后的 PlayerType 枚举

| PlayerType | 引擎 | 适用源 | URL | EmbedID |
|---|---|---|---|---|
| `audio` | 原生 `<audio>` | 所有音轨源 | `/api/{platform}/stream/{id}` | — |
| `youtube-embed` | YouTube IFrame | YouTube 音轨/视频 | — | videoId |
| `soundcloud-widget` | SoundCloud Widget | SoundCloud 音轨 | — | trackId |
| **`video-embed`** | **通用 HTML5 video + iframe** | **视频流（首选）** | **可选直链** | **可选** |
| **`native-video`** | **原生 `<video>`** | **直链视频（HLS/MP4）** | **`/api/{platform}/stream/{id}`** | **—** |
| **`mkv-video`** | **libav.js + WebCodecs** | **MKV 文件** | **`/api/local/media/{id}`** | **—** |
| **`hls-video`** | **hls.js** | **HLS 流** | **直链** | **—** |
| `external-video` | 外链播放器 | 兜底 | 直链 | — |

> **兼容性**：前三档**保持原有字符串不变**，旧客户端行为不变。

### 2.4 YouTube 音频/视频二选一

这是用户提的核心诉求。设计如下：

#### 点播时携带意图

```typescript
// 前端点播 YouTube 链接
enqueue({
  platform: 'youtube',
  id: 'dQw4w9WgXcQ',
  title: '...',
  preferredStream: 'video',   // 用户选了「看视频」
})
```

#### 服务端消歧

```go
// internal/media/source.go
func (s *Resolver) Resolve(ctx context.Context, src MediaSource) (MediaSource, error) {
	resolved := src
	switch src.Kind {
	case MediaKindVideoTrack:
		// 用户明确要看视频 → 优先视频流
		if src.PreferredStream == "video" {
			resolved.PlayerType = "video-embed"
			resolved.EmbedID = src.ID
			resolved.URL = ""
			return resolved, nil
		}
		// 否则走既有逻辑（音频流 / IFrame 嵌入）
		return s.resolveTrack(src)
	}
	// ...
}
```

#### 前端表达

点播时给用户一个二选一开关：

```
┌─────────────────────────────────────┐
│  YouTube: Never Gonna Give You Up   │
│                                     │
│  ○ 听音频    ● 看视频               │
│                                     │
│         [ 加入队列 ]                │
└─────────────────────────────────────┘
```

**建议默认「听音频」**——因为 MusicParty 的主场景是音乐派对，看视频是新增能力。

#### 状态同步

`preferredStream` 存在 `QueueItem` 里（因为是**点的哪一项**，属于队列状态），通过既有 `queue.patch` / `player.state` 消息下发，不新增消息类型。

### 2.5 Phase 1-B2：前端兜底与决策文档化

P1-B2 仅补齐当前契约的防御性分派，不实现完整视频播放器、播放中途切换或选择 UI。
前端 `shouldUseYouTubeEmbed()` 将 `video-embed` 分派到现有 YouTube iframe adapter，避免空 URL 被交给原生音频播放器而静默失败。

**设计决策：**

1. 当前只在曲目开始时选择一次引擎，没有播放中途切换，所以 P1-A/B/B2 不额外 bump `playEpoch`。将来实现播放中途切换时，必须 bump `playEpoch` 让客户端重新对齐。
2. `RoomRuntime.prepareStartedYouTube()` 只为 `youtube-embed` 预热音频流缓存。`video-embed` 通过 iframe 播放，不需要后端音频缓存；此行为是有意设计。

---

## 3. 契约影响分析

### 3.1 契约是生成物

```
backend-go/internal/contractspec/frontend.go  →  contracts/go/*.schema.json
backend-go/internal/contractspec/generate.go  →  contracts/ws/*.json, contracts/http/openapi.yaml
                                              →  linkle-web/src/contracts/generated/*.ts
```

**契约永远不能手改**。改动路径：

```
1. 改 Go 源码（models.go / contractspec/frontend.go）
2. go run ./cmd/contractgen -repo ..
3. go run ./cmd/contractgen -check -repo ..   # 验证无漂移
4. go test ./internal/contractspec ./integration
```

### 3.2 具体改动点

| 位置 | 改动 | 影响 |
|---|---|---|
| `internal/store/sqlite/models.go` | `Music` / `PlayableMusic` 增加 `PreferredStream`、`Kind` | 新增字段 |
| `internal/contractspec/frontend.go:253` | `PlayableMusic` 契约行同步 | 生成 TS 同步 |
| `internal/httpapi/queue_payload.go` | `QueueItem` payload 增加 `preferredStream` | 队列契约 |
| `contracts/ws/*.schema.json` | 自动重生成 | — |
| `linkle-web/src/contracts/generated/models.ts` | 自动重生成 | — |

### 3.3 向后兼容策略

| 保障手段 | 说明 |
|---|---|
| `omitempty` | 所有新字段可选，旧客户端忽略 |
| `playerType` 旧值不变 | `audio` / `youtube-embed` / `soundcloud-widget` 语义不变 |
| `kind` 可选 | 缺失时按 `platform` 推导（见 §4.1） |
| `preferredStream` 可选 | 缺失时 = 服务端既有推导逻辑 |
| **不做 breaking change** | WS 消息类型、HTTP 路由**不新增不删除** |

---

## 4. 落地步骤

### 4.1 Step 1 · 引入 `MediaSource`（纯增量，零行为变化）

**目标**：建立类型，不改变任何现有行为。

```
新增 backend-go/internal/media/source.go：
  - MediaKind 常量
  - Source 结构体（注意命名，见 §9 决策点 8）
  - DeriveKind(platform string) MediaKind   // 无 kind 时按 platform 推导
```

```
修改 internal/store/sqlite/models.go：
  - Music 增加 Kind MediaKind `json:"kind,omitempty"`
  - PlayableMusic 增加 Kind + PreferredStream
```

```
修改 internal/httpapi/queue_payload.go / music_payload.go：
  - 输出新增字段（omitempty）
```

验证：`go build ./...` + 既有测试全绿 + `contractgen -check` 通过。

**风险**：极低。

### 4.2 Step 2 · 扩展 PlayerType 枚举

```
修改 internal/realtime/runtime.go:playableMusic()
  - 增加 "video-embed" / "native-video" / "mkv-video" 分支
  - 保持前三个旧值不变
```

**注意**：`playableMusic()` 目前是**大 switch**，建议同时重构为「平台注册表」模式，避免继续膨胀：

```go
// 现状：runtime.go:1362-1382
switch {
case music.Platform == "netease": ...
case music.Platform == "bilibili": ...
// 每加一个平台就多一个 case
```

```go
// 建议：平台自注册流 URL 构造器
type Platform interface {
    // ...
    StreamPath(id string) string   // 新增：返回 /api/xxx/stream/{id}
}
```

> 这也是后续**新增任何播放源**（含后续单独规划的媒体库源）的前置条件——否则每加一个源就要加一个 case。

验证：`go test ./internal/realtime` 全绿。

### 4.3 Step 3 · YouTube 音频/视频二选一（后端）

```
新增 internal/media/resolve.go：
  - Resolver.Resolve(ctx, MediaSource) (MediaSource, error)
  - 处理 PreferredStream == "video" → video-embed
```

```
修改 internal/httpapi/... enqueue 路径：
  - 接受 preferredStream 入参
  - 存入 QueueItem
```

验证：新增 Go 测试覆盖「视频意图 → video-embed」「无意图 → 保持旧行为」。

### Phase 1-D 的前置条件与范围

**前置条件：**
- P1-B2 前端兜底已完成并合入，`video-embed` 不再落入原生音频播放器。
- `playEpoch` 与 `video-embed` 缓存预热两项设计决策已文档化。

**P1-D 范围：**
- 实现真正的视频播放组件，使用 iframe 渲染 YouTube 等视频源。
- 在查询窗口或播放器控件中提供“听音乐 / 看视频”选择 UI。
- 若支持播放中途切换，引擎切换时 bump `playEpoch` 并验证多客户端重新对齐。

**完成状态：✅ 2026-11-29**

| 交付项 | 落地位置 |
|---|---|
| 音视频切换 UI | `components/ui/StreamModeToggle.vue`，接入 `SearchModal.vue` 与 `mobile/MobileSearchView.vue` |
| 用户偏好持久化 | `domains/playback/streamPreference.ts`，localStorage 键 `mp_preferred_stream` |
| 意图随入队上行 | `domains/realtime/roomCommandStore.ts` → `enqueue` / `enqueue.album` / `enqueue.playlist` |
| 可见视频面板 | `components/VideoEmbedPlayerAdapter.vue`（320×180，固定右下角） |
| 直链视频引擎 | `components/NativeVideoPlayerAdapter.vue`（原生 `<video>`） |
| 引擎分派 | `utils/audioEngine.ts` → `resolvePlaybackEngine()`，`components/AudioEngine.vue` |

### Phase 1-D 的设计决策

**决策 1：`playEpoch` 只在播放中途切换引擎时 bump**

当前实现只在**曲目开始时**根据队列里的 `preferredStream` 选一次引擎，播放过程中不切换引擎，
因此 P1-D **没有**新增 `playEpoch` bump 逻辑。这是有意设计，不是遗漏：

- 引擎切换会改变媒体元素的生命周期（`<audio>` ↔ iframe），中途切换必须 bump `playEpoch`，
  让所有客户端重新 seek 到新位置——这条规则已写在 §5「关于 `playEpoch` 的关键决策」。
- 未来若实现「播到一半从听音频切成看视频」，**必须**在该切换点 bump `playEpoch`，
  并补充多客户端重新对齐的同步测试。

**决策 2：YouTube IFrame 引擎被抽取为共享组合式函数**

`youtube-embed`（隐藏音频通道，1×1）与 `video-embed`（可见视频面板，320×180）使用**同一个**
IFrame 引擎实现，只是容器尺寸与是否显示画面不同。因此引擎逻辑抽取为
`composables/useYouTubeIframeEngine.ts`，两个适配器组件只负责渲染容器与尺寸。
这样音量、缓冲、错误码、播放上报等行为只有一份实现，不会出现两条通道行为漂移。

**决策 3：嵌入播放器的原生控件保持关闭**

`video-embed` 的 YouTube iframe 使用 `controls: 0`。房间时钟对暂停、跳转与播放状态是权威的，
本地 YouTube 控件会与共享状态相冲突。控件关闭后视频仍是可见的，用户通过房间的播放器控件操作。

**决策 4：`native-video` 分支目前无生产场景，但保留**

YouTube 是当前唯一支持视频嵌入的平台，`native-video`（直链视频 + 原生 `<video>`）没有实际数据来源。
保留该分支是为了让未来接入直链视频源时有一个与 iframe 通道**相互独立**的落点，
而不必再改动 `AudioEngine.vue` 的分派结构。

**决策 5：`video-embed` 不预热后端音频缓存**

`RoomRuntime.prepareStartedYouTube()` 仅为 `youtube-embed` 预热音频缓存。
`video-embed` 通过 iframe 播放，不需要后端音频流，此为有意设计（见 §2.5 决策 2）。

### 4.4 Step 4 · 前端表达与渲染

> ✅ **已于 Phase 1-D 完成（2026-11-29）**，以下为最终落地形态。

```
修改 linkle-web/src/components/AudioEngine.vue：
  - 按 resolvePlaybackEngine() 的结果分派到五个引擎之一
    - 'video-embed'       → VideoEmbedPlayerAdapter
    - 'native-video'      → NativeVideoPlayerAdapter
    - 'youtube-embed'     → YouTubePlayerAdapter
    - 'soundcloud-widget' → SoundCloudPlayerAdapter
    - 'native-audio'      → NativeAudioPlayerAdapter
```

```
新增 components/VideoEmbedPlayerAdapter.vue    # 可见视频面板（iframe）
新增 components/NativeVideoPlayerAdapter.vue    # 直链视频（原生 <video>）
新增 composables/useYouTubeIframeEngine.ts      # 共享的 YouTube IFrame 引擎
```

```
修改 点播弹窗 / 搜索结果：
  - YouTube 条目增加「听音频 / 看视频」开关（StreamModeToggle）
```

> ⚠️ 前端 UI 将整体重写，**这一步在重写中一并实现**即可，不必单独排期。
> P1-D 已经先落地了一版可用的实现，重写时按同一套 `playerType` 契约迁移即可。

### 4.5 Step 5 · WatchParty MKV 播放器移植

```
移植 web/lib/mkv/* → linkle-web/src/lib/mkv/     （~950 行，框架无关）
移植 web/components/mkv-player-adapter.tsx → Vue 组件
```

验证：浏览器端 MKV 播放（需要真实 WebCodecs 环境）。

### 4.6 Step 6 · 访客只读与字幕（轻量，可选）

```
移植 server/core/guest-access.ts      → 访客只读
移植 server/media/subtitle-store.ts   → internal/media/subtitle/
```

> **注意**：这里**不含 OpenList / 媒体库**。媒体库不并入主线，后续处理播放源时再单独规划。
>
> 这一步工作量中等但依赖少，可与 Step 5 并行。

---

## 4.7 明确不在本阶段范围

| 项 | 说明 |
|---|---|
| **OpenList 媒体库** | ❌ 不并入主线。当前只是临时启用的旁支能力，后续处理播放源时再单独规划。届时若引入，按 §2.2 形态新增 `MediaKind` 变体 + 新增 `platform` 实现即可，**不影响已有分支**。 |
| **catalog 审批流** | ❌ 同上（WatchParty `server/media/catalog-*.ts`） |
| **目录浏览 / 海报缓存** | ❌ 同上（WatchParty `server/media/library-browser.ts`） |
| **React UI 移植** | ❌ 前端用 Vue 重写 |

---

## 5. 风险与权衡

| # | 风险 | 等级 | 对策 |
|---|---|---|---|
| 1 | 契约变更连锁（生成物扩散） | 中 | 严格走 `contractgen` 流程，禁手改 |
| 2 | `playableMusic()` 大 switch 继续膨胀 | 中 | Step 2 顺带重构为注册表 |
| 3 | 视频流带宽/内存压力（大文件） | 中 | 视频流默认只在小房间开放；大文件走 MKV 直连 |
| 4 | YouTube IFrame 嵌入被禁（error 100/101/150） | 中 | 已有 `YOUTUBE_PLAYBACK_CAPABILITIES` 错误码体系，沿用 |
| 5 | `playEpoch` 语义冲突 | 低 | 当前仅在曲目开始时选引擎；未来支持播放中途切换时必须 bump `playEpoch` |
| 6 | 前端重写与 Phase 1 抢人 | 中 | Step 4 合并进前端重写 |
| 7 | 旧客户端收到新 playerType | 低 | 前端对未知 playerType 降级到 `audio` |

### 关于 `playEpoch` 的关键决策

当前阶段不支持播放中途切换引擎，只在 track start 时选定引擎，因此不需要额外 bump `playEpoch`。
若后续加入同一首歌播放中从音频切到视频或反向的能力，切换时**必须 bump `playEpoch`**，让所有客户端重新 seek 到新位置，并为该运行时切换补充同步测试。

```go
// internal/realtime/runtime.go:951 已有类似逻辑
// Every seek bumps the epoch so every client re-seeks.
```

---

## 6. 与前端重写的协同

> ⚠️ **本节原写作「前端将用 Vue 重写」，已过时。** 2026-11-29 审计确认前端早已是 Vue 3，
> 不存在 React → Vue 迁移。实际执行顺序如下：

```
1. Phase 1 Step 1-3（后端 + 契约）先落地并稳定        ✅ 已完成
2. 前端按 playerType 契约分派播放引擎                 ✅ 已完成（P1-D）
3. 前端架构边界审计（Go-first 七条边界）             ✅ 已完成 2026-11-29
4. 边界缺口整改 + JS→TS 迁移                         ⏳ 待排期
```

这样前端工作不会踩到「契约还在变」的坑——契约在第 1 步后已冻结。

---

## 7. 建议排期

| 阶段 | 内容 | 依赖 | 说明 |
|---|---|---|---|
| **P1-A** | Step 1 + Step 2（`MediaSource` + PlayerType 枚举） | 无 | 纯增量，可立即做 |
| **P1-B** | Step 3（YouTube 音频/视频二选一，后端） | P1-A | 需先定契约 |
| **P1-C** | 前端架构边界审计 + 整改 | P1-B 稳定后 | 已完成审计，整改待排期 |
| **P1-D** | Step 4（前端播放器） | P1-C | ✅ 已完成 2026-11-29 |
| **P1-E** | Step 5（MKV 移植） | P1-C | 可并行 |
| **P1-F** | Step 6（访客只读 + 字幕） | P1-E | 可并行 |

> **不在排期内**：OpenList 媒体库 / catalog 审批 / 目录浏览 —— 后续处理播放源时单独立项。

---

## 8. 给执行 Agent 的注意事项

1. **契约禁手改**。所有 `contracts/**` 和 `linkle-web/src/contracts/generated/**` 都由 `contractgen` 生成。改 Go 源码 → 重跑生成器 → 校验。
2. **先跑基线**。改动前先执行：
   ```powershell
   cd backend-go
   go build ./... && go test ./internal/realtime ./internal/httpapi ./internal/contractspec
   go run ./cmd/contractgen -check -repo ..
   ```
3. **新字段一律 `omitempty`**，保证旧客户端不受影响。
4. **不要改 `playerType` 已有三个取值**（`audio` / `youtube-embed` / `soundcloud-widget`）。
5. **引擎切换必须 bump `playEpoch`**，并写测试验证多客户端重新对齐。
6. **`playableMusic()` 的大 switch 是既有技术债**，Step 2 顺手重构，但**不要扩大改动范围**。
7. 前端 UI 正在重写，**Step 4 不要投入太多**——留给重写阶段。

---

## 9. 待确认决策

| # | 决策点 | 建议 | 影响 |
|---|---|---|---|
| 1 | YouTube 默认模式 | 默认「听音频」 | 点播体验 |
| 2 | `MediaSource` 是否替换现有 `Music`/`PlayableMusic` | **不替换**，并存 | 替换会波及整个契约 |
| 3 | `kind` 字段名 | `kind`（与 WatchParty 对齐） | 前端契约 |
| 4 | 视频流是否限制房间人数 | 建议限制（如 ≤4 人） | 带宽 |
| 5 | `preferredStream` 命名 | `preferredStream` | 契约 |
| 6 | ~~WatchParty 媒体库是否本阶段做~~ | ✅ **已定：不并入主线** | 后续处理播放源时单独立项 |
| 7 | MKV 移植是否等前端重写 | 并行做（框架无关） | 进度 |
| 8 | **新类型命名**（避免与 `platform.MediaSource` 冲突） | **`media.Source`** | Go 代码可读性 |
| 9 | `mediaKind` 是否也进契约 | 是（`kind` 字段） | 契约宽度 |

---

*文档由 Cursor 生成，基于 2026-11-25 的实际代码扫描（`cf59d57` 之后的工作区状态）。*
