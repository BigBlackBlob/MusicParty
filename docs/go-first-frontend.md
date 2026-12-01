# Go-first 前端开发说明

前端只支持 Go 后端。不要新增 Java HTTP、STOMP/SockJS、浏览器可读会话 token 或旧 payload 的兼容代码。

## 数据边界

- `src/contracts/generated/`：唯一的 HTTP 与 WebSocket 类型来源；禁止手改。
- `src/transport/httpClient.ts`：Cookie session、CSRF、超时、取消和 `APIError`。
- `src/transport/realtimeClient.ts`：唯一的 WebSocket 连接与发送入口。
- TanStack Vue Query：HTTP 服务端资源，例如房间、平台、搜索、歌单、成员、邀请码和管理资源。
- Pinia：会话、当前房间上下文、实时房间快照、命令、音频和本地偏好；不得复制 Vue Query 的服务端缓存。跨通道协调例外见下文。

实时播放相关职责保持分离：

- `roomRuntimeStore` 保存服务端权威播放状态和版本。
- `roomCommandStore` 管理 mutation ID、ack/nack、超时、回滚和 resync。
- `audioPlaybackStore` 保存浏览器本地音频状态。
- `roomRealtimeCoordinator` 管理房间连接、心跳、重连、可见性恢复和房间切换。

## 跨通道协调边界

有些操作**同时**写两个服务端资源，且服务端在**同一个事务**里提交。前端因此必须跨两个通道
协调状态，这是「Pinia 不复制 Vue Query 缓存」这条规则的唯一例外。

当前唯一的跨通道操作是**点赞**：

- 房间通道：`control.like` / `control.unlike`（WebSocket）写房间播放标记。
- 个人通道：`PUT/DELETE /api/me/liked-songs/{platform}/{musicId}`（HTTP）写个人点赞歌单。

后端 `CommitRoomLike` 在一个 SQLite 事务里同时提交房间标记和个人歌单，因此：

1. **房间点赞不得再发 HTTP 点赞请求。** 那会造成第二次写入，与房间通道的事务重复。
   `roomCommandStore.toggleLike` 只发 WebSocket；测试
   `roomCommandStore.test.ts` 断言 `personalPlaylistsApi.likeSong` 不被调用。
2. **个人歌单是服务端资源，归 Vue Query。** 列表缓存在
   `queryKeys.playlists.likedSongs(publicId)`，由 `likedSongsService` 读写。
3. **Pinia 只保留在途的乐观状态**（`useLikedSongsStore` 的 `pending` map）。这层状态
   必须同时被命令 store 和点赞列表读到，因为服务端确认前客户端无法知道写入是否落地。
   乐观层**不写入 Vue Query 缓存**：缓存始终是服务端的镜像，失败的写入靠丢弃乐观层条目
   回滚，而不是靠把缓存改回去。

判定新功能是否属于例外，看三个问题：

1. 它是否同时写两个服务端资源？
2. 服务端是否在**同一事务**里提交它们？
3. 客户端是否必须在服务端确认前就展示出结果？

三个都成立，才允许在 Pinia 里保留一层跨通道乐观状态。否则一律走 Vue Query。

## 播放引擎边界

房间播放有多个引擎实现（原生 `<audio>`、原生 `<video>`、YouTube IFrame、SoundCloud Widget）。
它们必须共享同一套类型契约，否则播放语义会在各引擎之间悄悄漂移。

- `src/domains/playback/playbackEngine.ts`：**唯一的**引擎↔房间契约来源。
  `PlaybackEngineHost` 描述引擎能读到和写回的权威状态，`PlaybackEventType` /
  `PlaybackErrorCode` 描述引擎能上报的事件词汇表。
- `src/composables/useAudioPlayerAdapter.ts`：把契约具体接到领域 store 上的**唯一**实现。
  引擎不得直接触碰 `roomRuntimeStore` / `audioPlaybackStore` / `roomCommandStore`。
- `src/composables/useAudioEngine.ts`：原生音频引擎。实现三级卡顿看门狗
  （L1 软等待 → L2 软重试 → L3 硬重载）、淡入淡出、Media Session 与错误上报。
- `src/composables/useYouTubeIframeEngine.ts`：YouTube IFrame 引擎。
  隐藏音频通道与可见视频面板共用这一个实现。

两条契约不要混淆：

- `src/utils/audioEngine.ts` 的 `PlaybackEngine` 回答**「用哪个引擎渲染这首曲子」**
  （服务端 `playerType` → 组件分派）。
- `domains/playback/playbackEngine.ts` 的 `PlaybackEngineHost` 回答**「引擎怎么和房间对话」**。

新增引擎时，先实现 `PlaybackEngineHost` 的用法，再谈 UI；不要绕过适配器直接读 store。

## 曲目附属数据边界

某些数据既是服务端资源，又不适合直接进 Vue Query 的通用查询缓存：

- **歌词详情**（`domains/playback/lyrics.ts`）：按 `platform:id` 键缓存，最多 10 条 LRU。
  它不放进 Vue Query，因为读取时机由播放进度驱动——播放器切歌时立刻要歌词，
  用 `useQuery` 的 `enabled` 语义表达会变成"是否在播放"的耦合；而且同一首歌词
  在一次播放会话里会反复读取，用查询缓存的失效策略反而更啰嗦。
- **点赞歌单**：见「跨通道协调边界」一节。

判定新数据是否属于这一类：它是否是服务端资源，但**读取时机由播放事件驱动**而非由
用户操作触发？成立才保留独立缓存，且缓存必须自带容量上限。

## 会话和权限

认证仅使用后端设置的 HttpOnly Cookie。前端通过 `/api/account/me` 恢复会话，按 capability 而不是显示名、错误文本或旧角色别名决定界面可用性。私有房间访问同样只依赖 HttpOnly room-access Cookie。

## 生成契约

从仓库根目录执行：

```powershell
cd backend-go
go run ./cmd/contractgen -repo ..
go run ./cmd/contractgen -check -repo ..
```

第一条更新 `contracts/go/` 和 `linkle-web/src/contracts/generated/`；第二条用于 CI 或本地检查生成文件是否漂移。任何协议变更都应先扩展 Go contract generator，再修改前端消费方。

生成路径不写死在 Go 源码里，而是读 `contracts/paths.json`。改名顶层目录时改这个文件即可，
不用动 `backend-go/internal/contractspec`。文件缺失时回退到历史默认值；文件损坏时直接报错，
因为把契约生成到错误的目录比停下来更糟。

## 本地质量门禁

```powershell
cd linkle-web
pnpm typecheck
pnpm lint
pnpm test:run
pnpm build
pnpm test:e2e
pnpm audit --audit-level=moderate --registry=https://registry.npmjs.org

cd ../backend-go
go test ./...
go run golang.org/x/vuln/cmd/govulncheck@v1.6.0 ./...
```

`test:e2e` 使用 Go 测试后端，并包含入口、房间访问、会话迁移、移动端和视觉回归。更新截图基线只能在人工审查可见变化后执行：

```powershell
pnpm exec playwright test e2e/visual.spec.ts --update-snapshots --workers=1
```

### 类型检查覆盖范围

`pnpm typecheck` 跑三个项目，缺一不可：

| 项目 | 覆盖 |
|---|---|
| `tsconfig.app.json` | 应用源码（**排除** `src/**/*.test.*`） |
| `tsconfig.node.json` | 构建配置（vite / vitest / playwright） |
| `tsconfig.vitest.json` | **测试文件 + 它们导入的源码** |

前两个项目历史上把测试排除在外，导致测试夹具可以与契约悄悄漂移而不被发现：
夹具少写 `Music.duration`、`NowPlaying.queueId`，或者用 `queue: undefined`
冒充「服务端省略该字段」，都能通过检查。

`tsconfig.vitest.json` 补上了这一层。它用 `allowJs: true` + `checkJs: false`
与应用项目保持一致，所以还没迁移的 JS 文件不会因为这一步而报错。
新增测试夹具必须满足生成契约；用 `as never` 或 `as any` 绕过检查等于把
漂移藏起来。

### JS → TS 迁移基线（2026-11-30）

`src/` 剩余 21 个 `.js` 文件中，20 个是测试，业务代码仅有 `utils/parser.js`。
它的三个消费方仍为 JS 歌词组件，暂时保持为自洽孤岛。核心 TS 导入边界的 11 个模块已迁移，导出 `any` 探针由 11 个降至 0。

`importCycles.test.js` 覆盖 `.js`、`.ts`、`.vue` 与 `@/` 导入。当前 135 个源文件形成 408 条静态边，无法解析路径与循环均为 0。新增迁移按文件验收类型，不全局启用 `checkJs`，因为现存 JS Vue 组件会产生大量历史错误。

## 视觉约束

Go-first 重构可以调整入口、房间流程和设置的信息架构，但不得借此改变主要视觉语言、自由布局、移动端和 Lite Mode 的既有使用方式。视觉变更应由 Playwright 基线和人工截图审查共同确认。
