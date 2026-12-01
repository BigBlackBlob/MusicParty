# Handoff · 前端「看视频 / 一起看」视图重设计

**交接日期**：2026-11-30
**分支**：`NRT-Base`
**性质**：**前端设计 + 实现任务**。后端契约与双源（YouTube / Bilibili）播放链路已全部落地并通过验收，**本任务只重做前端视图层**。
**接手人**：另一个 agent。

---

## 0. 给接手 agent 的一句话

「听音频 / 看视频」的**后端链路、双引擎分派、状态契约、错误语义**都已经稳定并有验收证据；
你现在要做的是**把前端这个「浮在角落的 320×180 小窗」升级成一个真正的「一起看」体验**，
同时**修掉一个已确认的真实缺陷**（移动端画面面板遮挡搜索页的切换器）。

**不要动后端**。契约（`contracts/generated/`）已经冻结，前端按 `playerType` 契约迁移即可。

---

## 1. 当前实现的全景（已核实，勿重复排查）

### 1.1 两条播放链路的根本差异

这是**所有设计决策的根因**，务必先理解：

| 维度 | YouTube | Bilibili |
|---|---|---|
| 画面载体 | YouTube IFrame API（iframe 内自带声音） | 原生 `<video>` 元素 |
| 引擎数量 | **1 个**（`video-embed` 独占） | **2 个**（`native-audio` + `native-video` 并行） |
| 声音来源 | iframe 自己出声 | **后端音频流** `/api/{platform}/stream/{id}` |
| 画面 URL | 无（iframe 内嵌） | `music.videoUrl` → `/api/bilibili/video/{bvid}` |
| 防盗链 | YouTube **按 IP 拒绝嵌入** | 本仓库后端代理，前端拿不到直链 |
| 失败粒度 | 整个 iframe 失败 = 整轨失败 | 画面失败 **不影响声音**（已验收，第 22 项） |

> **关键推论**：B 站 DASH 是**音视频分离**的，视频轨**本身没有声音**。
> 任何时候看到「有画面没声音」，都是**缺陷**，不是设计如此。

### 1.2 代码地图

| 关注点 | 位置 |
|---|---|
| 引擎分派（纯函数，可测） | `linkle-web/src/utils/audioEngine.ts` → `resolvePlaybackEngine()` / `resolvePlaybackEngines()` |
| 引擎挂载点 | `linkle-web/src/components/AudioEngine.vue` |
| YouTube 可见画面 | `linkle-web/src/components/VideoEmbedPlayerAdapter.vue`（iframe，容器 id `yt-video-player-container`） |
| YouTube 隐藏音频 | `linkle-web/src/components/YouTubePlayerAdapter.vue`（1×1 iframe） |
| 共享 IFrame 引擎 | `linkle-web/src/composables/useYouTubeIframeEngine.ts` |
| 直链 / B 站画面 | `linkle-web/src/components/NativeVideoPlayerAdapter.vue`（原生 `<video>`） |
| 原生音频 | `linkle-web/src/components/NativeAudioPlayerAdapter.vue` |
| 音视频模式切换器 | `linkle-web/src/components/ui/StreamModeToggle.vue` |
| 用户偏好（localStorage） | `linkle-web/src/domains/playback/streamPreference.ts`，键 `mp_preferred_stream` |
| 意图随入队上行 | `linkle-web/src/domains/realtime/roomCommandStore.ts` → `streamIntent()` |
| 桌面播放模块 | `linkle-web/src/components/modules/NowPlayingModule.vue` |
| 桌面搜索弹窗（切换器挂载点） | `linkle-web/src/components/SearchModal.vue:73` |
| 移动端搜索页（切换器挂载点） | `linkle-web/src/components/mobile/MobileSearchView.vue:95` |
| 移动端播放页 | `linkle-web/src/components/mobile/MobileNowPlaying.vue` |
| 移动端外壳 / 底部导航 | `linkle-web/src/components/mobile/MobileLayout.vue`、`MobileBottomNav.vue` |
| 通用进度条组件 | `linkle-web/src/components/ui/ProgressScrubber.vue` |
| 面板样式（当前唯一的定位 CSS） | `linkle-web/src/style.css` → `.room-video-panel` / `.room-video-gesture` |
| 移动端固定布局约束文档 | `docs/mobile-frontend-agent-guardrails.md` |

### 1.3 `playerType` 契约（前端只做映射，不做猜测）

```
| 契约值          | 前端引擎              | 备注                        |
|-----------------|-----------------------|-----------------------------|
| youtube-embed   | YouTubePlayerAdapter  | 隐藏 1×1 iframe，唯一的音频 |
| video-embed     | VideoEmbedPlayerAdapter | 可见 iframe（320×180）    |
| native-video    | NativeVideoPlayerAdapter | 原生 <video>              |
| soundcloud-widget | SoundCloudPlayerAdapter |                          |
| audio / 未知    | NativeAudioPlayerAdapter | 兜底，绝不留房间静音      |
```

`resolvePlaybackEngines()` 在 `playerType === 'native-video'` **且**存在 `videoUrl` 时返回
`['native-audio', 'native-video']` —— 两个组件**同时挂载**。

**契约约束**：`linkle-web/src/contracts/generated/` 是唯一类型来源，**禁止手改**。
协议变更必须先改 Go contract generator（`go run ./cmd/contractgen`）。

---

## 2. 已积累的全部前端需求清单

### 2.1 功能需求（F）

| # | 需求 | 现状 | 本次要做 |
|---|---|---|---|
| F1 | 用户能表达「听音频 / 看视频」意图 | ✅ `StreamModeToggle` 仅在 `platformSupportsVideo(platform)` 为真时显示（白名单 `youtube` + `bilibili`） | 保留语义，重做视觉 |
| F2 | 偏好持久化 | ✅ localStorage `mp_preferred_stream`，`watch` 自动写入 | 保留 |
| F3 | 意图随入队上行 | ✅ `enqueue` / `enqueue.album` / `enqueue.playlist` 已带 `preferredStream` | ⚠️ 见 **D1** |
| F4 | 播放中画面与声音并行 | ✅ 双引擎并行 | 保留 |
| F5 | 画面跟随房间时钟 | ✅ `NativeVideoPlayerAdapter` 每 1s 检查，漂移 > 750ms 校正 | 保留 |
| F6 | 画面上的播放控制 | ❌ `<video>` **无 `controls`**，面板是纯预览 | **不要加原生 controls**（见 C3） |
| F7 | seek 由房间进度条驱动 | ✅ 桌面 `.np-seek-bar`，移动 `ProgressScrubber` | 保留 |
| F8 | 移动端手势提示 | ✅ `.room-video-gesture`「点击播放画面」/「点击启用声音」 | 重做位置与文案 |
| F9 | 画面失败不影响声音 | ✅ B 站分离轨下不上报 `playback.error` | 保留 |
| F10 | 面板生命周期 | ✅ 切到无画面曲目时 `.room-video-panel` 与 `<video>` 归零 | 保留 |
| F11 | 播放中切换音/视频模式 | ❌ 无（`StreamModeToggle` 只影响**后续入队**） | **本次可不做**，但 UI 上不要暗示可以 |
| F12 | 队列/歌单里的音视频意图展示 | ❌ 队列项完全不显示该曲目是「看视频」入队的 | **建议本次做**（见 §4.3） |
| F13 | 房间歌单（`enqueue.room-playlist`）带意图 | ❌ 后端支持，前端没传 | ⚠️ 见 **D1** |

### 2.2 约束需求（C）—— **不可违反**

| # | 约束 | 理由 / 证据 |
|---|---|---|
| **C1** | **画面面板不得遮挡任何可交互控件**，覆盖**所有页面**（房间播放页、搜索页、队列页、聊天页、设置），不只是房间播放页 | 第三轮实测：移动端面板 `x 202..422, y 68..191.75` 与 `MobileSearchView.vue:95` 的切换器 `x 342.5..411, y 119..141` 重叠 `68.5×22px`，`elementFromPoint` 命中 `<video>`，**切换器 100% 被盖住，点击必然落空** |
| **C2** | 移动端画面**不得遮挡**底部控件区（进度条 / 传输按钮 / 底部导航） | 首轮真实缺陷：面板曾拦截房间 Pause 按钮，点击超时。已修复（移到右上角），但 **C1 的解法不能把问题换个位置复发** |
| **C3** | **不要给 `<video>` 加原生 `controls`**，不要开 YouTube iframe 的 `controls` | 房间时钟对暂停 / seek / 播放状态是权威的；本地控件会与共享状态打架（`useYouTubeIframeEngine` 的 `controls: 0` 是有意设计） |
| **C4** | **画面尺寸保持 16:9** | B 站 DASH 视频轨；YouTube iframe 同理 |
| **C5** | 移动端面板宽度不超过 `min(52vw, 220px)` 量级 | `--room-video-panel-width` token 注释明确：「保持手机屏幕可读，房间标题与封面要留在旁边」 |
| **C6** | 不得在移动端根节点加全屏遮罩 / 玻璃层 / backdrop blur | `docs/mobile-frontend-agent-guardrails.md` 硬性条款 |
| **C7** | 移动端播放控件在任何视口都不能被推到视口外 | 同上（`390×844` 与 `390×667` 都要成立） |
| **C8** | 不得在移动端组件里 fork 播放状态逻辑 | 用 `useNowPlayingViewModel`（当前曲目 / 点歌人 / seek 权限 / 点赞 / accent） |
| **C9** | 不得改变主要视觉语言、自由布局、移动端与 Lite Mode 的既有使用方式 | `docs/go-first-frontend.md`「视觉约束」 |
| **C10** | 视觉变更须由 Playwright 基线 + 人工截图**共同**确认 | `docs/go-first-frontend.md` |

### 2.3 已知缺陷 / 缺口（D）

| # | 项 | 位置 | 严重度 | 处理 |
|---|---|---|---|---|
| **D1** | `enqueueRoomPlaylist` 是**唯一不带 `preferredStream`** 的入队路径 | `roomCommandStore.ts:461` 的 `enqueueRoomPlaylist` 缺 `...streamIntent(...)`；`enqueue` / `enqueueAlbum` / `enqueuePlaylist` 都有 | 中 | **本次修**（后端 `websocket.go:531` 已支持 `preferredStream`，契约 `EnqueueRoomPlaylistClientEnvelope` 也已有该字段 —— 只是前端没填） |
| **D2** | 移动端画面面板遮挡移动端搜索页的「听音频 / 看视频」切换器 | `style.css` `.room-video-panel` 的 `@media (max-width: 767px)` 块 + `MobileSearchView.vue:95` | **高** | **本次必须修**（C1） |
| **D3** | 画面面板固定尺寸，桌面 320×180 / 移动 `min(52vw, 220px)` 16:9 | `style.css` | 低 | 本次随重设计一并解决 |
| **D4** | 队列 / 歌单列表不显示曲目的音视频意图 | `QueuePlaylistsModule.vue`、`MobileQueueView.vue` | 低 | 建议本次做（F12） |
| **D5** | B 站关键词搜索接口有风控限流，直接搜 BV 号会间歇返回 `[]` | `backend-go/internal/platform/bilibili/bilibili.go` | 低（上游限制） | **体验优化**：前端对 `BV[0-9A-Za-z]{10}` 形式的输入自动补全为 `https://www.bilibili.com/video/BV...` 再提交（后端 `trackURLID()` 识别规范 URL 后直达解析，绕开限流接口） |
| **D6** | 音/视频切换器只影响**后续入队**，不影响正在播放的曲目 | `StreamModeToggle` 语义 | — | **不是缺陷**。但 UI 上要明确表达「对下一首生效」，避免用户误解 |

### 2.4 已知的环境限制（不是缺陷，别当缺陷报）

| # | 限制 | 表现 |
|---|---|---|
| E1 | **YouTube 按 IP 拒绝嵌入** | `useYouTubeIframeEngine.ts` 检测 IPv4 / 方括号 IPv6 → 报错提示「请改用域名打开页面」。IP 来源下 iframe 可能是空白且「点击启用声音」看着像没反应。**必须用域名访问**（如 `linkle.local` → hosts 映射）才能验证 YouTube 画面 |
| E2 | B 站无凭据时只有 480P | `accept_quality=112,80,64,32,16` → 实际下发 `id=32`（480P）。**看到 480P 是正常的**。但要确认下发的是 **AVC 轨**（`codecid: 7`），不是 HEVC —— 选轨策略就是为此存在 |
| E3 | B 站搜索需要 `BILIBILI_SESSDATA` | 缺失时 `bilibili.go:61` 直接报错，搜索不可用 |
| E4 | 视频直链约 120 分钟过期 | 后端每次请求都重新解析，**前端不要缓存 `videoUrl`** |
| E5 | E2E 访客登录限流 | `AUTH_MAX_ATTEMPTS=5` / 60 秒。多客户端联调时设 `$env:AUTH_MAX_ATTEMPTS = '500'` |
| E6 | 管理员密码大小写 | E2E 默认 `E2E-Password-2026!`（大写 `E`）。环境里若是 `E2e-...`（小写）会 401，表现为「登录框没消失」 |

---

## 3. 已知设计约束（别当 bug）

1. **`playEpoch` 不在引擎切换时 bump**。引擎只在**曲目开始时**选一次，播放中途不切换，所以没有额外 bump。判读「多客户端同步」时应看的是「**`playerType` 不中途切换**」+「epoch 变化符合既有语义」。
   > 注意：**seek 会 bump epoch**（`backend-go/internal/realtime/runtime.go:952`「Every seek bumps the epoch so every client re-seeks」）。实测 `5 → 6`。这不是缺陷。
2. **YouTube 错误码映射**已实现在 `useYouTubeIframeEngine.ts` 的 `reportError()`：`2`（链接/ID 无效）、`5`（播放器加载失败 → 需要手势）、`100`（不存在/已删除/私密）、`101`/`150`（拒绝嵌入）、`153`（无法验证嵌入来源）。**不要另起一套错误语义。**
3. **`kind` 仍是 `audio_track`**。`kind` 描述「源是什么」，不是「用户选了哪个流」。
4. **分离轨下视频引擎不上报播放生命周期**（`playback.started` / `ended` / `error`）。这是**有意设计**：避免与音频引擎产生两条竞争的生命周期。

---

## 4. 设计任务

### 4.1 总体方向

把现在的「浮在角落的小窗」升级为**分级视图**，同时满足 C1–C10：

| 视图 | 适用 | 形态 |
|---|---|---|
| **A. 隐藏 / 关闭** | 用户不想要画面 | 完全不挂载面板（或渲染一个极小的占位按钮） |
| **B. 画中画（PIP）** | 默认 | 小窗浮在安全区内，可拖动 / 可折叠，**永不遮挡控件** |
| **C. 停靠（Docked）** | 用户主动 | 与播放模块并排，占据布局网格的一格（非 `position: fixed`） |
| **D. 影院（Theater）** | 用户主动 | 全屏 / 大画面，播放模块折叠为细条 |

**建议**：至少实现 **A → B → C** 三档，D 可选。视图切换用**本地偏好**（不要上行到房间 —— 音视频流的选择是**个人偏好**，画面布局也是个人偏好）。

> **重要**：`StreamModeToggle` 决定的是**入队意图**（上行到房间，影响所有人）；
> 画面布局是**本地状态**（不影响任何人）。这两者不要混淆，也不要把布局选择塞进 `preferredStream`。

### 4.2 硬性布局规则（C1 / C2 的落地方式）

**推荐做法：把面板从 `position: fixed` 改为「布局容器内的普通流元素」**，
由布局系统给它一个安全矩形。这样遮挡问题从根上消失，而不是靠调 `top/right` 打补丁。

如果必须保留 `position: fixed`，则：

- 桌面：右下角，`right: var(--spacing-md)`，`bottom: var(--bottom-dock-height)`（当前值）—— 桌面底部 dock 是 96px，够用。
- 移动：**必须避开三个区域** ——
  1. 顶部栏（`--mobile-top-bar-height: 60px`）
  2. 搜索页表头右侧（**这是 D2 的根因**）
  3. 底部导航（`--mobile-bottom-nav-height: 72px`）+ `MobileNowPlaying` 的传输控件区
- **最稳妥的移动端方案**：让画面面板**成为 `MobileNowPlaying` 页内的一个元素**（封面旁边 / 下方），而不是全局浮层。这样它天然不会出现在搜索页，也就不会遮挡切换器。

> 移动端页签切换时（`MobileLayout.vue` 的 `<Transition mode="out-in">`）画面面板应该跟着走还是留下，需要你决定并写进验收标准。**推荐**：跟 `now` 页签走（切到搜索页就隐藏），因为它是「正在播放」的附属视图。

### 4.3 建议新增的 UI 元素

| 元素 | 说明 |
|---|---|
| 队列项的音视频意图徽标 | 队列 / 歌单里标出「这首是看视频入队的」（F12 / D4）。图标可用 `movie`，与 `StreamModeToggle` 的 `movie` 图标一致 |
| 面板上的状态指示 | 缓冲中 / 画面失败（声音继续）时给轻量反馈。**不要**在面板上加播放控件（C3） |
| 视图切换入口 | PIP ↔ 停靠 ↔ 影院，靠近画面面板但不覆盖它 |
| 更清晰的「对下一首生效」提示 | D6：切换器旁加一行 micro 提示，说明只影响后续入队 |

### 4.4 错误与边界（必须保留的既有语义）

| 场景 | 期望行为 | 证据 |
|---|---|---|
| 画面流失败（B 站分离轨） | 弹出「视频流无法播放。」，**声音继续播**，**不上报** `playback.error` 拖垮整轨 | 验收第 22 项 ✅ |
| 音频流失败 | 触发回退 / 报错，画面表现符合预期 | 验收第 23 项 ✅ |
| 入队不存在的曲目 | 两条 toast：「Playback error / ... Could not resolve the track. Track skipped.」+「操作未生效 / PLATFORM_FAILED」；房间**继续播放原曲目**，**不卡 loading** | 验收第 21 项 ✅ |
| YouTube iframe 加载失败 | 按 `useYouTubeIframeEngine.ts` 已有的错误码映射提示 | `youtube-regression-verification.md` 第 20 项 |
| 自动播放被拦截 | 显示手势提示按钮，用户点击后重试 | 验收第 16 项 |
| 切到无画面曲目 | 面板与 `<video>` **完全卸载**（`.room-video-panel` 计数归零） | 验收第 15 项 ✅ |

---

## 5. 验收标准（接手 agent 必须交付的证据）

### 5.1 自动化门禁

```powershell
cd linkle-web
pnpm typecheck      # 0 错误
pnpm lint           # 0 error（当前基线 11 warning，与本任务无关）
pnpm test:run       # 当前基线 296 passed
pnpm build          # 成功
pnpm test:e2e       # 见下方「已知基线失败」
```

```powershell
cd backend-go
go test ./...
go run ./cmd/contractgen -check -repo ..   # 契约一致
```

### 5.2 已知基线失败（**不是**你引入的，不要当缺陷）

- 视觉快照 `entry-390x844`：Chromium 151/152 与 11 月 15 日基线的差异（diff SHA256 `27A6279F...`），基线与当前 worktree 同样失败。
- `z-local-queue:131` 队列拖拽：基线与当前 worktree 均 3/3 失败。

### 5.3 新增/更新的 E2E

`linkle-web/e2e/z-video-panel.spec.ts` 已有 3 项面板断言（用 `elementFromPoint` 命中测试）。
**本次必须扩展它**，把覆盖面从「房间播放页」扩到「所有页面」：

```javascript
// 已有模式（保留并扩展）
async function coveredControls(page: Page): Promise<string[]> {
  return page.evaluate((selectors) => {
    const covered: string[] = []
    for (const selector of selectors) {
      const element = document.querySelector(selector)
      if (!element) continue
      const box = element.getBoundingClientRect()
      const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      if (!(top === element || element.contains(top))) covered.push(selector)
    }
    return covered
  }, ROOM_CONTROLS)
}
```

**必须新增的断言**：

| # | 断言 | 视口 |
|---|---|---|
| V1 | 面板出现时，**搜索页**的「听音频 / 看视频」切换器可点击（`elementFromPoint` 不命中 `<video>`） | 430×932 |
| V2 | 面板出现时，**队列页**的操作按钮可点击 | 430×932 |
| V3 | 面板出现时，**房间播放页**的进度条 / 播放按钮 / 底部导航可点击 | 430×932、390×844、390×667 |
| V4 | 面板出现时，**桌面**顶栏的用户头像 / 主题切换 / 设置按钮可点击 | 1440×900 |
| V5 | 面板出现时，**桌面**搜索弹窗内的切换器可点击 | 1440×900 |
| V6 | 面板**始终在视口内**（不溢出、不被裁切） | 全部视口 |
| V7 | 横屏（932×430）下面板仍可见、控件不出界 | 932×430 |
| V8 | 视图切换（PIP ↔ 停靠 ↔ 影院）后，上述 V1–V7 **仍然全部成立** | 全部视口 |

**验收方法**（已验证可用）：在 `linkle-web/.tmp/` 下写 Playwright 探针，参考
`bili-mobile-overlap.mjs`（几何测量 + `elementFromPoint` 命中测试）与
`bili-seek-drag.mjs`（真实 `mouse.down()` → 分步 `mouse.move()` → `mouse.up()` 拖拽）。

> `.tmp/` 已被 gitignore，探针脚本可以留在那里作为证据，但**不要提交**。

### 5.4 人工验收（视觉）

- `pnpm build` 后用后端 `STATIC_PATH` 提供产物（E2E 与 CI 跑的是**构建产物**，不是 dev server）。
- 移动端预览：`http://127.0.0.1:5173/?mobilePreview=1`，至少 `390×844`。
- 需逐屏确认：`Now Playing`、全屏歌词、`Queue`、`Search`、`Chat`、`Settings`。
- 视觉变更要同时更新 Playwright 截图基线（**人工审查可见变化后**才 `--update-snapshots`）。

### 5.5 双平台手动验收

| 平台 | 需要什么 | 验什么 |
|---|---|---|
| Bilibili | `$env:BILIBILI_SESSDATA` | 画面 + 声音**并行**；拖动进度条能跳转（Range → `206`）；画面失败声音继续 |
| YouTube | **域名**（如 `linkle.local`）+ 真实 API key | iframe 出画面；`controls: 0`；手势提示可恢复 |

> YouTube **没有 IP 限制就无法验收画面**。这是 E1。

---

## 6. 建议的实施顺序

1. **先修 D1**（一行改动：`enqueueRoomPlaylist` 补 `...streamIntent()`）—— 独立、低风险。
2. **抽出画面容器的抽象**：把「面板在哪」与「面板里放什么」分离。画面内容的渲染逻辑（`NativeVideoPlayerAdapter` / `VideoEmbedPlayerAdapter`）**尽量不动**，只改它们的**宿主容器**。这样风险可控。
3. **重做布局**（C1 / C2 / D2）：优先尝试「布局容器内的普通流元素」方案；移动端优先「属于 `now` 页签」的方案。
4. **补齐 F12 / D4**（队列徽标）与视图切换入口。
5. **扩展 `z-video-panel.spec.ts`** 到 V1–V8。
6. **跑门禁 + 双平台手动验收 + 视觉基线更新**。

> **不要**在这一轮引入「播放中途切换音/视频」—— 那需要服务端在切换点 bump `playEpoch`
> 并补多客户端同步测试（`docs/phase1-media-source-abstraction-plan.md` 决策 1）。
> 本轮只做视图层。

---

## 7. 相关文档

| 文档 | 用途 |
|---|---|
| `docs/bilibili-video-acceptance.md` | **25 项验收报告**，含第三轮发现的 D2 缺陷的实测几何与证据 |
| `docs/handoff-bilibili-video-acceptance.md` | 验收执行清单、环境搭建、B 站凭据注入、Playwright 踩坑清单 |
| `docs/youtube-regression-verification.md` | YouTube 侧 22 项回归清单 + 错误码语义 + 已知基线失败 |
| `docs/phase1-media-source-abstraction-plan.md` | 音视频抽象总设计、`playerType` 枚举、`playEpoch` 决策 |
| `docs/phase1d-completion-and-next-steps.md` | 前端播放器落地状态与已知取舍（固定 320×180 就在这里） |
| `docs/phase1c-frontend-architecture-audit.md` | 前端架构边界审计（Go-first 七条边界） |
| `docs/go-first-frontend.md` | **架构边界 + 视觉约束**（C9 / C10 出处） |
| `docs/mobile-frontend-agent-guardrails.md` | **移动端硬性条款**（C6 / C7 出处） |

---

## 8. 一页速查：最容易踩的 5 个坑

| # | 坑 | 正确做法 |
|---|---|---|
| 1 | 以为画面面板是「播放控件」，给它加 `<video controls>` 或开 iframe `controls` | **绝不**。房间时钟是权威（C3） |
| 2 | 只在「房间播放页」测遮挡 | 必须覆盖**所有页面**（C1）—— D2 就是这么漏的 |
| 3 | 用 `position: fixed` + 调 `top/right` 修遮挡 | 改用布局容器内的流元素，否则问题会换个位置复发 |
| 4 | 用 IP 地址验收 YouTube 画面 | 必须用域名（E1），否则 iframe 空白且像坏了 |
| 5 | 看到 480P 以为选轨错了 | 无凭据就是 480P（E2）；但要确认是 AVC 轨 |
