# Handoff · YouTube「看视频」功能回归验证

**交接日期**：2026-11-30
**范围**：**只做验证，不改产品代码**
**基准提交**：`ed59ec1b`（分支 `NRT-Base`）
**性质**：验证任务。本轮**不修改任何产品代码**，只产出结论与缺陷报告。

---

## 0. 给接手 agent 的一句话

YouTube「听音频 / 看视频」功能的**代码链路已完整落地**（后端意图 → 契约 → 前端引擎 → UI 切换），
但**从未做过端到端实机验证**。你的任务是：起服务、走完整流程、确认它真的能用，
并把发现的缺陷记录下来。

**最重要的预期**：你**很可能无法在本地 IP 访问下验证视频画面** —— YouTube 会拒绝来自 IP
地址的嵌入播放。这是环境限制，不是产品缺陷。详见 §4。

---

## 1. 功能链路现状（已核实，勿重复排查）

| 层 | 落地位置 | 状态 |
|---|---|---|
| 用户偏好存储 | `linkle-web/src/domains/playback/streamPreference.ts` | ✅ localStorage 键 `mp_preferred_stream` |
| 平台白名单 | 同上 `VIDEO_CAPABLE_PLATFORMS = new Set(['youtube'])` | ✅ 仅 YouTube |
| UI 切换器 | `linkle-web/src/components/ui/StreamModeToggle.vue` | ✅ 桌面 + 移动双端 |
| 切换器挂载点 | `SearchModal.vue:73`、`mobile/MobileSearchView.vue:95` | ✅ 均由 `platformSupportsVideo(platform)` 控制显隐 |
| 意图随入队上行 | `domains/realtime/roomCommandStore.ts` → `enqueue` / `enqueue.album` / `enqueue.playlist` | ✅ |
| 服务端意图校验 | `backend-go/internal/httpapi/queue_payload.go:79-89` | ✅ 只接受 `audio` / `video` |
| 服务端引擎分派 | `backend-go/internal/realtime/runtime.go:1384-1389` | ✅ `PreferredStream==video` → `playerType="video-embed"` |
| 前端引擎分派 | `linkle-web/src/utils/audioEngine.ts` → `resolvePlaybackEngine()` | ✅ |
| 可见视频面板 | `linkle-web/src/components/VideoEmbedPlayerAdapter.vue` | ✅ 320×180 iframe，固定右下角 |
| IFrame 引擎 | `linkle-web/src/composables/useYouTubeIframeEngine.ts` | ✅ 与隐藏音频通道共用同一实现 |
| 未知类型降级 | `resolvePlaybackEngine` 末尾 → `native-audio` | ✅ 新引擎不会让房间静音 |

**契约已就绪**（`backend-go/internal/contractspec/frontend.go`）：
```
{"enqueue", fields("platform", "string", "musicId", "string", "mutationId", "string", "preferredStream", "string?")}
```

---

## 2. 前置条件

```powershell
# 1. Go 依赖
go version          # 需要 Go 1.26+（仓库当前用 1.26.5）

# 2. 凭据（视频功能需要 YouTube 可用）
#    .env.local 里需要 NETEASE_COOKIE / BILIBILI_SESSDATA 等
#    YouTube 搜索不需要凭据，但需要能连外网

# 3. 确认 Playwright 浏览器已装
cd linkle-web; pnpm exec playwright install chromium
```

**启动开发栈**：

```powershell
.\scripts\fresh-start.ps1 -StartNeteaseApi
# 或
./start-dev.sh --start-netease-api
```

默认端口：后端 `127.0.0.1:18081`，前端 `127.0.0.1:5173`。

---

## 3. 验证清单

### 3.1 主流程（桌面端）

| # | 步骤 | 预期 | 观察点 |
|---|---|---|---|
| 1 | 打开 `http://127.0.0.1:5173` | 进入大厅 | — |
| 2 | 以管理员或访客身份进入房间 | 进入房间界面 | — |
| 3 | 打开搜索弹窗，选 YouTube 平台 | 看到「听音频 / 看视频」切换器 | 切换器**应该可见** |
| 4 | 搜索一个**可嵌入**的 YouTube 视频 | 出结果列表 | 见 §4 选片要求 |
| 5 | 切到「看视频」 | 切换器高亮 | 检查 localStorage `mp_preferred_stream` 是否为 `video` |
| 6 | 点「加入队列」 | 曲目进入队列 | — |
| 7 | 等待该曲开始播放 | 右下角出现 320×180 视频面板 | **这是核心验证点** |
| 8 | 观察面板 | 画面在动 | 面板内无原生控件（`controls: 0`，有意设计） |
| 9 | 点房间播放器的暂停 | 视频暂停 | 画面冻结 |
| 10 | 拖动进度条 | 视频跳转到对应位置 | iframe 需 `seekTo` 生效 |
| 11 | 用第二个浏览器窗口进同一房间 | 双方看到同一画面位置 | 多客户端同步 |
| 12 | 在第二个窗口暂停 | 第一个窗口也暂停 | 房间时钟权威 |

### 3.2 音频路径回归

| # | 步骤 | 预期 |
|---|---|---|
| 13 | 切回「听音频」，加入同一个 YouTube 视频 | 走 `youtube-embed`（1×1 隐藏音频），**不出现**视频面板 |
| 14 | 确认音频正常播放 | 有声音，进度正常推进 |

### 3.3 移动端

| # | 步骤 | 预期 |
|---|---|---|
| 15 | 移动端视口（390×844）打开搜索 | 切换器可见、布局不溢出 |
| 16 | 移动端走「看视频」 | 视频面板可见，且**播放控件仍在视口内** |

> ⚠️ 移动端有专门的约束文档，**动移动端 UI 前必读** `docs/mobile-frontend-agent-guardrails.md`。
> 特别关注：`MobileNowPlaying` 的播放控件不能被视频面板挤出视口。

### 3.4 错误路径

| # | 场景 | 预期 |
|---|---|---|
| 17 | 选一个**禁止嵌入**的 YouTube 视频 | 弹出错误提示（错误码 101/150），房间不崩 |
| 18 | IP 地址访问时看视频 | 提示「YouTube 拒绝嵌入播放，请改用域名打开」 |
| 19 | 断网后视频面板 | 报 `playback.error` / `stream-unavailable` |

---

## 4. ⚠️ 选片要求（最容易踩的坑）

YouTube 嵌入播放对**视频本身**有限制。以下情况会失败，且**与我们的代码无关**：

- 视频所有者关闭了嵌入 → 错误码 **101 / 150**
- 视频是私享 / 需要登录 → 错误码 **100**
- 地区限制 → 错误码 153

**建议选片**：公开、允许嵌入、时长 2–5 分钟的视频（例如官方音乐 MV 或
`dQw4w9WgXcQ` 这类经典公开视频）。

### ⚠️ IP 访问是最大的验证障碍

代码里已明确处理这种情况：

```162:167:linkle-web/src/composables/useYouTubeIframeEngine.ts
  const hostname = window.location.hostname
  const ipOrigin = /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.startsWith('[')
  const embedMessage = ipOrigin
    ? (zh ? 'YouTube 拒绝嵌入播放，当前通过 IP 地址访问，请改用域名打开页面。' : 'YouTube refused embedded playback from this IP address. Open this page using a domain name.')
```

**如果你的验证环境只能通过 `127.0.0.1` 访问**，YouTube iframe 会拒绝播放，
你会看到「点击启用声音」按钮点不动、或面板空白。

**这不是产品缺陷**，但它会阻塞你验证画面。有三条出路：

1. **用域名访问**：给本机配一个 hosts 映射（如 `linkle.local` → `127.0.0.1`），
   然后用 `http://linkle.local:5173` 打开。这是最接近真实用户的路径。
2. **只验证到「引擎被正确选中」为止**：检查 DOM 里有 `.video-embed-player-host`
   且 iframe 的 `src` 指向 `youtube.com/embed/...`，证明分派正确，画面则记为环境受限。
3. **用非 YouTube 的 iframe 源做管道验证**：确认 iframe 生命周期、seek 同步、
   错误上报都正常。

**请在报告里明确写出你用了哪条路径**，否则下一轮无法判断结论是否可信。

---

## 5. 已知的设计约束（不是 bug，别当缺陷报）

这些是**有意设计**，文档里有记录：

1. **不 bump `playEpoch`**：引擎只在曲目开始时选一次，播放中途不切换。
   见 `docs/phase1-media-source-abstraction-plan.md` §「Phase 1-D 的设计决策」决策 1。
   若将来要做「播到一半切成看视频」，**必须** bump `playEpoch`。

2. **iframe 原生控件关闭**（`controls: 0`）：房间时钟对暂停/跳转权威，
   本地 YouTube 控件会与共享状态打架。见同文档决策 3。

3. **`video-embed` 不预热后端音频缓存**：iframe 播放不需要音频流缓存。
   见同文档决策 5。

4. **视频面板固定 320×180**：响应式尺寸是**已知遗留**，
   `docs/phase1d-completion-and-next-steps.md` 明确列为待办。

5. **没有播放中途切换 UI**：`StreamModeToggle` 只影响**后续入队**的曲目，
   不影响正在播放的曲目。

---

## 6. 交付物

产出一份验证报告，包含：

1. **逐条勾选 §3 的 22 个验证点**，每条标注 ✅ 通过 / ❌ 失败 / ⏭ 因环境限制跳过
2. **失败项的复现步骤 + 实际现象 + 截图**
3. **明确说明**：哪些失败是产品缺陷，哪些是环境限制（IP 访问 / 选片不当 / 网络）
4. 若发现缺陷，**给出最小复现**，但**不要直接改代码** —— 除非缺陷明显且修复风险极低

---

## 7. 验收命令

```powershell
cd linkle-web
pnpm typecheck      # 必须 0 错误
pnpm lint           # 必须 0 error
pnpm test:run       # 测试数只增不减
pnpm build          # 必须成功
```

**基线（2026-11-30，`ed59ec1b`）**：

```
typecheck  ✅ (app + node + vitest 三个 tsconfig)
lint       ✅ 0 error, 11 warning（既有，都在未改动文件里）
test:run   ✅ 285 passed / 56 files
build      ✅
```

---

## 8. ⚠️ Playwright 套件的已知既有失败（不要误判为回归）

默认 Playwright 套件在**基线上就有 2 个失败**，与本任务无关：

| 失败项 | 根因 |
|---|---|
| `visual.spec.ts` → `entry remains visually stable` | 快照基线是 2026-11-15 的，当前 Chromium 151 渲染已漂移 → **环境问题**。基线与当前工作树的 diff 图**逐字节相同**（SHA256 `27A6279F...`） |
| `z-local-queue.spec.ts` → `local standby survives queue consumption` | 音频预加载超时。基线 **3/3 稳定失败**，当前 **3/3 稳定失败** → **既有问题** |

另有 1 个**假失败**要注意：`z-realtime-chat.spec.ts` 会因后端限流而失败：

```
POST /api/account/guest → 429
```

后端限流配置：`AUTH_MAX_ATTEMPTS=5` / `AUTH_WINDOW_SECONDS=60`。
**连续跑多轮 e2e 必然触发**。排查时先看后端日志有没有 429，别当成前端 bug。

需要更宽松的限流时，起后端时加：

```powershell
$env:AUTH_MAX_ATTEMPTS = "500"
```

---

## 9. 相关文档

| 文档 | 用途 |
|---|---|
| `docs/phase1-media-source-abstraction-plan.md` | 音视频抽象总设计、P1-D 设计决策、风险表 |
| `docs/phase1d-completion-and-next-steps.md` | P1-D 交付物清单、已知遗留 |
| `docs/go-first-frontend.md` | 架构边界基准（播放引擎边界一节必读） |
| `docs/mobile-frontend-agent-guardrails.md` | 移动端 UI 约束（做移动端验证时必读） |
| `docs/local-verification-guide.md` | 本地起服务与跑 e2e 的正确姿势 |

## 10. 前序提交

```
ed59ec1b  refactor(frontend): migrate the layout, search and i18n islands to TypeScript
fc1fe514  refactor(frontend): migrate the remaining P0 modules to TypeScript
1f07e193  fix(frontend): extend the import-cycle guard to cover TypeScript and @/ imports
3db8c77e  docs: add a JS-to-TypeScript migration handoff for the remaining frontend JS inventory
8a2d3c94  refactor(frontend): migrate the ui store to TypeScript and type-check the tests
4b0190b1  refactor(frontend): migrate the native audio engine to TypeScript
```
