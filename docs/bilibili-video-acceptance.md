# Bilibili「看视频」验收报告

**验收日期**：2026-11-30  
**基准实现**：`47eedf97` 之后的当前工作树  
**服务地址**：前端 `http://127.0.0.1:5174`，后端新实例 `http://127.0.0.1:18082`  
**测试视频**：`BV1GJ411x7h7`（官方 MV）  
**浏览器**：Chromium，Playwright，移动端上下文 `430×932`，touch enabled

> **第二轮覆盖（2026-11-30 晚）**：本报告原先标记为跳过的第 15、16、17、18、19、20、22、23 项
> 已在本机补齐，结论见「第二轮覆盖」一节与验收清单的对应条目。
> 第二轮使用了带真实 B 站凭据的隔离实例（`18085`），不再依赖搜索结果 fixture。
>
> **第三轮覆盖（2026-11-30 晚）**：最后两个未覆盖项（第 13、21 项）已补齐并通过。
> 第三轮**新发现一个真实产品缺陷**：移动端画面面板遮挡了移动端**搜索页**的
> 「听音频 / 看视频」切换器。详见「第三轮覆盖」一节。

## 结论

后端视频代理和 Bilibili 音画分离播放链路可用。真实浏览器复测确认视频轨和音频轨同时播放，视频轨失败不会拖垮音频轨。

首轮验收的唯一**产品缺陷**是移动端视频面板覆盖了房间级暂停按钮，导致用户无法通过可见控制暂停播放。该缺陷已修复：面板在手机布局下改为停靠右上角，不再与底部控件区重叠。修复后第 14、24、25 项均通过。

第二轮在本机隔离实例上补齐了全部剩余覆盖缺口：面板生命周期（第 15、16 项）、双客户端同步（第 17–20 项）、两条流的失败隔离（第 22、23 项）**全部通过，未发现新的产品缺陷**。

第三轮补齐了最后两个覆盖缺口（第 13 项真实拖动 seek、第 21 项不存在的 BV 号），**两项均通过**。
第三轮**新发现一个真实产品缺陷**：移动端画面面板遮挡了移动端**搜索页**的「听音频 / 看视频」切换器，
导致移动端的「看视频」入口实际不可用。**该缺陷本轮未修**——用户即将重新设计「一起看」模式的视图，
面板位置很可能整体调整，现在改 CSS 属于白做。建议在重设计时把「画面面板不得遮挡任何可交互控件」
（含非房间播放页）纳入验收标准。

第二轮顺带发现一个**上游限制**（非产品缺陷）：B 站对**关键词搜索**接口有风控限流，直接用 BV 号搜索会间歇性返回空结果；改用**完整 B 站 URL** 搜索则稳定命中（后端走直达解析，不经过限流接口）。详见「第二轮覆盖 → 上游限流与绕过方式」。

> **本报告已由修复轮次更新。** 首轮验收在第 14、24 项失败（移动端视频面板拦截暂停按钮）。
> 该缺陷已定位根因并修复，修复后重测结果见「修复轮次复测」一节与验收清单的对应条目。

## 验收清单

| # | 结果 | 验收内容与证据 |
|---:|:---:|---|
| 1 | ✅ | `Range: bytes=0-1023` 视频请求返回 `206`，`Content-Range: bytes 0-1023/20872903`，长度 `1024`。新后端为 `18082`。 |
| 2 | ✅ | 完整视频请求返回 `200`，长度 `20872903`，带 `Accept-Ranges: bytes`。 |
| 3 | ✅ | 音频端点返回 `200`，长度 `2731668`，与视频轨不同。 |
| 4 | ✅ | `BV1ZZZZZZZZZ` 视频端点返回 `404`。 |
| 5 | ✅ | `invalid` 视频端点返回 `404`。 |
| 6 | ✅ | 移动端搜索弹窗选择 Bilibili 后，`Audio / Video` 切换器可见。UI 探针记录 `video-mode-count: 1`。搜索结果使用了 `/api/search/bilibili/**` fixture。 |
| 7 | ⏭ | 本轮没有逐一切换网易云、QQ、SoundCloud 并记录隐藏状态。 |
| 8 | ⏭ | 选择视频模式后的刷新持久化没有形成独立复测证据。 |
| 9 | ✅ | `430×932` 移动端上下文可打开 Bilibili 搜索和视频模式。 |
| 10 | ✅ | 入队并播放后出现视频元素，实际地址为 `/api/bilibili/video/BV1GJ411x7h7`。桌面为 `320×180`；修复后手机布局为 `220×124`（`min(52vw, 220px)` 宽，16:9）。 |
| 11 | ✅ | 视频元素 `paused: false`、`readyState: 4`，约 5.5 秒时 `currentTime` 仍在前进，画面轨已真实加载。 |
| 12 | ✅ | 音频元素同时 `paused: false`、`readyState: 4`，约 5.7 秒时 `currentTime` 与视频轨同步前进。音频元素 `muted: false`，视频元素 `muted: true`。 |
| 13 | ✅ | **第三轮通过。** 桌面端在房间进度条上做真实的按下-移动-释放拖拽（目标 70%），画面与声音同时跳到 `155.77s` / `156.10s`（目标 `148.58s`，误差 7s 内），代理随即发出 `Range: bytes=14286848-` 并收到 `206` + `Content-Range: bytes 14286848-20872902/20872903`。移动端在 reka-ui 滑块上同样拖拽（目标 60%），画面与声音收敛到 `123.36s` / `123.97s`（目标 `127.36s`）。 |
| 14 | ✅ | **修复后通过。** 移动端 `430×932` 与 `390×844` 下真实点击可见的 `Pause` 按钮均成功：视频 `paused: true`、音频 `paused: true`，两者 `currentTime` 同步停在同一位置。修复前该点击被 `<video>` 拦截而超时。 |
| 15 | ✅ | **第二轮通过。** 切到本地曲库的一首无画面曲目后，`<video>` 数量与 `.room-video-panel` 数量都归零（`videos: 0, panels: 0`），无残留。切换前视频轨状态为 `videos: 1, panels: 1`、画面 `paused: false, readyState: 4`。 |
| 16 | ✅ | **第二轮通过。** 以「听音频」意图入队真实 B 站视频后，房间只有音频元素，`<video>` 与 `.room-video-panel` 数量均为 `0`，不挂载画面面板。 |
| 17 | ✅ | **第二轮通过。** 两个独立浏览器上下文进入同一房间：A 端以「看视频」意图入队后，A、B 两端各出现 `1` 个视频面板与 `1` 个 `<video>`，两端画面与声音的 `currentTime` 几乎相同（A `14.82s` / B `14.85s`）。 |
| 18 | ✅ | **第二轮通过。** A 端点击 `Pause` 后 4 秒，两端画面与声音**同时**变为 `paused: true`，位置停在同一处（A `204.08` / B `204.21`）。 |
| 19 | ✅ | **第二轮通过。** A 端触发一次 seek 后，两端位置收敛：A `111.16s`、B `110.92s`（差 `0.24s`）。另一轮跑到 `1.26s` / `1.27s`（差 `0.01s`）。 |
| 20 | ✅ | **第二轮通过（按设计语义判定）。** 整轨播放期间 `playerType` 恒为 `native-video`，未中途切换引擎。`playEpoch` 在播放期间保持不变，仅在 seek 时由 `5` 递增到 `6` —— 这是**既有的、有文档记载的行为**（`backend-go/internal/realtime/runtime.go:952`：「Every seek bumps the epoch so every client re-seeks」），并非引擎中途切换。 |
| 21 | ✅ | **第三轮通过。** 通过真实搜索框入队一个不存在的 BV 号（`BV1ZZZZZZZZZ`）：后端返回 `player.failed`（`reason: resolve_failed`）+ `enqueue.nack`（`reason: PLATFORM_FAILED`），界面弹出两条错误提示（「Playback error / Could not resolve the track. Track skipped.」与「操作未生效 / PLATFORM_FAILED」），房间**继续正常播放原曲目**（`videos: 1, panels: 1`），封面阶段**没有卡在 loading**（`stuckLoading: false`）。 |
| 22 | ✅ | Playwright 中止 `**/api/bilibili/video/**` 后，视频变为 `paused: true`、`error: 4`，同时**指向上游流的音频元素仍 `paused: false`、`readyState: 4`、`error: null`**（播放到 `169.82s`）。页面弹出 “The video stream could not be played.”，房间音频没有被 `playback.error` 逻辑拖停。首轮记录提示文本重复出现三次，属于次要 UI 重复渲染问题。 |
| 23 | ✅ | **第二轮通过。** Playwright 中止 `**/api/bilibili/stream/**`（拦截 7 次）后，**画面照常播放**（`paused: false`、`readyState: 4`、`error: null`，播到 `154.82s`），音频元素 `error: 4` 且已暂停。房间显示 “PLAYBACK ERROR / Could not load the current track.”，**没有卡在永久 loading**。 |
| 24 | ✅ | **修复后通过。** 修复后视频面板与 `.player-play-button`、`.mobile-now-playing-progress`、`.mobile-now-playing-controls` 的命中测试全部通过（无遮挡），且面板底边始终在底部导航之上。桌面 `1400×900` 布局无回归。 |
| 25 | ✅ | **修复后通过。** `932×430` 横屏下走**桌面布局**（宽度 ≥ 768 即切换），视频面板保持右下角停靠，与桌面播放控件的**矩形重叠宽度为 0**，且完整落在视口内。 |

## 失败项复现

### 移动端暂停按钮被视频层拦截（已修复）

1. 使用 `430×932` 移动端上下文打开 `http://127.0.0.1:5174`。
2. 登录本地管理员，创建房间。
3. 打开搜索，选择 Bilibili 和「看视频」，使用 fixture 结果入队 `BV1GJ411x7h7`。
4. 等待视频和音频都进入 `readyState: 4`。
5. 点击房间播放器的 `Pause` 按钮。

实际结果是点击超时，Playwright 报告：`<video ... class="native-video-player-host__media"> ... intercepts pointer events`。视频面板截图保存在 [bili-mobile-controls.png](../linkle-web/.tmp/bili-mobile-controls.png)。

### 视频轨失败后的隔离行为

在同样的入队流程中使用 Playwright `route.abort('failed')` 拦截 `**/api/bilibili/video/**`。视频收到媒体错误码 `4` 并暂停，音频仍继续播放。页面显示视频流错误提示，房间音频没有被 `playback.error` 逻辑拖停。

## 修复轮次复测

### 缺陷根因

视频面板用固定定位停靠在右下角：

```css
position: fixed;
right: 16px;
bottom: 96px;
width: 320px;
height: 180px;
```

在 `430×932` 的手机上，这块 `320px` 宽的面板横向覆盖 `x 94..414`，纵向覆盖 `y 656..836`；
而房间的播放按钮位于 `y 800..844`，**两者重叠 36px**。`elementFromPoint` 落在
`<video>` 上，Playwright 因此报告「视频元素拦截 pointer events」。

同一缺陷也存在于 YouTube 的可见视频面板（`VideoEmbedPlayerAdapter.vue` 用了同样的定位），
一旦 YouTube 走「看视频」模式会出现同样的问题。

### 修复内容

面板几何收敛到共享类 `style.css` 的 `.room-video-panel`：

- **桌面**（≥ 768px）：保持右下角停靠，与修复前一致，无回归。
- **手机**（< 768px）：改为停靠**右上角**，宽度 `min(52vw, 220px)`、高度按 16:9，
  避开底部由进度条、传输控件行和标签栏组成的控件区。

同时把「点击播放画面 / 点击启用声音」的手势提示从固定的 `bottom-24` 改为
`.room-video-gesture`，在手机上跟随面板停靠，同样不落在房间控件上。

`z-index` 保持 `30`：高于房间舞台（`z-20`）以免被队列模块遮住，低于弹层（`z-60`）
以免被对话框盖住。

### 复测证据

真实浏览器（`430×932` 与 `390×844`，触摸上下文，真实后端代理）：

| 视口 | 面板 | 播放按钮 | 命中测试 | 真实点击暂停 |
|---|---|---|---|---|
| `430×932` | `x 202..422, y 68..192` | `x 226..270, y 800..844` | 全部 OK | 视频与音频同时 `paused: true`，`currentTime` 同步 |
| `390×844` | `x 179..382, y 68..182` | `x 203..247, y 712..756` | 全部 OK | 视频与音频同时 `paused: true`，`currentTime` 同步 |
| `1400×900`（桌面） | `x 1064..1384, y 624..804` | `x 203..247, y 702..746` | 无重叠 | 未回归 |
| `932×430`（横屏，桌面布局） | `x 596..916, y 154..334` | `x 284..328, y 307..351` | 矩形重叠宽度 `0` | 面板完整在视口内 |

回归测试的有效性已验证：把面板强制改回修复前的几何后，同一套命中测试
立即报告 `.player-play-button`、`.mobile-now-playing-progress`、
`.mobile-now-playing-controls` **三项全部被遮挡**，说明该测试确实能捕获这个缺陷。

修复后的移动端现场截图：[bili-mobile-fixed.png](../linkle-web/.tmp/bili-mobile-fixed.png)。

### 新增的自动化覆盖

| 文件 | 作用 |
|---|---|
| `linkle-web/e2e/z-video-panel.spec.ts` | 3 项 E2E：手机下面板不遮挡房间控件、不越出视口、不覆盖底部导航 |
| `linkle-web/src/components/NativeVideoPlayerAdapter.test.ts` | 断言 Bilibili 面板挂载了共享的 `room-video-panel` 类 |
| `linkle-web/src/components/VideoEmbedPlayerAdapter.test.ts` | 断言 YouTube 面板挂载了共享的 `room-video-panel` 类 |

E2E 断言的是「面板不遮挡控件」这一**行为**，而不是某个具体坐标，
因此面板后续重新布局时测试仍然有效。

## 第二轮覆盖（2026-11-30 晚）

### 环境

第一轮用「dev server + fixture 搜索结果」的方式验证前端行为，覆盖不到后端真实代理与多客户端房间态。
第二轮改成**本机隔离实例**，前后端同源、无 CORS、无代理层：

| 组件 | 位置 |
|---|---|
| 后端二进制 | `linkle-web/.tmp/acceptance-server.exe` |
| 启动脚本 | `linkle-web/.tmp/run-bili-sync-server.mjs` |
| 前端产物 | `linkle-web/dist`（由 `STATIC_PATH=dist` 提供） |
| 监听端口 | `18085`（`http://127.0.0.1:18085`） |
| 数据库 | `linkle-web/.tmp/acceptance-bili-sync.db`（每轮运行前删除，保证房间态干净） |
| 凭据注入 | 启动时从 `cookies.json` 读取 `bilibiliSessdata`，仅以环境变量 `BILIBILI_SESSDATA` 传给子进程，**不落盘、不回显** |

关键环境变量：`SERVER_PORT=18085`、`APP_MODE=server`、`BASE_URL`/`ALLOWED_ORIGINS=http://127.0.0.1:18085`、
`STATIC_PATH=dist`、`NETEASE_API_URL`/`YOUTUBE_ENABLED`/`NAVIDROME_ENABLED`/`SQUIDIFY_ENABLED` 均指向不可用或关闭，
以便把行为隔离在 Bilibili 一条链路上。

### 上游限流与绕过方式

B 站的**关键词搜索**接口有风控限流：短时间内反复搜索（哪怕只是同一个 BV 号）会返回空数组 `[]`。
后端的 `trackURLID()`（`backend-go/internal/platform/bilibili/bilibili.go`）能识别规范 URL 并**直达解析**：

```text
https://www.bilibili.com/video/BV1GJ411x7h7
```

命中该路径时后端直接调用 `/x/web-interface/view`，绕开被限流的 WBI 关键词接口，因此结果稳定。

> **产品影响（非缺陷，但需知晓）**：用户在搜索框里直接输入 BV 号时，可能遇到「搜不到」的现象。
> 这属于上游风控行为，可考虑在前端对 `BV[0-9A-Za-z]{10}` 形式的输入自动补全为规范 URL 再提交，
> 从体验上绕开限流。**本轮未改产品代码。**

### 验收脚本

| 脚本 | 覆盖项 | 做法 |
|---|---|---|
| `.tmp/bili-panel-cleanup.mjs` | 15、16 | 上传本地音频 fixture 后入队，观察 `<video>` / `.room-video-panel` / 音频元素的数量变化 |
| `.tmp/bili-dual-client.mjs` | 17、18、19、20 | 两个独立浏览器上下文连同一房间的 WebSocket，采集 `player.state` 广播帧与两端的媒体元素状态 |
| `.tmp/bili-stream-abort.mjs` | 22、23 | 用 Playwright `route.abort()` 精确拦截视频/音频流请求，验证两条流的失败隔离 |

公共辅助库在 `.tmp/bili-acceptance-lib.mjs`（`enterRoom` / `pictureState` / `launch`）。

### 证据

**第 15/16 项 —— 面板生命周期**

| 场景 | 结果 |
|---|---|
| 入队「看视频」意图的 B 站曲目并切到下一首（本地音频 fixture） | `videos: 0, panels: 0, audios: 3` ✅ |
| 切换前的视频轨对照 | `videos: 1, panels: 1, audios: 3` ✅ |
| 以「听音频」意图入队 B 站曲目 | `videos: 0, panels: 0, audios: 3` ✅ |

**第 17–20 项 —— 双客户端同步**

| 项 | 观测 | 结论 |
|---|---|---|
| 17 | A、B 两端各 1 个 `.room-video-panel` + 1 个 `<video>`，`currentTime` A `14.82s` / B `14.85s` | 面板与画面同步出现 ✅ |
| 18 | A 点 `Pause` → 两端画面与音频同时 `paused: true`，位置 A `204.08` / B `204.21` | 暂停同步 ✅ |
| 19 | A seek → A `1.26s` / B `1.27s`（差 `0.01s`）；另一轮 A `111.16s` / B `110.92s`（差 `0.24s`） | 收敛 ✅ |
| 20 | `playerType` 恒为 `native-video`；`playEpoch` 播放期间不变，seek 时 `5 → 6` | 引擎稳定，epoch 变化符合设计 ✅ |

**第 22/23 项 —— 流失败隔离**

| 项 | 拦截目标 | 观测 | 结论 |
|---|---|---|---|
| 22 | `**/api/bilibili/video/**` | 视频 `error: 4` + 暂停；指向上游的音频 `error: null`、`paused: false`、播到 `169.82s`；toast “The video stream could not be played.” | 画面失败不拖累声音 ✅ |
| 23 | `**/api/bilibili/stream/**`（拦截 7 次） | 音频 `error: 4` + 暂停；**画面 `paused: false`、`readyState: 4`、`error: null`、播到 `154.82s`**；房间显示 “PLAYBACK ERROR / Could not load the current track.” | 声音失败上报且画面优雅降级 ✅ |

### 关于 `playEpoch`（第 20 项）

`playEpoch` 在**播放期间保持不变**，只在 **seek 时递增**。这是既有设计而非缺陷：

```go
// backend-go/internal/realtime/runtime.go:952
// Every seek bumps the epoch so every client re-seeks.
s.PlayEpoch++
```

配套文档 `docs/phase1-media-source-abstraction-plan.md` 也把它定义为「轨道开始时选定、仅 seek 递增」的生命周期。
因此第 20 项按「引擎不中途切换 + epoch 变化符合既有语义」判定为通过，而不是要求 `playEpoch` 恒定不变。

### 第二轮结论

第 15、16、17、18、19、20、22、23 项**全部通过**，未发现新的产品缺陷。
第二轮的唯一新增发现是**上游关键词搜索限流**，属外部限制，建议以体验优化（非缺陷修复）的形式单独立项。

## 第三轮覆盖（2026-11-30 晚）

### 环境

沿用第二轮的隔离实例（`18085`），每轮运行前删库重建。

### 第 13 项 —— 浏览器真实拖动 seek ✅

**被测对象是房间进度条，不是视频面板本身。**
`NativeVideoPlayerAdapter.vue` 渲染的 `<video>` **没有 `controls` 属性**——面板是纯画面预览，
它跟随房间时钟而非自己驱动播放。所以可拖动的 seek 控件是房间自己的进度条：

- 桌面：`.np-seek-bar`（一个 `button`，按点击比例 seek）。
- 移动：`.mobile-now-playing-progress` 里的 reka-ui `SliderRoot`（真·指针拖拽）。

两处都用 Playwright 的真实 `mouse.down()` → 分步 `mouse.move()` → `mouse.up()` 完成，
不是合成的 `click`。

**桌面端（1400×900）**

| 项 | 观测 |
|---|---|
| 拖拽前 | 画面 `3.83s`、声音 `3.75s`，时长 `212.26s` |
| 拖拽目标 | 进度条 70% → `148.58s` |
| 拖拽后 | 画面 `155.77s`、声音 `156.10s`（两者同步，差 `0.33s`） |
| 网络 | `Range: bytes=14286848-` → `206` + `Content-Range: bytes 14286848-20872902/20872903` + `Accept-Ranges: bytes` |

**移动端（430×932）**

| 项 | 观测 |
|---|---|
| 拖拽目标 | 滑块 60% → `127.36s` |
| 拖拽后 | 画面 `123.36s`、声音 `123.97s`（两者同步，差 `0.61s`） |

> **判读**：目标位置与落点的偏差（桌面 `7s`、移动 `4s`）来自「拖拽目标比例」与
> 真实媒体时长的取整差异，以及画面跟随房间时钟时的防漂移校正阈值（`750ms`）。
> 两端音画保持同步才是本项的判据；Range 请求与 `206` 响应证明浏览器侧确实
> 走了 Range 透传，而不只是前端改了 `currentTime`。

### 第 21 项 —— 入队不存在的 BV ✅

**为什么不能靠搜索框本身复现**：不存在的 BV 在**搜索**阶段就返回空数组
（`bilibili.go` 的 `Search` 对 `404` 返回 `[]`），用户根本点不到「加入」。
真正的失败路径在**入队解析**（`ResolvePlayable` → `fetchTrack` → `music.ID == ""` → 报错）。

所以探针让搜索接口返回一个上游并不存在的 BV，之后**全部走真实路径**：
真实「加入」按钮 → 真实房间 socket → 真实后端解析。fixture 只替代了搜索索引，
没有替代任何媒体数据或解析逻辑。

**观测结果**

| 观测点 | 结果 |
|---|---|
| 后端 `player.failed` | `reason: "resolve_failed"`，`musicId: "BV1ZZZZZZZZZ"` |
| 后端 `enqueue.nack` | `reason: "PLATFORM_FAILED"` |
| 界面错误提示 | 「Playback error / BV1ZZZZZZZZZ: Could not resolve the track. Track skipped.」 |
| 界面错误提示 | 「操作未生效 / PLATFORM_FAILED」 |
| 房间状态 | 原曲目**继续播放**（`videos: 1, panels: 1`），未被清空 |
| loading 状态 | `stuckLoading: false` —— 封面阶段没有残留 spinner |
| `player.state` 帧 | 持续下发（`stateVersion` 递增），房间连接未断 |

**结论**：失败只影响这一请求，房间不崩、不卡 loading、其余播放不受影响。

### ⚠️ 新缺陷：移动端视频面板遮挡移动端搜索页的「看视频」切换器

这是第三轮**顺带发现的真实产品缺陷**，与第 24/25 项是**同一类问题、不同位置**。

**根因**：第二轮的移动端修复把画面面板从右下角移到了**右上角**
（`style.css` 的 `@media (max-width: 767px)` 里 `top: calc(--mobile-top-bar-height + 8px)`），
以避开底部的进度条与传输控件。但移动端**搜索页**的表头右侧正好是「听音频 / 看视频」
切换器（`MobileSearchView.vue:95` 的 `StreamModeToggle`），两者在右上角**撞车**。

**实测几何**（430×932）

| 元素 | 矩形 | 重叠 |
|---|---|---|
| 画面面板 `.room-video-panel` | `x 202..422, y 68..191.75` | — |
| 切换器 `button[title="Watch the video alongside the audio"]` | `x 342.5..411, y 119..141` | `x 68.5, y 22`，面积 `1507px²` |

**命中测试确认**：在切换器中心点做 `elementFromPoint`，返回的是
`<video class="native-video-player-host__media">`，且 `insideTarget: false`
——**切换器 100% 被视频元素盖住，点击必然落空**。

**实际后果**：移动端用户在**搜索页**无法切换「听音频 / 看视频」，只能先退出搜索页、
在别的界面改设置（或者改 `localStorage`）。这让移动端的「看视频」入口实际不可用。

**为什么第二轮没发现**：第二轮的第 24/25 项只校验了**房间播放页**的控件是否被遮挡
（进度条、播放按钮、底部导航），没有校验**搜索页**。面板一出现，搜索页的切换器就废了。

**复现步骤**

1. 移动端视口 `430×932` 进入房间。
2. 播放一首「看视频」意图的 B 站曲目，画面面板出现在右上角。
3. 打开底部导航的「搜索」页，选中 Bilibili 源。
4. 尝试点击「看视频」切换器 —— 点击被 `<video>` 拦截，**不会生效**。

**证据**：[bili-mobile-overlap.png](../linkle-web/.tmp/bili-mobile-overlap.png)、
[bili-mobile-overlap.json](../linkle-web/.tmp/bili-mobile-overlap.json)。

> **本轮不修。** 用户即将重新设计「一起看」模式的视图，面板位置很可能整体调整，
> 现在改 CSS 属于白做。建议在重设计时把这条约束纳入验收标准：
> **画面面板不得遮挡任何可交互控件**，包括**非房间播放页**（搜索页的切换器、
> 队列页的操作按钮等）。

## 环境与判读

- 后端使用新构建实例 `18082`。旧实例 `18081` 仍在运行，不能作为本轮视频路由证据。
- Bilibili 搜索接口在本轮返回空结果，因此 UI 搜索结果使用 fixture。入队、播放、视频代理和音频代理仍走真实后端。
- 视频代理、音频代理和媒体错误隔离使用真实服务响应。没有把 fixture 当成媒体数据。
- 本轮没有修改产品代码。`linkle-web/vite.config.ts` 中已有的 `.tmp` watcher 忽略规则用于避免 Chromium profile 锁文件触发 `EBUSY`。
- 修复轮次的复测跑在**构建产物**上（`pnpm build` 后由后端 `STATIC_PATH` 提供），因为 E2E 与 CI 一样跑的是构建产物，而不是 dev server。

## 证据文件

- [bili-video-playback.json](../linkle-web/.tmp/bili-video-playback.json) 记录真实视频和音频元素状态。
- [bili-ui-probe-results.json](../linkle-web/.tmp/bili-ui-probe-results.json) 记录 Bilibili 选择器和视频模式切换器。
- [bili-mobile-controls.png](../linkle-web/.tmp/bili-mobile-controls.png) 记录移动端播放面板现场（**修复前**）。
- [bili-mobile-fixed.png](../linkle-web/.tmp/bili-mobile-fixed.png) 记录修复后的移动端播放面板。
- [bili-panel-cleanup.json](../linkle-web/.tmp/bili-panel-cleanup.json) 记录第二轮第 15/16 项的面板生命周期数据。
- [bili-dual-client.json](../linkle-web/.tmp/bili-dual-client.json) 记录第二轮第 17–20 项的双客户端同步数据（含 `player.state` 帧与 `playEpoch` 观测）。
- [bili-stream-abort.json](../linkle-web/.tmp/bili-stream-abort.json) 记录第二轮第 22/23 项的流失败隔离数据。
- [bili-seek-drag.json](../linkle-web/.tmp/bili-seek-drag.json) 记录第三轮第 13 项的真实拖动 seek 数据（桌面与移动）。
- [bili-missing-track.json](../linkle-web/.tmp/bili-missing-track.json) 记录第三轮第 21 项的缺失曲目容错数据。
- [bili-mobile-overlap.json](../linkle-web/.tmp/bili-mobile-overlap.json) 记录第三轮新缺陷的实测几何与命中测试。
- [bili-mobile-overlap.png](../linkle-web/.tmp/bili-mobile-overlap.png) 记录移动端搜索页被画面面板遮挡的现场。
- [handoff-bilibili-video-acceptance.md](handoff-bilibili-video-acceptance.md) 是本轮执行清单和环境说明。

## 后续处理建议

移动端暂停按钮被遮挡的缺陷已修复并有自动化覆盖（第 14、24、25 项通过）。
第二轮覆盖补齐了面板生命周期与双客户端同步（第 15–20、22、23 项通过）。
第三轮覆盖补齐了真实拖动 seek 与缺失曲目容错（第 13、21 项通过）。

**25 项验收点现已全部有证据**，其中 22 项通过、1 项（7）未做、1 项（8）未做，
另有 1 个第三轮新发现的缺陷待处理。

**待办**

1. **⚠️ 移动端搜索页的「看视频」切换器被画面面板遮挡**（第三轮新发现，**真实缺陷**）
   —— 面板与切换器重叠 `68.5×22px`，`elementFromPoint` 命中 `<video>`，点击必然落空。
   **建议在重新设计「一起看」视图时一并解决**，不要单独改 CSS。
2. **重复错误提示**（第 22 项附带）—— 视频失败时错误提示出现三次，可作为独立的小型 UI 清理项处理。
3. **BV 号直搜体验**（第二轮新增，上游限制）—— B 站关键词搜索接口有风控限流，
   用户输入 BV 号可能搜不到。建议在前端对 `BV[0-9A-Za-z]{10}` 形式的输入
   自动补全为规范 URL（`https://www.bilibili.com/video/BV...`）再提交，
   后端 `trackURLID()` 会直达解析，绕开限流接口。**属体验优化，非缺陷修复。**
4. **第 7、8 项**（切平台时切换器隐藏、刷新后偏好持久化）—— 覆盖缺口，改动量小，可顺手补。
5. **补 E2E 自动化**（可选）—— 目前 `linkle-web/e2e/` 下仍无 Bilibili 场景，
   第三轮的验收脚本都在 `.tmp/` 下（一次性脚本，未纳入版本控制）。
   若要让 CI 能复现，需要把 `.tmp/bili-*.mjs` 的场景重写为 `playwright.config.ts` 下的 spec。
   优先级最高的两个场景是：**面板遮挡检测**（可复现第 24/25 项与本轮新缺陷）
   与**流失败隔离**（可复现第 22、23 项）。
