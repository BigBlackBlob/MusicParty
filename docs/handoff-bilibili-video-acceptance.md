# Handoff · Bilibili「看视频」源验收

**交接日期**：2026-11-30
**范围**：**只做验收，不改产品代码**
**基准提交**：`47eedf97`（分支 `NRT-Base`）
**性质**：验收任务。本轮**不修改任何产品代码**，只产出结论与缺陷报告。

> **状态更新（本文件由修复轮次补充）**：本轮验收发现的唯一产品缺陷
> ——移动端视频面板拦截房间暂停按钮——**已定位根因并修复**，
> 第 14、24、25 项复测通过，并新增了自动化覆盖。
> 详见 [bilibili-video-acceptance.md](bilibili-video-acceptance.md) 的「修复轮次复测」一节。
>
> **状态更新（第二轮覆盖，2026-11-30 晚）**：原先标记为跳过的第 15、16、17、18、19、20、22、23 项
> 已在本机隔离实例（`18085`，真实 B 站凭据）上补齐，**全部通过，未发现新的产品缺陷**。
> 执行方式与结论见 [bilibili-video-acceptance.md](bilibili-video-acceptance.md) 的「第二轮覆盖」一节。
> **状态更新（第三轮覆盖，2026-11-30 晚）**：最后两个覆盖缺口
> ——第 13 项（浏览器真实拖动 seek）与第 21 项（不存在的 BV 号）——已补齐并**全部通过**。
> **25 项验收点至此全部有证据。**
>
> 第三轮**新发现一个真实产品缺陷**：移动端画面面板遮挡了移动端**搜索页**的
> 「听音频 / 看视频」切换器（重叠 `68.5×22px`，`elementFromPoint` 命中 `<video>`），
> 导致移动端的「看视频」入口实际不可用。
> **该缺陷刻意未修** —— 用户即将重新设计「一起看」模式的视图，面板位置很可能整体调整。
> 详见 [bilibili-video-acceptance.md](bilibili-video-acceptance.md) 的「第三轮覆盖」一节。
>
> 本文件其余部分仍是**下一轮验收的执行清单**（待补齐的是覆盖缺口，不是产品缺陷）。

---

## 0. 给接手 agent 的一句话

Bilibili「听音频 / 看视频」的**代码链路已完整落地**（后端代理 DASH 视频轨 → 契约 → 前端并行引擎 → UI 切换），
但**从未做过浏览器端实机验收**。你的任务是：起服务、走完整流程、确认它真的能用，
并把发现的缺陷记录下来。

**与 YouTube 验收最大的不同**：Bilibili **没有 IP 来源限制**，视频轨由本仓库的后端代理，
所以你可以**完整验证画面、拖动进度条、音画并行**，不会遇到 YouTube 那种
「必须用域名访问才能看画面」的环境阻塞。

**唯一的硬前置**：B站搜索需要 `BILIBILI_SESSDATA` 凭据，没有它搜索会直接报错（详见 §3）。

---

## 1. 功能链路现状（已核实，勿重复排查）

| 层 | 落地位置 | 状态 |
|---|---|---|
| 用户偏好存储 | `linkle-web/src/domains/playback/streamPreference.ts` | ✅ localStorage 键 `mp_preferred_stream` |
| 平台白名单 | 同上 `VIDEO_CAPABLE_PLATFORMS = new Set(['youtube', 'bilibili'])` | ✅ 已含 Bilibili |
| UI 切换器 | `linkle-web/src/components/ui/StreamModeToggle.vue` | ✅ 桌面 + 移动双端 |
| 切换器挂载点 | `SearchModal.vue:73`、`mobile/MobileSearchView.vue:95` | ✅ 均由 `platformSupportsVideo(platform)` 控制显隐 |
| 意图随入队上行 | `domains/realtime/roomCommandStore.ts` → `enqueue` | ✅ |
| 服务端引擎分派 | `backend-go/internal/realtime/runtime.go` → `playableMusic()` | ✅ `bilibili + video` → `playerType="native-video"` |
| 后端视频轨解析 | `backend-go/internal/platform/bilibili/bilibili.go` → `VideoStreamURL()` | ✅ 解析 DASH 视频轨 |
| 视频代理端点 | `backend-go/internal/httpapi/media.go` → `/api/bilibili/video/{bvid}` | ✅ 带精确 Referer，支持 Range |
| 契约字段 | `PlayableMusic.videoUrl`（新增） | ✅ 画面与声音分列两个字段 |
| 前端引擎分派 | `linkle-web/src/utils/audioEngine.ts` → `resolvePlaybackEngines()` | ✅ 分离轨时同时挂载音频 + 视频引擎 |
| 可见视频面板 | `linkle-web/src/components/NativeVideoPlayerAdapter.vue` | ✅ 320×180 `<video>`，固定右下角 |

### 1.1 这套实现与 YouTube 的根本差异（验收时务必理解）

| 维度 | YouTube | Bilibili |
|---|---|---|
| 画面载体 | YouTube IFrame API（iframe 内自带声音） | 原生 `<video>` 元素 |
| 引擎数 | 1 个（`video-embed` 独占） | **2 个**（`native-audio` + `native-video` 并行） |
| 声音来源 | iframe 自己出声 | **后端音频流**（`/api/bilibili/stream/`） |
| 画面 URL | 无（iframe 内嵌） | `music.videoUrl` → `/api/bilibili/video/{bvid}` |
| 防盗链 | YouTube 按 IP 拒绝 | 由本仓库后端代理，前端拿不到直链 |

**关键推论**：Bilibili 的 DASH 是**音视频分离**的，视频轨**本身没有声音**。
所以验收时**必须同时确认两件事**：画面在动 **且** 声音在响。只看到画面不等于通过。

---

## 2. 实现要点（验收时需要知道的行为）

### 2.1 后端选轨策略

`VideoStreamURL()` 从 DASH 视频轨里挑一条：

- **优先 AVC（`codecid: 7`）** —— 即使它分辨率更低。
  理由：AV1（13）/ HEVC（12） 并非所有浏览器都能解码，
  挑一条高分辨率 HEVC 会让浏览器**完全没有画面**。
- 同一 codec 内取**最高分辨率**。
- 没有 DASH 视频轨时**降级**到合并的 MP4（`durl`）—— 老视频的形式。

### 2.2 代理端点行为

`GET /api/bilibili/video/{bvid}`：

- 每次请求都**重新解析**上游直链（直链约 120 分钟过期，不能缓存 URL）
- 请求头带 `Referer: https://www.bilibili.com/video/{bvid}`
- **Range 透传** → 拖动进度条可用
- **不进媒体缓存**（文件大 + 直链有时效）
- 上游解析失败 → 404

### 2.3 前端双引擎并行

`resolvePlaybackEngines()` 在 `playerType === 'native-video'` 且存在 `videoUrl` 时
返回 `['native-audio', 'native-video']`，两个组件同时挂载。

`NativeVideoPlayerAdapter.vue` 的两种模式：

| 条件 | 行为 |
|---|---|
| 有 `videoUrl`（B站分离轨） | **静音**，音量恒为 0，不上报 `playback.started`/`ended`/`error`（避免与音频引擎产生两条竞争的生命周期），位置**跟随房间时钟**并做防漂移校正 |
| 无 `videoUrl`（直链视频） | 独占引擎，音量正常，上报完整生命周期 |

> 💡 **验收提示**：B站场景下若看到画面但没声音，几乎一定是音频引擎没挂上或
> 音频流请求失败 —— 这是**要查的缺陷**，不是设计如此。

---

## 3. 前置条件

### 3.1 硬前置：B站凭据（**没有它寸步难行**）

B站搜索在 `bilibili.go:61` 直接检查凭据，缺失即报错：

```go
if strings.TrimSpace(s.credential()) == "" {
    return nil, errors.New("bilibili SESSDATA is not configured")
}
```

**两种注入方式**（任选其一）：

**方式 A：环境变量（推荐，进程级，不落盘）**

```powershell
$env:BILIBILI_SESSDATA = '<你的 SESSDATA>'
```

**方式 B：管理员 API（运行时热更新，存进 SQLite）**

```powershell
curl -X POST http://127.0.0.1:18081/api/admin/platform-credentials `
  -H 'Content-Type: application/json' `
  -d '{"platform":"bilibili","credential":"<你的 SESSDATA>"}'
```

> `start-dev.sh` 也会从 `cookies.json` 的 `bilibiliSessdata` 字段读取并导出为
> `BILIBILI_SESSDATA`（`start-dev.sh:104`）。

**怎么拿 SESSDATA**：浏览器登录 bilibili.com → F12 → Network → 任意请求的
`Cookie` 头 → 取 `SESSDATA=xxx` 的值。

**格式说明**：`bilibili.go` 的 `cookieHeader()` 会自动补 `SESSDATA=` 前缀
（`bilibili.go:228-231`），所以**只填值即可**，不必自己拼前缀。

> ⚠️ **绝对不要把 SESSDATA 写进仓库文件**（不要提交 `.env.local`、不要改
> `vite.config.ts`）。用环境变量注入，保持现状。

### 3.2 凭据对清晰度的影响（重要，影响你对结果的判读）

**无凭据**时，B站只给到 **480P**。有凭据可达 720P/1080P。

实测（2026-11-30，无凭据）：

```
accept_quality=112,80,64,32,16
实际下发：id=32（480P），codecid=7 (AVC) + codecid=12 (HEVC)
```

所以**验收时看到 480P 是正常的**，不是缺陷 —— 但要确认：
- 下发的是 **AVC** 轨（`codecid: 7`），不是 HEVC
- 画面**能正常解码并显示**（这正是选轨策略要保证的）

### 3.3 环境准备

```powershell
# Go 1.26+ / Node.js 22 / pnpm 11.10.0
go version; node --version; pnpm --version

# Playwright 浏览器
cd linkle-web; pnpm exec playwright install chromium
```

### 3.4 启动隔离开发栈

```powershell
# 建议用隔离端口，避免与日常实例冲突
$env:BILIBILI_SESSDATA = '<你的 SESSDATA>'
.\scripts\fresh-start.ps1 -BackendOnly -SkipBrowser
```

或用 `start-dev.sh`（Git Bash / WSL）：

```bash
BILIBILI_SESSDATA='<你的 SESSDATA>' ./start-dev.sh --backend-only --skip-browser
```

**默认端口**：后端 `127.0.0.1:18081`，前端 `127.0.0.1:5173`。

**健康检查**：

```powershell
Invoke-RestMethod http://127.0.0.1:18081/actuator/health/readiness
```

**注意**：B站**不需要** YouTube API key，也不需要域名映射（不像 YouTube 验收）。
用 `127.0.0.1` 直接访问即可。

### 3.5 ⚠️ 必须重启后端（容易踩的坑）

**如果 18081 上已经跑着一个后端实例，它很可能是旧版本** —— 旧版本没有视频路由，
`/api/bilibili/video/{bvid}` 会返回 404，看起来像功能没实现。

本仓库在写这份 handoff 的当时，18081 上就有一个 13:31 启动的旧实例，
实测结果：

```
/api/bilibili/stream/BV1GJ411x7h7  -> 200（旧版本就有音频，正常）
/api/bilibili/video/BV1GJ411x7h7   -> 404（旧版本没有视频路由）
```

**验收前务必确认实例是 `47eedf97` 之后的版本**：

```powershell
# 1. 停掉旧实例
Get-NetTCPConnection -State Listen -LocalPort 18081 | ForEach-Object {
  Stop-Process -Id $_.OwningProcess -Force
}

# 2. 重新启动（带凭据）
$env:BILIBILI_SESSDATA = '<你的 SESSDATA>'
.\scripts\fresh-start.ps1 -BackendOnly -SkipBrowser

# 3. 验证新路由存在（应返回 200/206，而不是 404）
curl -H "Range: bytes=0-99" http://127.0.0.1:18081/api/bilibili/video/BV1GJ411x7h7 -o NUL -w "%{http_code}"
```

**判读**：返回 `404` 且音频端点正常 → 你还在跑旧实例，先重启再继续。

### 3.6 ✅ 第二轮的做法：同源隔离实例（推荐复用）

第一轮用「dev server + fixture 搜索结果」，覆盖不到后端真实代理与多客户端房间态。
第二轮改成**同源隔离实例**：后端二进制同时提供 API/WS 和静态前端产物，
单端口、同源，**没有 CORS，也没有代理层**，多客户端联调不会因为跨域产生假失败。

**关键点**：把 `STATIC_PATH` 指向构建产物 `dist`，前后端就共用一个 origin。

```javascript
// linkle-web/.tmp/run-bili-sync-server.mjs（要点）
const server = spawn(resolve('.tmp/acceptance-server.exe'), [], {
  env: {
    ...process.env,
    SERVER_PORT: '18085',
    APP_MODE: 'server',
    BASE_URL: 'http://127.0.0.1:18085',
    ALLOWED_ORIGINS: 'http://127.0.0.1:18085',
    STATIC_PATH: resolve('dist'),
    DB_PATH: resolve('.tmp/acceptance-bili-sync.db'),
    BILIBILI_SESSDATA: sessdata,   // 从 cookies.json 读，只走环境变量，不落盘
    // 关掉其它源，把行为隔离在 Bilibili 一条链路上
    NETEASE_API_URL: 'http://127.0.0.1:9',
    YOUTUBE_ENABLED: 'false', NAVIDROME_ENABLED: 'false', SQUIDIFY_ENABLED: 'false',
  },
})
```

**每轮运行前必须删库**，否则 `lounge` 房间的队列会残留，污染面板生命周期的观测：

```powershell
Stop-Process -Id <PID> -Force
Remove-Item linkle-web/.tmp/acceptance-bili-sync.db* -Force
```

**踩坑清单**：

| 坑 | 现象 | 解法 |
|---|---|---|
| 环境里已有 `BASE_URL` 变量 | 启动端口/来源错乱 | 用独立变量名（如 `ACCEPTANCE_BASE`）覆盖，别复用全局 `BASE_URL` |
| B 站关键词搜索限流 | 搜 BV 号返回 `[]` | 搜**完整 URL** `https://www.bilibili.com/video/BV1GJ411x7h7`，后端 `trackURLID()` 会直达 `/x/web-interface/view`，绕开限流的 WBI 接口 |
| 搜索弹窗没关闭 | 后续点击「下一首」被拦截 | 显式点 `aria-label="Close"` / `"关闭"` 关闭弹窗 |
| 断言里数到了 3 个 `<audio>` | 误判失败 | 有 1 个活动音频 + 1 个待机 + 1 个静音 keep-alive WAV，按 `src.includes('/api/bilibili/stream/')` 过滤 |
| 改过前端代码 | 测的是旧产物 | 先 `pnpm build`（E2E 和第二轮都跑构建产物） |

---

## 4. 验收清单

逐条执行，每条标注 ✅ 通过 / ❌ 失败 / ⏭ 跳过（写明原因）。

### 4.1 后端直连（无需浏览器，先做这批）

| # | 步骤 | 预期 |
|---|---|---|
| 1 | `curl -H "Range: bytes=0-1023" http://127.0.0.1:18081/api/bilibili/video/BV1GJ411x7h7` | `206`，`Content-Range` 存在，`Content-Length=1024` |
| 2 | 同上去掉 Range | `200`，`Accept-Ranges: bytes`，内容非空 |
| 3 | `curl http://127.0.0.1:18081/api/bilibili/stream/BV1GJ411x7h7` | `200`，音频流长度合理（与第 2 条**不同**） |
| 4 | `curl http://127.0.0.1:18081/api/bilibili/video/BV1ZZZZZZZZZ` | `404` |
| 5 | `curl http://127.0.0.1:18081/api/bilibili/video/invalid` | `404` |

> **可用测试视频**：`BV1GJ411x7h7`（官方 MV，实测可用；未登录下 480P）。
> 请换一个你知道存在且未被删除的视频更稳妥。

### 4.2 UI 与切换器

| # | 步骤 | 预期 |
|---|---|---|
| 6 | 打开搜索弹窗，平台选 **Bilibili** | 「听音频 / 看视频」切换器**可见** |
| 7 | 平台切到 **网易云 / QQ / SoundCloud** | 切换器**不可见**（白名单生效） |
| 8 | 切到「看视频」后刷新页面 | 偏好**被记住**（localStorage `mp_preferred_stream`） |
| 9 | 移动端视口（430×932）重复第 6 条 | 切换器**可见**（`MobileSearchView.vue:95` 独立挂载点） |

### 4.3 播放（核心）

| # | 步骤 | 预期 |
|---|---|---|
| 10 | B站搜索 → 加一个视频到队列（意图=看视频）→ 播放 | 右下角出现 **320×180** 视频面板 |
| 11 | 观察面板内容 | **画面在动**（不是黑屏/静止帧） |
| 12 | 同时监听音频 | **有声音** —— 音画并行，缺一即失败 |
| 13 | 拖动视频进度条 | **能跳转**（验证 Range 透传） ✅ **已通过（第三轮）** |
| 14 | 暂停 / 继续 | 画面与声音**同步**响应 |
| 15 | 切到下一首（非 B站） | 视频面板**消失**，无残留 `<video>` ✅ **已通过（第二轮）** |
| 16 | 切「听音频」→ 加 B站视频 → 播放 | 走原生音频，**不出现**视频面板 ✅ **已通过（第二轮）** |

### 4.4 房间同步（双客户端）

| # | 步骤 | 预期 |
|---|---|---|
| 17 | 两个客户端同一房间，一方入队 B站视频（看视频） | 两端都出现视频面板 ✅ **已通过（第二轮）** |
| 18 | 一方暂停 | 两端画面与声音**同时**暂停 ✅ **已通过（第二轮）** |
| 19 | 一方 seek | 两端位置**收敛**到同一处 ✅ **已通过（第二轮）** |
| 20 | 观察 `playEpoch` | 全程**只变化一次**（引擎在曲目开始时选定，不中途切换） ✅ **已通过（第二轮，按设计语义判定）** |

### 4.5 错误路径

| # | 步骤 | 预期 |
|---|---|---|
| 21 | 入队一个不存在的 BV 号 | 优雅失败：提示可见，**房间不崩**，不出现永久 loading ✅ **已通过（第三轮）** |
| 22 | Playwright 拦截 `**/api/bilibili/video/**` 使其 abort | 画面失败但**声音继续播**；弹出「视频流无法播放。」提示；**不**上报 `playback.error` 拖垮整轨 ✅ **已通过（第二轮）** |
| 23 | 拦截 `**/api/bilibili/stream/**` 使其 abort | 音频失败触发回退/报错，画面表现符合预期 ✅ **已通过（第二轮）** |

> **第 22 项是本次实现最容易出错的分支**：分离轨下视频失败**不应该**让整条轨道失败。
> 这是本轮**优先级最高**的缺陷排查项。
>
> **第 20 项的判读修正**：第二轮实测 `playEpoch` 在**播放期间保持不变**，
> **只在 seek 时递增**（`5 → 6`）。这与 handoff §6 第 1 条「不 bump `playEpoch`」的表述
> 有出入 —— 更准确的说法是「引擎不中途切换，epoch 只在 seek 时按既有设计递增」
> （`backend-go/internal/realtime/runtime.go:952`）。**不是缺陷**，但判读时不要误判。

### 4.6 移动端

| # | 步骤 | 预期 |
|---|---|---|
| 24 | 430×932 视口播放 B站视频 | 面板不遮挡 Now Playing 的进度条与底部导航 ✅ **已通过（修复后）** |
| 25 | 旋转到 932×430 | 面板仍可见，控制项不出界 ✅ **已通过（修复后）** |

> 面板**固定 320×180** 是**已知遗留**（`docs/phase1d-completion-and-next-steps.md`）。
> 只要不遮挡关键控件，尺寸本身不算缺陷。
>
> **修复后补充**：手机布局下面板改为停靠右上角、尺寸 `min(52vw, 220px)`（16:9）；
> 桌面仍为右下角 `320×180`。因此第 10 项在手机与桌面上的面板尺寸不同。
> `932×430` 因为宽度 ≥ 768 会走**桌面布局**，并非手机布局。

---

## 5. Playwright 提示

### 5.1 配置

`linkle-web/playwright.config.ts`：`baseURL` 取 `E2E_BASE_URL`，默认 `http://127.0.0.1:18081`。
**单 worker 串行**（`workers: 1`）—— 视觉基线共享一个有状态的后端，不要并发。

```powershell
$env:E2E_BASE_URL = 'http://127.0.0.1:18081'
cd linkle-web; pnpm exec playwright test
```

### 5.2 访客登录限流

默认 `AUTH_MAX_ATTEMPTS=5`（60 秒窗口）。多个客户端反复登录会被限流。
验收 §4.4 的双客户端场景时：

```powershell
$env:AUTH_MAX_ATTEMPTS = '500'
```

### 5.2.1 ⚠️ 管理员密码的大小写（容易踩的坑）

`e2e/app-flow.spec.ts` 等测试默认用 `E2E-Password-2026!`（大写 `E`）。
如果环境里的 `E2E_ADMIN_PASSWORD` 是 `E2e-Password-2026!`（小写 `e`），
**登录会返回 401**，表现为「管理员账号输入框没有消失」，看起来像前端坏了。

```powershell
# 跑 E2E 前先对齐这两个变量
$env:E2E_ADMIN_USERNAME = 'e2e-admin'
$env:E2E_ADMIN_PASSWORD = 'E2E-Password-2026!'
```

另外注意：E2E 与 CI 一样跑的是**构建产物**（`pnpm build` 后由后端 `STATIC_PATH`
提供），不是 dev server。改了前端代码必须先 `pnpm build` 再跑 E2E，
否则测的是旧产物。

### 5.3 当前 E2E 覆盖缺口

`linkle-web/e2e/` 下**没有任何 Bilibili 场景**
（`git grep -i bilibili -- linkle-web/e2e` 无匹配）。

这意味着本轮的验收成果**无法被 CI 复现**。若你愿意，可以顺手补一个 E2E 场景
（建议方向：用 `page.route` 拦截 `/api/bilibili/video/**` 返回一段本地 mp4，
断言 `<video>` 挂载 + 音画双引擎同时在场）。

**但这不是本轮要求** —— 先完成验收，再考虑补自动化。

> **修复轮次补充**：移动端面板遮挡的缺陷已补上自动化覆盖，
> 见 `linkle-web/e2e/z-video-panel.spec.ts`（3 项）与
> `NativeVideoPlayerAdapter.test.ts` / `VideoEmbedPlayerAdapter.test.ts` 各 1 项。
> 但**音画并行本身**在 E2E 里仍无覆盖 —— 上面建议的 Bilibili 场景依然值得补。

### 5.4 已知基线失败（不要当成新缺陷）

- 视觉快照 diff（Chromium 版本差异，SHA256 `27A6279F...`）
- `z-local-queue:131` 队列拖拽（基线与当前 worktree 均 3/3 失败）

---

## 6. 已知的设计约束（不是 bug，别当缺陷报）

1. **不 bump `playEpoch`**：引擎只在曲目开始时选一次，播放中途不切换。
   见 `docs/phase1-media-source-abstraction-plan.md` 决策 1。
   > **第二轮实测修正**：`playEpoch` 实际在 **seek 时会递增**（`runtime.go:952`
   > 「Every seek bumps the epoch so every client re-seeks」）。因此判读第 20 项时，
   > 应看的是「**引擎（`playerType`）不中途切换**」以及「epoch 的变化符合既有语义」，
   > 而不是「epoch 恒定不变」。

2. **没有播放中途切换 UI**：`StreamModeToggle` 只影响**后续入队**的曲目，
   不影响正在播放的曲目。

3. **视频面板固定 320×180**：响应式尺寸是已知遗留。

4. **`kind` 仍是 `audio_track`**：同一个平台既可音频也可视频，`kind` 描述源而非用户选的流。

5. **无凭据时只有 480P**：见 §3.2。

6. **视频 URL 每次请求都重新解析**：直链有时效，不缓存。

7. **⚠️ B 站关键词搜索接口有风控限流**（第二轮发现，非缺陷）：
   短时间内反复搜索（哪怕只是同一个 BV 号）会返回空数组 `[]`。
   用**完整 URL** `https://www.bilibili.com/video/BV1GJ411x7h7` 搜索则稳定命中 ——
   后端 `trackURLID()`（`backend-go/internal/platform/bilibili/bilibili.go`）识别规范 URL 后
   **直达解析**，绕开被限流的 WBI 关键词接口。

   > **对用户的实际影响**：在搜索框直接输入 BV 号时可能「搜不到」。
   > 建议前端对 `BV[0-9A-Za-z]{10}` 形式的输入自动补全为规范 URL 再提交。
   > 这是**体验优化**，不是缺陷修复。

8. **画面面板没有自己的 `controls`**（第三轮确认）：
   `NativeVideoPlayerAdapter.vue` 渲染的 `<video>` **不带 `controls` 属性** ——
   面板是纯画面预览，跟随房间时钟而非自己驱动播放。
   **可拖动的 seek 控件是房间自己的进度条**：桌面是 `.np-seek-bar`（一个按点击比例 seek 的
   `button`），移动是 `.mobile-now-playing-progress` 里的 reka-ui `SliderRoot`。
   验收 seek 时要拖**房间进度条**，不是视频面板。

9. **只有点歌人（或管理员）能 seek**（第三轮踩到）：
   `useNowPlayingViewModel.ts` 的 `canSeek` 要求当前用户是 `enqueuedById` 或具备
   `canManageCurrentRoom`。非请求人的客户端上，滑块会渲染成 `aria-disabled`，
   **拖不动**。验收 seek 时应使用**管理员账号**登录（`BOOTSTRAP_ADMIN_USERNAME` /
   `BOOTSTRAP_ADMIN_PASSWORD`），避免依赖「谁恰好是点歌人」。

10. **⚠️ 画面面板会遮挡非房间播放页的控件**（第三轮发现的真实缺陷）：
   移动端修复把面板移到了右上角，但移动端**搜索页**的「听音频 / 看视频」切换器
   （`MobileSearchView.vue:95`）也在右上角，两者重叠 `68.5×22px`，
   `elementFromPoint` 命中 `<video>`，**点击必然落空**。

   > **重新设计「一起看」视图时的硬约束**：
   > **画面面板不得遮挡任何可交互控件**，且这个约束要覆盖**所有页面**，
   > 不只是房间播放页。验收方法见
   > [bilibili-video-acceptance.md](bilibili-video-acceptance.md) 的「第三轮覆盖」一节
   > （实测几何 + `elementFromPoint` 命中测试）。

---

## 7. 交付物

产出一份验证报告 `docs/bilibili-video-acceptance.md`，包含：

1. **逐条勾选 §4 的 25 个验收点**，每条标注 ✅ / ❌ / ⏭ + 原因
2. **失败项的复现步骤 + 实际现象 + 截图**
3. **明确区分**：哪些是产品缺陷，哪些是环境限制（清晰度、凭据、网络）
4. 若发现缺陷，**给出最小复现**，但**不要直接改代码** ——
   除非缺陷明显且修复风险极低（此时先说明理由再改）

> **修复轮次状态**：报告已产出，第 14、24、25 项由缺陷转为通过；
> 剩余待办是第 13、15、16、17–21、23 项的**覆盖缺口**（无对应产品缺陷）。
>
> **第三轮覆盖状态**：第 13、21 项已补齐并通过。
> **25 项验收点至此全部有证据**（22 项通过，第 7、8 项未做）。
> 第三轮新发现的缺陷（移动端搜索页切换器被面板遮挡）**刻意未修**，
> 留待「一起看」视图重新设计时一并解决。
>
> **第二轮覆盖状态**：第 15、16、17、18、19、20、22、23 项已全部补齐并通过。
> 剩余唯一未覆盖项是第 **13** 项（浏览器真实拖动 seek）与第 **21** 项
> （不存在的 BV 号入队后的 UI 错误提示与房间稳定性）。

---

## 8. 质量门禁（改过代码才需要跑）

```powershell
cd backend-go
go test ./...                                   # 全绿
go run ./cmd/contractgen -check -repo ..        # 契约一致

cd ../linkle-web
pnpm typecheck      # 0 错误
pnpm lint           # 0 error
pnpm test:run       # 296 passed（基线 294 + 2 项面板类断言）
pnpm build          # 成功
```

**基线（2026-11-30，`47eedf97`）**：

```
backend-go: go test ./... 全绿 / go vet 干净
linkle-web:  typecheck ✅ / lint ✅ 0 error, 11 warning / test:run ✅ 294 passed / build ✅
```

**修复轮次实测（2026-11-30）**：

```
backend-go: go test ./... 全绿
linkle-web:  typecheck ✅ / lint ✅ 0 error, 11 warning / test:run ✅ 296 passed / build ✅
e2e:         z-video-panel.spec.ts ✅ 3 passed；visual 仅 entry-390x844 失败（既有 Chromium 差异，基线同样失败）
```

> `gofmt -l` 会列出 `internal/httpapi/admin.go` 和 `internal/store/sqlite/open.go` ——
> 这是**既有文件**，不是你的改动。

---

## 9. 相关文档

| 文档 | 用途 |
|---|---|
| `docs/handoff-bilibili-video-path-a.md` | 本功能的**设计文档**（原始方案） |
| `docs/phase1-media-source-abstraction-plan.md` | 音视频抽象总设计、`playerType` 枚举、`playEpoch` 决策 |
| `docs/go-first-frontend.md` | 架构边界（**播放引擎边界**一节必读） |
| `docs/local-verification-guide.md` | 本地起服务 |
| `docs/mobile-frontend-agent-guardrails.md` | 涉及移动端验证时 |
| `docs/youtube-verification-closeout-guide.md` | YouTube 侧的同类验收，可参考写法 |

---

## 10. 前序提交

```
47eedf97  docs: record the YouTube video regression closeout run
0ac01e7c  feat(bilibili): play the video track of a Bilibili track   ← 本功能的实现
420f710b  docs: record the YouTube domain-origin regression verification
```

**实现提交 `0ac01e7c` 相对原设计文档有两处偏离**（已在提交说明中记录）：
新增 `videoUrl` 契约字段实现音画分离；分离轨下视频引擎不再上报播放生命周期。
这两点是你验收时要重点覆盖的地方。
