# Phase 1-A/B 验收报告与 Phase 1-B2 指示

> 生成日期：2026-11-25
> 评审者：Claude（Cursor）
> 适用对象：Sol High（后续执行）

---

## 一、P1-A + P1-B 验收结论：✅ 通过，可进入下一阶段

### 1.1 验收清单（全部我亲自跑过）

| 检查项 | 结果 | 备注 |
|---|---|---|
| `go build ./...` | ✅ exit 0 | backend-go 完全编译 |
| `go test ./internal/realtime` | ✅ ok 7.5s | 包括新增的 `YouTubeVideoPreferenceWinsOverReadyAudioCache` 测试 |
| `go test ./internal/httpapi` | ✅ ok 100.6s | 包括新增的 `ValidateQueuePayloadPreferredStream` 测试 |
| `go test ./internal/contractspec` | ✅ ok 2.6s | |
| `go test ./internal/domain/media` | ✅ ok | 新包（`MediaKind`, `PreferredStream`, `Source`, `DeriveKind()`） |
| `contractgen -check -repo ..` | ✅ 14 files | 所有契约文件校验通过 |
| 前端 `vue-tsc` typecheck | ✅ | 新增 `kind?` 和 `preferredStream?` 字段被正确接纳 |
| 前端单测 | ✅ 270/270 | 56 个测试文件全部通过 |
| `gofmt -l internal/` | ✅ 无输出 | 格式化检查通过 |
| `git diff --check` | ✅ exit 0 | 无尾部空格或其他空格问题 |

### 1.2 核心代码质量指标

**新增包** `internal/domain/media/`：
```go
// 2 个新的受控枚举
type MediaKind string              // "audio_track" | "video_track" | "media_file"
type PreferredStream string        // "audio" | "video"

// 1 个完整的媒体源描述
type Source struct {               // Kind, Platform, ID, Title, Artists, Duration, 
                                   // CoverURL, Container, PreferredStream, PlayerType, EmbedID, URL, NeedsProxy
}

// 1 个向后兼容的派生函数
func DeriveKind(platform string) MediaKind  // YouTube → video_track, Local → media_file, 其他 → audio_track
```

**关键业务逻辑修改** (`runtime.go:1318`, `runtime.go:1382-1395`)：
- YouTube 视频意图判断：**优先级正确** — `PreferredStream == "video"` 时**跳过**已就绪的音频缓存，强制选 `video-embed`
- 链式降级正确：缓存未就绪 → 意图 audio → 音频播放器（原有行为保持）

**WebSocket 和队列**：
- 入队校验（`queue_payload.go:76-86`）：`preferredStream` 只接受 `"audio"` 或 `"video"`，拒绝其他值或非字符串
- 队列项持久化：`Music` 和 `PlayableMusic` 的新字段都标记 `json:"...,omitempty"`，向后兼容

---

## 二、我额外验证的关键点（Sol 未在报告中覆盖）

### 2.1 ✅ `preferredStream` 确实能持久化

**关键发现**：写了临时探针测试 `TestAcceptancePreferredStreamSurvivesQueuePersistence`，验证了：

1. 入队时：`Music{PreferredStream: "video"}` → `playableMusic()` 推导出 `PlayerType: "video-embed"`
2. 存储时：`preferredStream` 和 `kind` 被 JSON 编码，落入 `room_playback_state.current_music_json`
3. 恢复时：房间重启后 `LoadPlaybackState()` 解析回 `PlayableMusic{PreferredStream: "video", PlayerType: "video-embed"}`

**为什么这很关键**：如果这里断了，用户点播"看 YouTube 视频"后房间重启，就会退化成音频。实测没断 ✅。

### 2.2 ✅ `video-embed` 不预热音频缓存（符合预期的设计）

**关键发现**：写了临时探针测试 `TestAcceptanceVideoEmbedIsNotPreResolved`，验证了：

```go
if track := r.state.CurrentMusic; r.prepareYouTube != nil && track != nil && track.PlayerType == "youtube-embed" {
    r.prepareYouTube(r.ctx, track.ID)
}
```

`video-embed` 不在判断里，所以**视频轨不会预热音频缓存**。这是**正确的**，因为：
- 视频轨走 iframe，不需要后端音频流
- 音频轨才需要缓存预热

**设计决策已确认**：这不是漏改，是有意为之。但当前代码没有注释说明，建议 P1-B2 补上。

---

## 三、发现的问题与缺陷

### ⚠️ 问题 1：前端目前收到 `video-embed` 会静默失败

**现象**：后端下发 `playerType: "video-embed"` + `url: ""` 时，前端会落到 `NativeAudioPlayerAdapter`，拿到**空 src**，表现为无声但不报错。

**根本原因**：前端播放器分派逻辑只认 `youtube-embed`：

```js
// linkle-web/src/utils/audioEngine.ts
export function shouldUseYouTubeEmbed(input: {
  platform: string | undefined
  playerType: string | undefined
  playbackKey: string
  fallbackKey: string
}) {
  return input.playerType === 'youtube-embed' || (...)
  // ❌ video-embed 没被认可，会被当作"未知"处理
}
```

**为什么这不是当前 bug**：
- P1-B 只产出了**后端**的媒体源抽象，**前端播放器不在范围内**
- 前端真正的 `video-embed` 渲染要在 P1-D 做（包括 iframe 嵌入、音频/视频二选一 UI 等）

**但是这会变成 bug**：一旦用户能在 P1-C（前端重写）中看到"选择观看视频"这个选项，前端如果不更新，用户选了会**无声**。

**约束**：在 P1-D 前，**必须添加一个前端兜底**，使未知 `playerType` 不会静默失败（见 P1-B2 §2.1）。

### ⚠️ 问题 2：陈旧的注释（Sol 已修正）

`backend-go/internal/platform/model.go:21,24` 的文档注释写的是 `"audio-url"`，但代码实际用的是 `"audio"`。Sol 已改为正确的值列表。✅

---

## 四、Sol 两个决策的确认

| Sol 的决策 | 验证结果 | 建议 |
|---|---|---|
| **「playEpoch 的运行时引擎切换逻辑未新增，本次只在曲目开始时依据队列意图选引擎」** | ✅ 正确且合理。方案 §5 提到的 `playEpoch` bump 是为「播放中途切换引擎」准备的。当前实现只在 track start 时选一次引擎，没有中途切换的场景，所以不 bump。 | **必须在文档中明确这个决策**，否则 P1-D 时会被误认为是遗漏。建议在 `phase1-media-source-abstraction-plan.md` 的「Phase 1-D」章节明确：「playEpoch 仅在播放中途切换引擎时才需要 bump；P1-B 阶段未引入中途切换，故不涉及」。 |
| **「`playableMusic()` 注册表重构尚未做，建议作为独立的小改动处理」** | ✅ 赞同。该重构会牵动平台流路径分派（`runtime.go:1362-1382` 那个 switch），混进来会放大回归面。保持独立是对的。 | 建议**后续作为单独 commit** 或 P1-E（MKV 移植）时一起做，不要提前拖进 P1-C/P1-D。 |

---

## 五、P1-B2 指示（约 0.5 天，高优先级）

**为什么需要 P1-B2**：P1-A/P1-B 完成了**后端**媒体源抽象，但**前端还无法正确消费** `video-embed` 这个新值。在进入 P1-C（大规模前端重写）之前，**必须关闭这个不对称点**，否则一旦 P1-C 给用户新增"选择观看视频"选项，前端会崩。

### 5.1 任务 1：前端未知 `playerType` 兜底（3 行代码 + 1 个测试）

**目标**：确保前端收到未认可的 `playerType` 时不会静默失败。

**方案**（二选一，推荐 A）：

**方案 A**（推荐）：在 `linkle-web/src/utils/audioEngine.ts` 中，把 `video-embed` 也视为 YouTube embed 通道
```js
// utils/audioEngine.ts
export function shouldUseYouTubeEmbed(input: {
  platform: string | undefined
  playerType: string | undefined
  playbackKey: string
  fallbackKey: string
}) {
  return input.playerType === 'youtube-embed' || input.playerType === 'video-embed' || (...)
  //                                           ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
}
```

**方案 B**：在 `AudioEngine.vue` 中新增 `v-else-if` 分支
```vue
<YouTubePlayerAdapter v-if="useEmbed || runtime.nowPlaying?.music.playerType === 'video-embed'" />
```

**测试**：修改或新增 1 个单测，验证 `video-embed` 被正确分派到 YouTube 渲染。

**理由**：当前 YouTube embed（`<iframe>`）能渲染 YouTube 视频，所以 `video-embed` 也能用同一通道。真正的视频播放器（带音频/视频切换 UI）是 P1-D 的工作。

### 5.2 任务 2：给 `runtime.go` 中的 `prepareStartedYouTube` 加注释

**位置**：`backend-go/internal/realtime/runtime.go:1845-1849`

**新增注释**（中英文任选）：
```go
// prepareStartedYouTube warms the YouTube audio cache for currently playing tracks.
// video-embed tracks are intentionally NOT pre-resolved here because they play from
// the iframe and do not require a cached audio stream. Only youtube-embed tracks
// (which use our native audio player with cached streams) need pre-warming.
func (r *RoomRuntime) prepareStartedYouTube() {
    if track := r.state.CurrentMusic; r.prepareYouTube != nil && track != nil && track.PlayerType == "youtube-embed" {
        r.prepareYouTube(r.ctx, track.ID)
    }
}
```

**理由**：设计决策明确，避免后人以为是遗漏。

### 5.3 任务 3：整理 commit（将 12 项改动拆成 2 个 commit）

当前 12 项改动全在工作区未提交。建议**按逻辑关系拆成 2 个 commit**：

**Commit 1**：`feat(media): add media kind and preferred stream to queue items`
- `internal/domain/media/source.go` + `source_test.go` （新文件）
- `internal/store/sqlite/models.go` → 新增 `Kind` 和 `PreferredStream` 字段
- `internal/httpapi/websocket.go` → 解析 `preferredStream`
- `internal/httpapi/queue_payload.go` → 校验 `preferredStream`
- `internal/httpapi/queue_payload_test.go` （新文件）
- 契约文件同步更新

**Commit 2**：`feat(realtime): resolve video intent to the video embed engine`
- `internal/realtime/runtime.go` → 增加视频意图判断、engine 选择、kind 派生
- `internal/realtime/youtube_playback_test.go` → 新增 `TestYouTubeVideoPreferenceWinsOverReadyAudioCache`
- `internal/platform/model.go` → 修正陈旧注释

**Message 模板**：
```
feat(media): add media kind and preferred stream to queue items

- Introduce MediaKind enum (audio_track, video_track, media_file)
- Introduce PreferredStream enum (audio, video)
- Extend Music and PlayableMusic with kind and preferredStream fields
- Add WebSocket payload validation for preferredStream
- Regenerate contracts (14 files verified)

Backward compatible: new fields are optional (omitempty).
```

### 5.4 任务 4：更新 `docs/phase1-media-source-abstraction-plan.md`

**修改位置**和**内容**：

#### 4a. 在文档顶部的执行摘要后添加"完成状态"

```markdown
## 0.4 阶段完成状态

| 阶段 | 目标 | 状态 | 注记 |
|---|---|---|---|
| **Phase 1-A** | 后端：模型抽象 | ✅ 完成 2026-11-25 | Commit `d0027ca` + 2 个新增 commit（待提交） |
| **Phase 1-B** | 后端：YouTube 音视频分离 | ✅ 完成 2026-11-25 | 意图落队列、运行时选引擎、缓存不被覆盖 |
| **Phase 1-B2** | 前端：兜底 + 文档 | 🔄 进行中 | 见 §五 |
| **Phase 1-C** | 前端：Vue 重写 | ⏳ 待开始 | 依赖 P1-B2 完成 |
| **Phase 1-D** | 前端：播放器 + UI | ⏳ 待开始 | 真正的 video-embed 渲染、音视频切换 UI |
| **Phase 1-E** | MKV 移植 | ⏳ 待开始 | 可与 P1-C 并行 |
```

#### 4b. 在"Phase 1-C"章节（如果存在）前添加"Phase 1-B2"小节

```markdown
## 2.3 Phase 1-B2：前端兜底与决策文档化

### 目标
- 关闭「后端产出、前端无法消费」的不对称点
- 文档化两项关键设计决策，避免后人误解

### 核心决策 1：playEpoch 仅在播放中途切换引擎时 bump

当前 P1-B 阶段**未引入播放中途切换引擎的场景**，只在 track start 时选一次引擎。
因此 playEpoch 值无需变化。**未来若要支持播放中途切换**（如"看到一半改听音频"），
才需要在引擎切换时 bump playEpoch，这会是后续迭代（可能在 Phase 2）的工作。

### 核心决策 2：video-embed 不预热音频缓存

`RoomRuntime.prepareStartedYouTube()` 仅预热 `youtube-embed` 轨的音频流缓存，
故意忽略 `video-embed` 轨。原因：
- `video-embed` 播放来自 iframe，不需要后端音频流
- `youtube-embed` 播放来自本地 `<audio>` 标签，需要缓存预热

这是正确的分工，代码中已有守卫 `track.PlayerType == "youtube-embed"`。

### 实施
1. 前端 `shouldUseYouTubeEmbed()` 中新增 `video-embed` 识别（防御性兜底）
2. 给 `prepareStartedYouTube()` 补注释说明设计意图
3. 把 P1-A/B 改动整理为 2 个 commit，并补充 commit message
```

#### 4c. 在"Phase 1-D"章节前补充

```markdown
### Phase 1-D 的前置条件

- P1-B2 中的前端兜底已合并（video-embed 不再静默失败）
- 两项核心设计决策已文档化

### Phase 1-D 范围

- **前端播放器**：真正实现 `<VideoEmbedPlayer>` 组件，使用 iframe 渲染 YouTube/etc 视频
- **音视频切换 UI**：在前端查询窗口或播放器控件中，给用户呈现"听音乐"/"看视频"二选一
- **PlayEpoch 运行时切换**：当用户在播放中途从 audio 切到 video 或反向时，引擎切换 + bump playEpoch
```

---

## 六、建议的执行顺序

```
Timeline:
  今天
    ├─ [您] 评审本报告 ← 你在这里
    └─ [Sol] 执行 P1-B2 (0.5 天)
         ├─ 前端兜底 + 测试 (0.2 天)
         ├─ 注释补充 (0.1 天)
         ├─ Commit 整理 + 文档更新 (0.2 天)
         └─ 合并 → main
  
  下周
    ├─ [Sol] 开始 P1-C（前端 Vue 重写）
    └─ [Others?] 并行 P1-E（MKV 移植）
  
  后续
    └─ P1-D（前端播放器 + 真正的 video-embed 渲染 + 音视频切换 UI）
```

---

## 七、验收确认清单（给 Sol 用）

**P1-B2 完成后**，请逐项确认：

- [ ] 前端 `shouldUseYouTubeEmbed()` 或 `AudioEngine.vue` 已识别 `video-embed`
- [ ] 新增 1 个前端单测，验证 `video-embed` 分派正确
- [ ] `runtime.go:1845` 的 `prepareStartedYouTube()` 已有清晰注释
- [ ] 12 项改动已拆成 2 个 commit，commit message 清晰
- [ ] `phase1-media-source-abstraction-plan.md` 已更新，包含：
  - 完成状态表（P1-A/B ✅）
  - P1-B2 小节（两项核心决策文档化）
  - P1-D 前置条件明确
- [ ] `git status` 工作区干净
- [ ] 所有测试通过（Go + 前端）
- [ ] PR title ≤ 70 字，description 清晰（如果走 PR 流程）

---

## 八、问题反馈窗口

如在 P1-B2 执行中遇到问题，请记录：

1. **问题描述**
2. **当前状态**（哪一步卡住了）
3. **错误信息**（如有）
4. **已尝试的解决**

---

**验收日期**：2026-11-25 12:50 UTC+8  
**验收者**：Claude（Cursor Agent）  
**阶段**：P1-A/P1-B 通过，可进 P1-B2
