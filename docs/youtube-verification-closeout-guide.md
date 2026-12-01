# YouTube 回归验证 —— 收尾指导

前置文档：`docs/youtube-regression-verification.md`（验证记录）与 `docs/youtube-verification-unblock-guide.md`（解除阻塞指导）。

本轮验证主体（检查项 1–13）已通过，剩余项全部是**未注入故障**或**环境受限**，而非产品缺陷。以下按「先做有价值的、再做能做的、最后明确放弃的」排序。

---

## 0. 先提交当前成果（不要让已验证的成果悬空）

当前工作树只有一个已修改文件（`.gitignore`）和两个未跟踪文档。**验证记录 `docs/youtube-regression-verification.md` 还没提交** —— 它是本轮最有价值的产出，不该留在工作树里。

建议提交内容：

- `.gitignore` —— 新增 4 条运行时目录忽略 + temp-html 日志忽略
- `docs/youtube-regression-verification.md` —— 验证记录

**不要提交**：`backend-go/cached_media/`（已加入忽略）、`temp-html/*.log`（已加入忽略）。

> ⚠️ **不要把真实 API key 写进仓库**。本轮 key 是通过环境变量注入的，保持现状。
> 确认 `.env.local` 未被创建或已被忽略（`.gitignore` 第 28 行已有 `/.env.local`）。

---

## 1. 剩余项的技术可达性分析

这一节决定了哪些值得做、哪些是浪费时间。

### 检查项 14：原生音频回退 —— **可以做到，但需要特定前置条件**

回退路径的触发条件链如下：

```
原生 <audio> 元素 error 事件
  → onAudioEvent(index, 'error')
  → handleError()
  → fallbackToYouTube()
  → emit('youtube-fallback')
  → AudioEngine.vue: useYouTubeFallback()
  → fallbackKey.value = playbackKey.value
  → resolvePlaybackEngine 命中 shouldUseYouTubeEmbed 第三条
  → 引擎切到 youtube-embed
```

关键约束：**回退只在「原生音频通道」存在时才有意义**。而 YouTube 的原生音频通道需要缓存命中：

```1316:1321:backend-go/internal/realtime/runtime.go
func (r *RoomRuntime) startingMusic(music storesqlite.Music) *storesqlite.PlayableMusic {
	track := playableMusic(music)
	if track.Platform == "youtube" && track.PreferredStream != mediasource.PreferredStreamVideo && r.youtubeReady != nil && r.youtubeReady(track.ID) {
		track.PlayerType = "audio"
		track.URL = "/api/youtube/stream/" + url.PathEscape(track.ID)
	}
```

`youtubeReady` → `platformAPI.YouTubeCached(id, mediaCache)` → `cache.Has(...)`，
即 **yt-dlp 必须已下载完成**。

所以隔离方法是**可复现的**：

1. 以 **audio 意图**入队 `dQw4w9WgXcQ`
2. 等待 yt-dlp 下载完成 —— 观察 `backend-go/cached_media/` 出现 `.media` 文件
   （本轮已存在一个 3.4 MB 的 `.media`，说明下载链路是通的）
3. 确认 `playerType` 变成 `audio`、`url` = `/api/youtube/stream/dQw4w9WgXcQ`
4. **然后**破坏原生通道：在 Playwright 里拦截该 URL

```ts
await page.route('**/api/youtube/stream/**', route => route.abort('failed'))
```

5. 断言：引擎从 `native-audio` 切到 `youtube-embed`，位置从当前房间位置续上，
   **且没有重复上报 playback.error，playEpoch 未变**

第 5 点正是清单要求（「without sending a duplicate playback error or changing its epoch」）。

> 💡 注意本轮缓存目录里已有的那个 `.media` 文件 —— 它可能是别的视频 ID。
> 先 `Get-ChildItem backend-go/cached_media` 确认文件对应的 ID，再决定用哪个视频做回退验证。

### 检查项 15–18：移动端 —— **可以做，且优先级高**

本轮只覆盖了移动端外壳（第 15 条部分）。剩余部分用 Playwright 独立 context 即可，
不需要特殊工具：

```ts
const ctx = await browser.newContext({
  viewport: { width: 430, height: 932 },
  isMobile: true,
  hasTouch: true,
})
```

第 17 条（旋转）用 `page.setViewportSize({ width: 932, height: 430 })` 即可 ——
本轮失败的原因是「预览工具调整现有桌面 tab 尺寸失败」，那是**人工操作工具**的问题，
换 Playwright 就没有这个问题。

> 📌 第 17 条的判定标准要留意：`VideoEmbedPlayerAdapter.vue` 的视频面板是
> **固定 320×180**，`position: fixed; right: 16px; bottom: 96px`。
> 在 430px 宽的视口里，320px 宽的面板会占据大部分宽度。
> 这在 `docs/handoff-youtube-video-regression.md` 里被明确列为**已知遗留**
> （「响应式尺寸是已知遗留」），所以第 17 条如果只是「尺寸不变」而非「遮挡」，不算缺陷。

### 检查项 20–22：合成故障 —— **技术上可注入，但优先级最低**

这三个检查项覆盖的是错误处理逻辑，而定向单测（26/26 通过）已经覆盖了对应分支：

- 第 20 条 → `VideoEmbedPlayerAdapter.test.ts` 的 "reports a failed video stream once"
- 第 22 条 → `useYouTubeIframeEngine` 的终态错误 + buffering 定时器清理
- 第 21 条 → IFrame API 加载失败

如果要用浏览器注入，技术手段是：

| 目标 | 手段 |
|---|---|
| 第 20 条（非法视频） | 入队一个 11 位但不存在/私密/禁止嵌入的 ID，例如 `aaaaaaaaaaa` |
| 第 21 条（API 加载失败） | `page.route('https://www.youtube.com/iframe_api', r => r.abort())` |
| 第 22 条（buffering 后终态错误） | 需要 mock YT API 的 `onError` / `onStateChange`，浏览器里较难精确编排 |

**建议**：第 20、21 条值得做（注入简单、覆盖真实链路）；第 22 条**不要**在浏览器里硬造，
它的逻辑分支已被单测覆盖，写一个 browser test 的成本远高于收益。

### 检查项 19：IP 来源报错 —— **不需要跑**

清单原文：「Open the app through an IP address and load a video with embedding disabled.」
这条要求的是「在 IP 来源下观察错误提示」。而本轮已经验证了**域名来源下成功**，
IP 来源失败是 YouTube 的既定策略，不是我们的分支。

唯一有价值的补充是：**确认提示文案正确**。这个已经被单测覆盖
（`useYouTubeIframeEngine.test.ts` 覆盖 IP-origin messaging）。
所以第 19 条可标记为「由单测覆盖 + 已知平台限制」。

---

## 2. 建议的执行顺序

```
优先级 1 —— 提交成果（5 分钟）
             提交 .gitignore + 验证记录文档
             清掉 backend-go/cached_media/ 与 temp-html 日志（已被忽略，可保留）

优先级 2 —— 移动端完整跑通（第 15–18 条，30 分钟）
             Playwright 独立 context，430×932
             覆盖：iframe 挂载不遮挡、恢复手势、旋转、切歌清理

优先级 3 —— 原生音频回退（第 14 条，30 分钟）
             等 yt-dlp 缓存就绪 → route.abort 原生流 → 断言引擎切换与 epoch 不变

优先级 4 —— 合成故障（第 20、21 条，15 分钟）
             非法视频 ID、阻断 iframe_api

优先级 5 —— 完整 Playwright E2E（1 小时）
             在 5174/18082 这套隔离服务上跑
             对比基线：已知 2 个失败（视觉快照 SHA256 27A6279F...、z-local-queue:131）
```

### 优先级 5 的注意事项

- E2E 用 `E2E_BASE_URL` 指向隔离服务：`$env:E2E_BASE_URL = 'http://127.0.0.1:18082'`
  （注意：Playwright 走 IP 而非域名，这**不影响** E2E —— E2E 里没有 YouTube 场景）
- 访客登录限流：把 `AUTH_MAX_ATTEMPTS` 提到 500（`start-dev.sh` 默认 5/60s）
- 已知基线失败**不要**当新缺陷报：
  - 视觉快照 diff（Chromium 151 vs 11/15 基线，SHA256 `27A6279F...`）
  - `z-local-queue:131` 队列拖拽（基线与当前 worktree 均 3/3 失败）

---

## 3. 关于 E2E 缺少 YouTube 场景

值得记一笔的观察：当前 `linkle-web/e2e/` 下**完全没有 YouTube 场景**
（`git grep youtube -- linkle-web/e2e` 无匹配）。

这意味着：

- 本轮的手工验证成果**无法被 CI 复现**
- 后续任何 YouTube 改动都没有自动化回归保护

**这不阻塞本轮收尾**，但值得作为独立议题排期。补一个 E2E 场景的最小成本方案：

用 Playwright 的 `route` 拦截 IFrame API，注入一个假的 `YT.Player`：

```ts
await context.route('https://www.youtube.com/iframe_api', route => route.fulfill({
  contentType: 'application/javascript',
  body: `
    window.onYouTubeIframeAPIReady = function() {
      window.YT = { Player: function() {
        this.setVolume = () => {}; this.playVideo = () => {};
        this.pauseVideo = () => {}; this.seekTo = () => {};
        this.getCurrentTime = () => 0; this.cueVideoById = () => {};
        this.loadVideoById = () => {}; this.destroy = () => {};
      } };
    };
  `,
}))
```

这样可以在**无 API key、无网络**的前提下断言引擎分派与 iframe 生命周期。
（这是建议方向，不是本轮要求。）

---

## 4. 明确不要做的事

| 不要做 | 原因 |
|---|---|
| 提交真实 API key | 安全。本轮用环境变量注入，保持 |
| 把 `allowedHosts: true` 写进 `vite.config.ts` | 关闭全部 Host 校验。本轮是通过环境变量/启动参数处理的，**未改动仓库文件** |
| 硬造第 22 条的浏览器场景 | 单测已覆盖，收益低于成本 |
| 把 320×180 固定尺寸当缺陷报 | 文档已明确列为已知遗留 |
| 把 E2E 两个基线失败当新缺陷报 | 已在基线 commit 复现过，字节一致 |
| 在 IP 来源下重跑 YouTube 验证 | YouTube 策略限制，必然失败 |

---

## 5. 收尾后应产出的状态

- [ ] `git status` 只剩 `.gitignore` + 两个文档被提交，其余干净
- [ ] 验证记录补上本轮剩余项的结果（按检查项编号标注 ✅ / ⏭ 跳过 + 原因）
- [ ] 隔离服务按需停止：`http://linkle.local:5174` 与 `http://127.0.0.1:18082`
      （停止前确认 `backend-go/cached_media/` 里的 `.media` 是否需要保留用于后续验证）
- [ ] Bilibili 路径 A 的 handoff（`docs/handoff-bilibili-video-path-a.md`）可以开始排期 ——
      YouTube 侧已无阻塞项
