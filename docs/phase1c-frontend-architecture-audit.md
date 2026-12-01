# Phase 1-C 前端架构边界审计

**审计日期**：2026-11-29
**审计范围**：`linkle-web/`（Vue 3 前端）
**基准文档**：`docs/go-first-frontend.md`
**性质**：只读审计。本轮**未修改任何产品代码**，未创建 PR。

---

## 0. 执行摘要

### 0.1 核心结论：P1-C 的任务名与仓库实际状态不符

`phase1-media-source-abstraction-plan.md` 把 P1-C 写作「前端：Vue 重写」。但本仓库的
`linkle-web/` **早已是 Vue 3 应用**（Vue 3 + Vite + Pinia + TanStack Vue Query），
不存在 React → Vue 的迁移余量。

审计复核了 `temp-html/phase1-c-preparation.html`（2026-11-25 的前期审计）的结论，
**该结论仍然成立**：

> 不能按「从 React 新建或迁移到 Vue」直接开工。先把 P1-C 的名称与完成标准对齐到现有代码，
> 避免重复重写。

### 0.2 本轮做了什么

按「架构收尾」范围执行**只读审计**，逐条核对 `go-first-frontend.md` 的七条边界，
产出带代码证据的符合性判定与缺口清单。**未改动任何产品代码。**

### 0.3 审计结论速览

| 边界 | 判定 | 说明 |
|---|---|---|
| HTTP 单一入口 | ✅ 符合 | 仅 `transport/httpClient.ts` 使用 axios |
| WebSocket 单一入口 | ✅ 符合 | 仅 `transport/realtimeClient.ts` 构造 socket |
| 生成契约唯一来源 | ✅ 符合 | `contractgen -check` 14 files verified，36 处消费方全部从 `contracts/generated` 导入 |
| 会话与权限 | ✅ 符合 | 仅 HttpOnly Cookie，无 token 兼容代码 |
| Vue Query / Pinia 分工 | ✅ **已符合** | 缺口 1（`useLikedSongsStore`）已于 2026-11-29 整改，见 §1.5 |
| 实时播放职责分离 | ✅ 符合 | runtime / command / audio / coordinator 四者边界清晰 |
| 视觉语言约束 | ✅ 未越界 | 本轮无 UI 改动 |

---

## 1. 逐条边界核对

### 1.1 HTTP 边界 ✅

`go-first-frontend.md`：「`src/transport/httpClient.ts`：Cookie session、CSRF、超时、取消和 `APIError`。」

| 检查 | 结果 |
|---|---|
| `axios` 的引用点 | 仅 `src/transport/httpClient.ts`（`axios.create` + CSRF 拦截器 + `APIError` 归一） |
| 裸 `fetch(` | 仅 1 处：`composables/useAudioEngine.ts:501` |
| 其他 HTTP 客户端 | 无 |

**关于唯一的裸 `fetch`**：它探测媒体流的 HTTP 状态码以区分 `stream-trial-only` /
`stream-unavailable`。代码注释已说明动机：

```js
// Media elements do not expose an HTTP status/body. Probe only after a
// real media error, cancel the body, and ignore results for old epochs.
```

这不是 HTTP 资源访问，而是媒体元素的错误诊断，且刻意绕开 API 错误信封（媒体流返回的是
字节流而非 JSON 信封）。**判定为合理例外，不需整改。**

### 1.2 WebSocket 边界 ✅

`go-first-frontend.md`：「`src/transport/realtimeClient.ts`：唯一的 WebSocket 连接与发送入口。」

| 检查 | 结果 |
|---|---|
| `new WebSocket(` | 仅 `src/transport/realtimeClient.ts:90` |
| `realtimeClient.send` 的调用方 | `domains/realtime/*`、`services/socketHandler.ts`、`stores/chat.ts`、`stores/room.ts`、`composables/useAudioPlayerAdapter.ts` —— 全部经由导出的单例 |

无旁路发送实现。

### 1.3 生成契约边界 ✅

| 检查 | 命令/位置 | 结果 |
|---|---|---|
| 契约漂移 | `go run ./cmd/contractgen -check -repo ..` | ✅ `contract assets verified: 14 files` |
| 前端类型来源 | `src/contracts/generated/{models,websocket}.ts` | 36 处消费方全部从此导入 |
| 逆向推导 | 在 `src/` 下搜索 `contracts/generated` | 无手写副本 |

### 1.4 会话与权限边界 ✅

| 要求 | 实际 |
|---|---|
| 仅 HttpOnly Cookie | `httpClient` 使用 `withCredentials: true`；`src/transport/` 下无 token 读写 |
| 无旧 payload 兼容代码 | `src/preferences/legacyStorage.ts` 只做**删除**过时 key（9 个），不读旧结构 |
| 按 capability 决定 UI | `stores/user.ts` 的 `capabilities` / `capabilitiesForRoom()`；`App.vue` 用 `canManageRoom(room)` |

`legacyStorage.ts` 的存在恰好是「不写兼容代码」的正面证据：过时键被清理而非解析。

### 1.5 Vue Query / Pinia 分工 ⚠️ 1 处缺口

`go-first-frontend.md`：
> Pinia：会话、当前房间上下文、实时房间快照、命令、音频和本地偏好；**不得复制 Vue Query 的服务端缓存**。

逐个 store 核对结果：

| Store | 服务端资源持有方式 | 判定 |
|---|---|---|
| `stores/room.ts` | `useQuery` + `queryClient.setQueryData` | ✅ 符合 |
| `stores/roomPlaylists.ts` | `useQuery`（`listQuery.data.value`） | ✅ 符合 |
| `stores/userPlaylists.ts` | `useQuery`（`listQuery.data.value`） | ✅ 符合 |
| `stores/chat.ts` | WebSocket 推送的实时消息 | ✅ 符合（非 HTTP 资源） |
| `stores/user.ts` | WebSocket `user.me` 推送的会话 | ✅ 符合（会话，非 HTTP 资源） |
| `domains/playback/lyrics.ts` | HTTP 资源，但有独立的 10 条 LRU 缓存 | ⚠️ 边界模糊，见 §2.1 |
| **`domains/playback/likedSongs.ts`** | **HTTP 资源直接存进 Pinia `tracks` ref** | ❌ **违规** |

#### ❌ 缺口 1：`useLikedSongsStore` 复制了服务端资源

`personalPlaylistsApi.likedSongs()` 是一个 HTTP 服务端资源（个人点赞歌单），
但 `domains/playback/likedSongs.ts` 把它存进 Pinia：

```ts
export const useLikedSongsStore = defineStore('liked-songs', () => {
  const tracks = ref<LikedSongTrack[]>([])   // ← 服务端资源的 Pinia 副本
  ...
  const loaded = await personalPlaylistsApi.likedSongs()
  if (version === loadVersion) tracks.value = [...loaded].reverse()
```

而 `src/domains/queryKeys.ts` 里**没有任何 liked 相关的 query key**——即该资源完全不在
Vue Query 的管辖范围内。

**性质**：违反「Pinia 不得复制 Vue Query 的服务端缓存」。同时该 store 自行实现了
`pending` 乐观更新 map、`loadVersion` 版本号、`generation` 世代控制——这些机制
Vue Query 的 `queryClient.setQueryData` + `invalidateQueries` 已经提供。

**修复方向（后续项，本轮不做）**：
1. 在 `queryKeys.ts` 增加 `playlists.liked(publicId)`
2. 用 `useQuery` 持有列表数据
3. 乐观更新改用 `queryClient.setQueryData` + `invalidateQueries`
4. 保留 `stageLike` / `toggle` 的**语义**（房间控制与服务端点赞的双通道），
   只替换数据存放方式

#### ✅ 缺口 1 已整改（2026-11-29）

按上表执行完毕，实际落地方式与原设想有一处**刻意不同**：

| 原设想 | 实际落地 | 原因 |
|---|---|---|
| `queryKeys.playlists.liked(publicId)` | `queryKeys.playlists.likedSongs(publicId)` | 与 `playlistService` 的命名对齐 |
| `useQuery` 持有列表 | `useLikedSongsStore` 内 `useQuery` + `likedSongsService` | 服务与 store 分层，store 仍是唯一消费入口 |
| 乐观更新用 `setQueryData` | 乐观状态留在 Pinia 的 `pending` map，**不写入缓存** | 见下 |
| — | 新增 `docs/go-first-frontend.md`「跨通道协调边界」一节 | 把例外写死，防止后来者重新越界 |

**为什么乐观状态不写进 Vue Query 缓存**：房间点赞经由 WebSocket 的 `control.like`，
后端 `CommitRoomLike` 在**同一个 SQLite 事务**里提交房间标记和个人歌单。客户端在收到
ack 之前无法知道写入是否落地，因此需要一层在途状态。这层状态必须同时被
`roomCommandStore` 和点赞列表读到 —— 这正是「Pinia 不复制 Vue Query 缓存」规则的唯一例外。

缓存保持为服务端的镜像：失败回滚靠**丢弃乐观层条目**，而不是把缓存改回去。这样
`queryClient` 的缓存永远不需要理解乐观语义，跨通道的复杂度被限制在一个 store 内。

**跨通道不变式（有测试锁定）**：

- 房间点赞**不得**再发 HTTP 点赞请求 —— 会与房间通道的事务重复写入。
  `roomCommandStore.test.ts` 断言 `personalPlaylistsApi.likeSong` 不被调用；
  `likedSongs.test.ts` 断言 `stageLike` 落定后仍无 HTTP 写入。
- 访客没有个人歌单可写，`toggle` 与 `stageLike` 都拒绝无 `accountId` 的调用。

#### ⚠️ 边界模糊项：歌词缓存

`domains/playback/lyrics.ts` 用一个 `Map` 缓存 10 条歌词详情（服务端资源）。
它没有走 Vue Query。

**判定**：边界模糊，但**不作为违规处理**。理由：歌词是**按曲目即取即用**的流式请求，
缓存目的是避免同一首歌反复请求，而非提供可复用的服务端资源视图；且带独立的
`requestId` 竞态保护。改成 Vue Query 会把「单曲歌词」塞进全局资源缓存，
反而模糊了「服务端资源」与「曲目附属数据」的分界。

**建议**：在 `go-first-frontend.md` 中补一条明确「曲目附属数据（歌词、封面主题色）
不属于 Vue Query 管辖范围」，把这条边界写死，避免后续 agent 反复争论。

### 1.6 实时播放职责分离 ✅

`go-first-frontend.md` 要求四者分离：

| 职责 | 实现 | 判定 |
|---|---|---|
| 服务端权威播放状态与版本 | `domains/realtime/roomRuntimeStore.ts` | ✅ |
| mutation ID、ack/nack、超时、回滚、resync | `domains/realtime/roomCommandStore.ts` | ✅ |
| 浏览器本地音频状态 | `domains/playback/audioPlaybackStore.ts` | ✅ |
| 房间连接、心跳、重连、可见性恢复、房间切换 | `domains/realtime/roomRealtimeCoordinator.ts` | ✅ |

**验证要点**：
- `roomStateSynchronizer.ts` 的 `syncState()` 全部写入 `runtime`，不自行持有播放状态
- `audioPlaybackStore` 只存 `isBuffering` / `bufferedMs` / `isErrorState` / `forceNextSyncSeek` 等本地量
- `roomCommandStore` 持有 mutation 生命周期，且 `resetQueueGeneration()` 与
  `idempotencyScopeId` 绑定

### 1.7 视觉语言约束 ✅

本轮为只读审计，无任何 UI 改动。视觉基线（Playwright）未触碰。

---

## 2. 遗留代码与迁移缺口

### 2.1 死代码（✅ 已于 2026-11-29 删除）

| 文件 | 证据 | 处理 |
|---|---|---|
| `components/HelloWorld.vue` | 全仓仅自引用；无入口引用 | ✅ 已删（Vue 脚手架残留） |
| `pages/DevPreview.vue` | 全仓仅自引用；无路由（应用无 vue-router） | ✅ 已删 |
| `components/SearchRedesign.vue` | 仅被死代码 `DevPreview.vue` 引用；内容是**硬编码假数据**（"Neon Signal" / "Digital Chain"）、无交互 | ✅ 已删 |
| `composables/usePlaylistLogic.js` | 无任何生产代码引用，仅文件自身存在 | ✅ 已删 |
| `logic/AudioVisualizer.js` | 仅 `logic/AudioVisualizer.test.js` 引用，无生产引用 | ✅ 已删（连同其测试） |

> `SearchRedesign.vue` 是一份**静态设计稿**被误留在源码目录里。删除后组件清单不再
> 暗示存在两个搜索实现。

### 2.2 `services/socketHandler.ts` 的宽接口

`services/socketHandler.ts` 通过 `SocketHandlerStores` 接口知道 **5 个 store 的内部方法**
（`player` / `userStore` / `presence` / `chatStore` / `roomStore`），共 20+ 个可选回调。

**判定**：可接受，但偏宽。理由：
- 它的职责是**协议消息 → 领域 store 的路由表**，天然需要知道多个目标
- 回调全是**可选**（`?`），未提供即不触发，不产生强制耦合
- `roomRealtimeCoordinator.ts` 是唯一的组装点，耦合被限制在那一处

**建议**：不作为本轮整改项。若后续要收窄，可把「路由表」改为「显式的 handler 注册表」，
但收益小于改动成本。**记入后续项，不作为缺口。**

### 2.3 JS → TS 迁移缺口

2026-11-30 完成了核心 TS 导入边界与主要布局、搜索、国际化模块的迁移。当前 `linkle-web/src/`
仅剩 21 个 `.js` 文件，其中 20 个是测试，唯一的业务 JS 文件是 `utils/parser.js`。
它的三个消费方仍是 JS 歌词组件，因此类型没有泄漏到 TS 边界，保留为自洽孤岛。

已迁移的范围包括 11 个曾被 TS 消费而导出退化为 `any` 的 P0 模块、布局 store 与 manifest、搜索逻辑、快捷键与队列 composables、i18n、入口文件及相关 Vue 组件脚本。迁移后用 `never[]` 探针复验，11/11 个导出均恢复具体类型。

**后续迁移优先级**：

1. `utils/parser.js` 保持在 JS 孤岛，除非其消费方迁入 TS 或确有类型边界需求。
2. 20 个 JS 测试文件可在各自所属模块后续修改时逐步迁移，不阻塞业务类型安全。
3. 216 个 `checkJs` 残留错误位于未迁移的 JS Vue 组件中。按文件迁移并验收，不要全局开启 `checkJs`，全量会产生 483 个错误。

循环检测护栏现已支持 `.js`、`.ts`、`.vue` 与 `@/` 导入。当前扫描 135 个源文件、408 条静态边，0 个无法解析路径、0 个循环。

> **测试文件此前不在类型检查范围内。** `tsconfig.app.json` 排除了
> `src/**/*.test.*`，所以 29 个 `.ts` 测试文件从未被 `vue-tsc` 检查过。
> 2026-11-29 新增 `tsconfig.vitest.json` 并接入 `pnpm typecheck`，
> 一次性暴露并修复了 47 处测试夹具与契约的漂移（缺失 `Music.duration`、
> `NowPlaying.queueId`、用 `queue: undefined` 冒充「服务端省略字段」等）。

> 注意 `tsconfig.app.json` 设置了 `"allowJs": true, "checkJs": false`，
> 意味着 **JS 文件里的类型错误不会被 `vue-tsc` 发现**。迁移到 TS 是唯一能恢复类型检查的手段。

---

## 3. P1-C 的建议定义

基于本次审计，P1-C 建议**重新定义为**：

> **确认并收尾前端迁移，使现有 Vue 应用满足 Go-first 边界，并为 P1-D 提供稳定接入点。**

在这个定义下，剩余工作按优先级：

| 优先级 | 工作项 | 类型 | 依据 |
|---|---|---|---|
| P0 | ~~`useLikedSongsStore` 迁入 Vue Query~~ | 边界整改 | ✅ 已完成 2026-11-29，见 §1.5 |
| P0 | ~~删除死代码（5 个文件）~~ | 清理 | ✅ 已完成 2026-11-29，见 §2.1 |
| P1 | ~~JS → TS 迁移（P0 边界、布局、搜索与 i18n）~~ | TS 迁移 | ✅ 已完成 2026-11-30，见 §2.3 |
| P2 | ~~`go-first-frontend.md` 补「曲目附属数据」边界~~ | 文档 | ✅ 已完成 2026-11-29 |
| P2 | `searchService` / `playlistService` 的 `fetchQuery` 封装统一 | 结构 | 分散在多个 domain |
| P3 | `socketHandler.ts` 宽接口收窄 | 结构 | §2.2（收益小于成本） |

**不在 P1-C 范围内**（已在 P1-D 完成或另有归属）：

- 媒体播放 UI、视频适配器、音视频切换 → **P1-D 已完成**（见 `phase1d-completion-and-next-steps.md`）
- MKV 播放器移植 → P1-E
- 视觉改版 → 需单独审批，`go-first-frontend.md` 明确禁止借重构改视觉语言
- Go API / WebSocket 契约变更 → 需单独提出

---

## 4. 本轮验证记录

| 检查 | 命令 | 结果 |
|---|---|---|
| 契约漂移 | `go run ./cmd/contractgen -check -repo ..` | ✅ `contract assets verified: 14 files` |
| 前端类型 | `pnpm typecheck` | ✅ 通过 |
| 前端 lint | `pnpm lint` | ✅ 0 errors / 11 warnings（全为既有） |
| 前端单测 | `pnpm test:run` | ✅ 285 passed / 56 files |
| 导入循环护栏 | `pnpm test:run src/importCycles.test.js` | ✅ 135 个源文件、408 条边、0 个无法解析路径、0 个循环 |
| Go 构建与测试 | `go build ./... && go test ./internal/realtime ./internal/httpapi ./internal/contractspec` | ✅ 全绿 |

> 2026-11-30 迁移验收重新运行了 `pnpm typecheck`、`pnpm lint`、`pnpm test:run` 与 `pnpm build`。
> Playwright 两项失败在独立基线 worktree 与当前工作树均复现，视觉 diff 哈希一致，判定为既有环境/基线失败。

---

## 5. 遗留清单（不在本轮，供后续 agent 接手）

| # | 项 | 位置 | 类型 |
|---|---|---|---|
| 1 | ~~`useLikedSongsStore` 绕过 Vue Query~~ | `domains/playback/likedSongs.ts` | ✅ 已完成 2026-11-29 |
| 2 | ~~死代码 5 个文件~~ | 见 §2.1 | ✅ 已删除 2026-11-29 |
| 3 | `utils/parser.js` 是否迁移 | `utils/parser.js` | 低优先级，消费方仍为 JS 歌词组件 |
| 4 | 20 个 JS 测试文件是否迁移 | `src/**/*.test.js` | 可随对应模块修改逐步迁移 |
| 5 | ~~歌词缓存边界未写死~~ | `docs/go-first-frontend.md` | ✅ 已写死 2026-11-29（新增「曲目附属数据边界」一节） |
| 6 | `fetchQuery` 封装分散 | `domains/search`、`domains/playlists` | P2 结构 |
| 7 | `socketHandler` 宽接口 | `services/socketHandler.ts` | P3 结构 |
| 8 | ~~`linkle-web/` 目录是否改名~~ | 仓库根 | ✅ 已改名 2026-11-29（`music-party-web/` → `linkle-web/`） |
| 9 | ~~CI 静态检查钉住的 staticcheck v0.7.0 与 Go 1.27 不兼容~~ | `backend-go/ci/verify.ps1` | ✅ 已升级至 v0.8.2 |

---

*本审计原始架构扫描基于 2026-11-29 `0bb4ce44`（`linkle-web/` 140 个源文件、845 KB）；JS→TS 状态于 2026-11-30 按迁移后工作树复核。*
