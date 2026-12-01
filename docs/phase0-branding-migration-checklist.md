# Phase 0 · Branding 迁移清单（MusicParty → Linkle）

> 生成日期：2026-11-25
> 范围：`D:\NRT-GIT\musicparty\MusicParty`
> 目标：把**用户可见**的品牌标识从 "MusicParty / MUSIC PARTY" 迁移到 "Linkle"
> 前置假设：前端 UI 将以 Vue 全新重写（本文档不涉及 React 迁移）；Go 模块路径与代码标识符**保持不变**

---

## 0. 执行摘要

| 分类 | 命中数 | 是否改动 | 风险 |
|---|---|---|---|
| **A. 用户可见文案**（UI 文字 / 标题 / 装饰字 / E2E 断言） | **13 处 / 10 文件** | ✅ 全部改 | 低 |
| **B. 代码标识符**（包名 / import / 内部常量） | 288 处 / 113 文件 | ❌ 不改 | — |
| **C. 生成产物**（contracts/ 与 generated TS） | 129 处 / 9 文件 | 🔄 改源不手改 | 低（自动重生成） |
| **D. 部署与镜像标识**（容器名 / 镜像路径 / CI / 制品） | ~107 处 | ⚠️ 分批改 | **中高** |
| **E. 文档与徽章** | ~90 处 / 20 文件 | ✅ 改 | 低 |
| **F. 外部协议标识**（User-Agent / Subsonic client / salt） | 6 处 | ⚠️ 保留或谨慎 | **高** |

> **A 类计数口径**：原始 grep 命中 15 处 / 12 文件，其中已剔除：
> - `linkle-web/dist/index.html`（1 处）—— **构建产物**，`.gitignore` 第 11 行已忽略，由 `pnpm build` 重新生成
> - `linkle-web/src/stores/ui.test.js`（1 处）—— **刻意保留**（测试假域名 `covers.musicparty.test`）
>
> **实际待改：13 处 / 10 文件** = i18n 2 + AuthOverlay 4 + MobileNowPlaying 1 + NowPlayingCard 1 + 下载文件名 3 + index.html 1 + e2e 断言 1

**核心结论**：
1. **真正需要手改的只有 A 类 13 处**，其余全部由单一源头（`internal/contractspec` + `internal/config`）派生。
2. `contracts/config/environment.yaml` 的 **118 处命中全部是同一个 `description` 字符串的重复**（源自 `contractspec/generate.go:167`），**不涉及任何环境变量名**——改一处即可全局生效，零部署破坏。
3. **Go 模块路径 `github.com/BigBlackBlob/MusicParty/backend-go` 涉及 288 处 import、113 个文件**，改动会引发全仓 import 重写 + `go.mod` module 变更。**Phase 0 明确不做**，理由见 §4.1。
4. `APP_BACK_WORDS` / `APP_AUTHOR_NAME` 这两个环境变量是**运行时可配的品牌入口**，改默认值即可生效，但 `docker-compose.yml` 里的硬编码覆盖值必须同步改，否则容器里仍然显示旧品牌。
5. **CI workflows 是最大的隐藏面（53 处）**，且第 79 行的路径过滤正则若漏改会导致 CI 静默跳过前端变更——列为 Phase 0 的显式检查项。
6. **E2E 断言 `app-flow.spec.ts:13` 硬编码了 `欢迎来到 MusicParty`**，必须与 `AuthOverlay.vue` 同 commit 改，否则 CI 必挂。

---

## 1. 分类判定标准

判定依据是**「改动后是否会让用户看到旧品牌」**，而非字面 grep 命中。

| 类别 | 定义 | 处理方式 |
|---|---|---|
| **A 用户可见文案** | 出现在浏览器 DOM、页面标题、下载文件名、导出文件名中的字面量 | 直接替换 |
| **B 代码标识符** | Go import 路径、包名、Go 标识符、DB 文件名、临时目录前缀 | **保持不变** |
| **C 生成产物** | `contracts/**`、`linkle-web/src/contracts/generated/**` | 改生成源 + 重跑 `contractgen` |
| **D 部署标识** | Docker 容器名、镜像 tag、GitHub Actions workflow、制品目录 | 分阶段，与发布流程绑定 |
| **E 文档** | README、CLAUDE.md、AGENTS.md 等人类文本 | 直接替换 |
| **F 外部协议标识** | 发给第三方服务器的 UA / client id / 加密 salt | **保留**（改了会断链） |

---

## 2. A 类：用户可见文案（核心改动，13 处 / 10 文件）

### 2.1 `linkle-web/src/i18n/zh.js`

| 行 | 当前 | 改为 | 说明 |
|---|---|---|---|
| 4 | `brand: 'Music Party'` | `brand: 'Linkle'` | 全局品牌占位符 |

> ⚠️ 这是**最高杠杆的一处**。`app.brand` 被 2 个组件消费（见 §2.3、§2.5），`app.lounge` 是另一个键。

### 2.2 `linkle-web/src/i18n/en.js`

| 行 | 当前 | 改为 |
|---|---|---|
| 4 | `brand: 'Music Party'` | `brand: 'Linkle'` |

### 2.3 `linkle-web/src/components/AuthOverlay.vue`

| 行 | 当前 | 改为 | 上下文 |
|---|---|---|---|
| 12 | `>MusicParty</h1>` | `>Linkle</h1>` | 登录卡片标题 |
| 17 | `>欢迎来到 MusicParty</h1>` | `>欢迎来到 Linkle</h1>` | 欢迎标题 |
| 31 | `MusicParty 没有完成会话检查。` | `Linkle 没有完成会话检查。` | 错误提示 |
| 36 | `>欢迎来到 MusicParty</h1>` | `>欢迎来到 Linkle</h1>` | 欢迎标题（重复分支） |

### 2.4 `linkle-web/src/components/mobile/MobileNowPlaying.vue`

| 行 | 当前 | 改为 |
|---|---|---|
| 10 | `\|\| 'Music Party'` | `\|\| 'Linkle'` |

> 建议：此处若 `roomStore.currentRoom?.name` 存在则不显示；回退值应与 i18n `app.brand` 一致，避免硬编码漂移。可考虑改为 `t('app.brand')`。

### 2.5 `linkle-web/src/components/ui/NowPlayingCard.vue`

| 行 | 当前 | 改为 |
|---|---|---|
| 27 | `\|\| 'Music Party'` | `\|\| 'Linkle'` |

> 同上，建议统一走 i18n。

### 2.6 ~~`linkle-web/src/components/NamePromptModal.vue`~~ → **移出 A 类**

初次扫描的 1 处命中经复核为**文件头注释**，非用户可见：

```vue
1: <!-- File: linkle-web/src/components/NamePromptModal.vue -->
```

→ 归入 **B 类（保持不变）**。§2.6 原「1 处」用户可见命中实际为 **0 处**。

---

### 2.7 下载 / 导出文件名（3 处）

| 文件 | 行 | 当前 | 改为 |
|---|---|---|---|
| `src/components/modules/queue-playlists/PlaylistsTabPane.vue` | 1007 | `` `musicparty-${currentScope}-playlist-${id}.${format}` `` | `` `linkle-${currentScope}-playlist-${id}.${format}` `` |
| `src/components/modules/queue-playlists/QueueTabPane.vue` | 256 | `` `musicparty-queue-${new Date().toISOString().slice(0, 10)}.txt` `` | `` `linkle-queue-${...}.txt` `` |
| `src/utils/likedSongs.js` | 36 | `` `musicparty-liked-songs-${date...}.txt` `` | `` `linkle-liked-songs-${...}.txt` `` |

> **兼容性考量**：这些是用户下载到本地的文件名，改名不影响功能，但**已下载的旧文件不会被自动重命名**。若需保留平滑过渡，可加 `linkle-` 前缀而保留原语义，或引入 `BRAND_SLUG` 常量集中管理。

### 2.8 `linkle-web/index.html`

| 行 | 当前 | 改为 |
|---|---|---|
| 11 | `<title>MUSIC PARTY</title>` | `<title>Linkle</title>` |

> 同文件第 8 行 `<link rel="icon" href="/vite.svg" />` 仍是 Vite 默认图标 → 见 §2.9。

### 2.9 新增：`linkle-web/public/` 品牌资源

| 现状 | 动作 |
|---|---|
| `public/vite.svg`（Vite 默认图标） | 替换为 Linkle favicon（建议 `public/linkle.svg` 或 `favicon.svg`），同步改 `index.html` 的 `<link rel="icon">` |
| `index.html` 的 `<title>` | 同步改为 `Linkle` |

> 视觉资产需要设计产出，Phase 0 可先用一个最小 SVG 占位，保证不留 Vite 图标。

### 2.10 `src/stores/ui.test.js` —— ✅ **无需改动**（刻意保留）

| 行 | 当前 | 处理 |
|---|---|---|
| 133 | `'https://covers.musicparty.test/one.png'` | **保持不变** |

> 这是**测试用的假域名**（`.test` 是 RFC 2606 保留 TLD），非用户可见。改动会破坏测试意图，且无任何收益。
> 建议在清单中标注为「刻意保留」，避免后续 grep 复检时误改。

### 2.10b `linkle-web/dist/index.html` —— ✅ **无需改动**（构建产物）

| 行 | 当前 | 处理 |
|---|---|---|
| 11 | `<title>MUSIC PARTY</title>` | **保持不变**，由 `pnpm build` 重新生成 |

> `linkle-web/.gitignore` 第 11 行已忽略 `dist`。**不要手改构建产物**，改源（§2.8）后重新构建即可。

### 2.11 `src/components/modules/queue-playlists/QueueTabPane.vue` / `PlaylistsTabPane.vue`

各命中 1 处 = §2.7 的下载文件名。✅ 已覆盖。

### 2.12 ⚠️ E2E 测试断言（**必须同步改，否则 CI 红**）

| 文件 | 行 | 当前 | 改为 |
|---|---|---|---|
| `linkle-web/e2e/app-flow.spec.ts` | 13 | `getByRole('heading', { name: '欢迎来到 MusicParty' })` | `name: '欢迎来到 Linkle'` |

> 这条断言直接匹配 §2.3 的 `AuthOverlay.vue` 文案。**改了 UI 不改 E2E = CI 必挂**。
> 这是 §2.3 与本条必须放在**同一个 commit** 的原因。

---

## 3. C 类：生成产物（改源 + 重生成，勿手改）

### 3.1 生成源头

所有 `contracts/**` 内容由 `backend-go/internal/contractspec/` 生成。已验证基线无漂移：

```
$ go run ./cmd/contractgen -check -repo ..
contract assets verified: 14 files
```

### 3.2 源头改动清单

| 文件 | 行 | 当前 | 改为 | 影响产物 |
|---|---|---|---|---|
| `internal/contractspec/generate.go` | 124 | `"title": "MusicParty Go HTTP API"` | `"title": "Linkle Go HTTP API"` | `contracts/http/openapi.yaml` |
| `internal/contractspec/generate.go` | 167 | `Description: "MusicParty Go runtime configuration"` | `Description: "Linkle Go runtime configuration"` | `contracts/config/environment.yaml` **（118 处）** |
| `internal/contractspec/generate.go` | 59 | `websocketSchema("MusicParty Go WebSocket client messages", ...)` | `"Linkle Go WebSocket client messages"` | `contracts/ws/client-messages.schema.json` |
| `internal/contractspec/generate.go` | 60 | `websocketSchema("MusicParty Go WebSocket server messages", ...)` | `"Linkle Go WebSocket server messages"` | `contracts/ws/server-messages.schema.json` |
| `internal/contractspec/frontend.go` | 27 | `websocketSchema("MusicParty Go WebSocket client messages", client)` | `"Linkle Go WebSocket client messages"` | `contracts/go/ws-client.schema.json` |
| `internal/contractspec/frontend.go` | 28 | `websocketSchema("MusicParty Go WebSocket server messages", server)` | `"Linkle Go WebSocket server messages"` | `contracts/go/ws-server.schema.json` |
| `cmd/contractgen/main.go` | 14 | `flag.String("repo", "..", "MusicParty repository root")` | `"Linkle repository root"` | 仅 CLI 帮助文本 |

### 3.3 重生成命令

```powershell
cd D:\NRT-GIT\musicparty\MusicParty\backend-go
go run ./cmd/contractgen -repo ..
```

### 3.4 校验

```powershell
go run ./cmd/contractgen -check -repo ..     # 应输出: contract assets verified: 14 files
go test ./internal/contractspec ./integration
```

### 3.5 不在生成源、需手改的 contracts 文件

| 文件 | 行 | 当前 | 改为 | 性质 |
|---|---|---|---|---|
| `contracts/README.md` | 1 | `# MusicParty contracts` | `# Linkle contracts` | 文档 |
| `contracts/README.md` | 3 处 | `MusicParty` | `Linkle` | 文档 |
| `contracts/db/README.md` | 3 | `when Go became MusicParty's sole schema owner` | `Linkle's` | 文档 |
| `contracts/desktop/api.html` | 1 | `<title>MusicParty 阶段 1 服务端契约</title>` | `<title>Linkle 阶段 1 服务端契约</title>` | 契约文档 |
| `contracts/desktop/api.html` | 2 | `阶段 1 · MusicParty 服务端契约` | `阶段 1 · Linkle 服务端契约` | 契约文档 |

> ⚠️ `contracts/desktop/api.html` 里还提到「原生播放、Rust WS 和 TLS 实机联调由 **WatchParty** 负责」——在合并推进后这句话会失效，建议**重写而非替换**。Phase 0 可暂只做品牌词替换。

---

## 4. B 类：代码标识符（**明确不改**）

### 4.1 Go 模块路径 — 288 处 / 113 文件

```
github.com/BigBlackBlob/MusicParty/backend-go/...
```

**Phase 0 不改的理由**：
- Go module path 变更需要 `go.mod` 的 `module` 行 + 全仓 288 处 import 重写 + `go.sum` 校验 + CI 缓存 key 失效。
- import 路径中的 `BigBlackBlob` 是 **GitHub owner**，与产品品牌无关——改产品名不该改 owner 名。
- 收益极低（用户看不到 import 路径），风险与工时高。

**若未来确需改**（建议单独立项，不要混入 Phase 0）：
```
1. go.mod: module github.com/BigBlackBlob/Linkle/backend-go
2. 全仓替换 BigBlackBlob/MusicParty → BigBlackBlob/Linkle
3. go mod tidy && go build ./... && go test ./...
4. 同步 CI workflow 中的 build path
```

### 4.2 其他保持不变的标识符

| 位置 | 标识符 | 原因 |
|---|---|---|
| `internal/config/config.go:321` | `DB_PATH` 默认值 `data/musicparty.db` | 数据库文件名。改名会**丢数据**（旧库找不到）。若必须改，需做迁移或保留旧名兼容读取。 |
| `internal/config/config.go:281` | `NAVIDROME_CLIENT` 默认 `"musicparty"` | 传给 Navidrome 的 client 标识。**改了会失效**（Navidrome 侧按 client 授权），见 §6.2。 |
| `internal/config/config.go:287` | `SQUIDIFY_CLIENT` 默认 `"musicparty"` | 同上，服务于 Squidify 兼容层。 |
| `internal/media/soundcloud.go:37` | `os.MkdirTemp("", "musicparty-sc-")` | 临时目录前缀。改名会导致**进行中的缓存任务失效**（可接受，但无收益）。 |
| `internal/store/sqlite/snapshot.go:39` | `os.MkdirTemp("", "musicparty-snapshot-")` | 同上。 |
| `backend-go/cmd/musicparty/` | 目录名 / 二进制名 | 影响 Docker build target 与 CI。属 §5 部署层。 |
| `backend-go/go.mod` | `module github.com/.../MusicParty/backend-go` | 见 §4.1。 |

### 4.3 `linkle-web/package.json` 的 `"name": "linkle-web"`

- **保持不变**：pnpm workspace / lockfile / CI 路径依赖。
- 但如果新前端项目目录改名（如 `linkle-web`），需同步 `pnpm-workspace.yaml`、CI、`vite.config.ts` 的 alias。**建议在 Vue 重写项目时一并处理**，Phase 0 不动。

---

## 5. D 类：部署与镜像标识（⚠️ 高风险，分批）

### 5.1 Docker Compose

| 文件 | 行 | 当前 | 建议 |
|---|---|---|---|
| `docker-compose.yml` | 4 | `container_name: music-party-netease` | `linkle-netease` |
| `docker-compose.yml` | 9 | `networks: music-net` | `linkle-net`（含 3 处引用） |
| `docker-compose.yml` | 20 | `# 2. MusicParty Go 主应用` | `# 2. Linkle Go 主应用` |
| `docker-compose.yml` | 22 | `container_name: music-party-app` | `linkle-app` |
| `docker-compose.yml` | 28 | `${MUSIC_PARTY_IMAGE:?...}` | `${LINKLE_IMAGE:?...}` ⚠️ **破坏性** |
| `docker-compose.yml` | 31 | `${MUSIC_PARTY_PULL_POLICY:-missing}` | `${LINKLE_PULL_POLICY:-missing}` ⚠️ **破坏性** |
| `docker-compose.yml` | 32 | `${MUSIC_PARTY_RUNTIME_UID:-10001}` | `${LINKLE_RUNTIME_UID:-10001}` ⚠️ **破坏性** |
| `docker-compose.yml` | 33 | `${MUSIC_PARTY_RUNTIME_GID:-10001}` | `${LINKLE_RUNTIME_GID:-10001}` ⚠️ **破坏性** |
| `docker-compose.yml` | 34 | `${MUSIC_PARTY_PORT:-8848}` | `${LINKLE_PORT:-8848}` ⚠️ **破坏性** |
| `docker-compose.yml` | 39 | `DB_PATH=/app/data/musicparty.db` | 保持不变（见 §4.2） |

> ⚠️ **`MUSIC_PARTY_*` 前缀改名会破坏现有部署**：`.env` 文件、CI secret、运维脚本、监控告警规则都引用这些变量名。
> **Phase 0 建议做法**：**保留旧变量名作为兼容别名**，新增 `LINKLE_*` 优先读取：
> ```yaml
> image: ${LINKLE_IMAGE:-${MUSIC_PARTY_IMAGE:?set LINKLE_IMAGE or MUSIC_PARTY_IMAGE}}
> ```
> 等所有部署环境迁移完成（一个发布周期）后再删除旧名。

### 5.2 运行时品牌环境变量（**这个必须改**）

| 文件 | 行 | 变量 | 当前值 | 建议 |
|---|---|---|---|---|
| `docker-compose.yml` | 57 | `APP_AUTHOR_NAME` | `ThorNex` | 保留或按新品牌决定 |
| `docker-compose.yml` | 58 | `APP_BACK_WORDS` | `MUSIC PARTY` | `LINKLE` |
| `internal/config/config.go` | 250 | `APP_BACK_WORDS` 默认值 | `"THORNEX"` | `"LINKLE"` |
| `internal/config/config.go` | 249 | `APP_AUTHOR_NAME` 默认值 | `"ThorNex"` | 保留 |

> ⚠️ **注意**：Go 代码默认值是 `THORNEX`，但 `docker-compose.yml` 覆盖成 `MUSIC PARTY`。**两处不一致**。
> `APP_BACK_WORDS` 是**页面中间背景装饰文字**——这是用户可见的，必须改。
> `APP_AUTHOR_NAME` 是**页面左上角作者名**——是否改取决于品牌定位。

### 5.3 镜像与制品

| 位置 | 当前 | 说明 |
|---|---|---|
| `README.md:60` | `ghcr.io/bigblackblob/musicparty@sha256:...` | GHCR 镜像路径 |
| `README.md:73` | `crpi-.../nrt-base/nrt-music-party@sha256:...` | 阿里云 ACR 镜像路径 |
| `packaging/{2332191,824996b,c86522a,ci-validation}/` | 构建产物目录 | 内含旧品牌字符串，属**构建输出** |
| `packaging/ci-validation/browser-check.ps1` | 3 处 | CI 校验脚本 |

> `packaging/**` 是**构建产物**，不应手改——应改构建源后重新生成。

### 5.4 CI / Workflow（**最大的部署面，共 53 处**）

初扫标记为「未逐一列出」，现已补全：

| 文件 | 命中数 | 性质 | 处理 |
|---|---|---|---|
| `.github/workflows/ci.yml` | 46 | 混合 | 见下方明细 |
| `.github/workflows/scheduled-security.yml` | 4 | 混合 | 见下方明细 |
| `.github/workflows/release.yml` | 3 | 镜像路径 | 见下方明细 |

#### 5.4.1 镜像路径（**会破坏发布流水线**）

| 文件 | 行 | 当前 |
|---|---|---|
| `ci.yml` | 48 | `GHCR_IMAGE: ghcr.io/bigblackblob/musicparty` |
| `ci.yml` | 49 | `LEGACY_GHCR_IMAGE: ghcr.io/bigblackblob/musicparty-go` |
| `ci.yml` | 51 | `ACR_IMAGE: crpi-.../nrt-base/nrt-music-party` |
| `release.yml` | 21 | `GHCR_IMAGE: ghcr.io/bigblackblob/musicparty` |
| `release.yml` | 22 | `LEGACY_GHCR_IMAGE: ghcr.io/bigblackblob/musicparty-go` |
| `release.yml` | 24 | `ACR_IMAGE: crpi-.../nrt-base/nrt-music-party` |
| `scheduled-security.yml` | 46 | `MUSIC_PARTY_IMAGE: ghcr.io/bigblackblob/musicparty@sha256:...` |
| `scheduled-security.yml` | 67 | `image-ref: ghcr.io/bigblackblob/musicparty:nrt-base` |

> ⚠️ **镜像名改动要求 GHCR / ACR 侧同步创建新仓库**，否则 release workflow 直接失败。
> **强烈建议 Phase 0 不改镜像名**——用户看不到，且风险最高。列入 Phase 3+。

#### 5.4.2 CI 内部标识（改与不改都可，**建议保持**）

以下全是 CI 内部临时名，**改不改都不影响用户**，但改了要保证前后一致：

| 类别 | 示例 | 行数 |
|---|---|---|
| 目录路径 | `linkle-web/**`、`working-directory: linkle-web`、`cache-dependency-path: linkle-web/pnpm-lock.yaml` | ~10 |
| 二进制/文件前缀 | `musicparty.exe`、`musicparty-e2e.db`、`musicparty-e2e-local`、`musicparty-e2e.log`、`musicparty-image.tar.gz` | ~9 |
| Docker 资源名 | `musicparty-ci` tag/scope、`musicparty-ci-data`、`musicparty-ci-cache`、`musicparty-ci-smoke` | ~12 |
| 路径过滤正则 | `grep -qE '^(backend-go/\|contracts/\|...\|linkle-web/)'` | 1 |
| 契约漂移检查 | `git diff --exit-code -- contracts linkle-web/src/contracts/generated` | 1 |

> ⚠️ **路径过滤正则（第 79 行）最容易被漏改**：改了目录名但没改这行，**CI 会静默跳过所有前端变更** → PR 不触发测试 → 危险。**若将来改目录名，此行必须同步。**

#### 5.4.3 GitHub Actions 输出变量

| 文件 | 行 | 当前 |
|---|---|---|
| `ci.yml` | 399 | `echo "MUSIC_PARTY_IMAGE=$digest"` |

> 与 §5.1 的 `MUSIC_PARTY_IMAGE` 是**同一个跨文件契约**：CI 产出它 → 下游消费它。改前缀必须 CI + compose + 文档三处同步。

#### 5.4.4 Docker Compose 变量

| 文件 | 行 | 当前 |
|---|---|---|
| `ci.yml` | 339 | `-e DB_PATH=/app/data/musicparty.db` |

> 与 §4.2 一致：**保持不变**。

---

## 6. F 类：外部协议标识（⚠️ 高风险，建议**保留**）

这几处会**发到第三方服务器**，改了会直接断链：

| 位置 | 标识符 | 接收方 | 风险 |
|---|---|---|---|
| `internal/httpapi/cover_color.go:187` | `User-Agent: Mozilla/5.0 (compatible; MusicParty/1.0)` | 封面服务器 | **低**：UA 只是个标识，改成 `Linkle/1.0` 通常无影响。可改。 |
| `internal/platform/client.go:42` | `UserAgent: "MusicParty/Go"` | 各音乐平台 API | **中**：部分平台（尤其 YouTube）对 UA 有格式偏好。**建议改，但改后需回归测试平台可用性**。 |
| `internal/platform/subsonic/subsonic.go:72` | `salt := "musicparty"` | Subsonic/Navidrome 认证 | **🔴 高**：salt 参与 token 计算。改了就**无法认证**。**必须保留**。 |
| `internal/httpapi/admin.go:179` | `SubsonicSource.Client: "musicparty"` | Subsonic 协议 | **🔴 高**：client 标识在 Navidrome 侧可能已授权。**必须保留**（或走管理员界面手动改）。 |
| `internal/httpapi/admin.go:287` | `Search(ctx, "musicparty-connectivity-test", ...)` | 内部 | **低**：仅测试用搜索词。**可改**。 |
| `internal/httpapi/desktop_readiness.go:38` | `desktopReadinessService = "musicparty"` | 内部标识 | **低**：可改，但若桌面客户端有校验需同步。 |

> **建议**：Subsonic 相关的两处（salt、client）**绝对保留**；UA 两处可改，但排在 Phase 0 最后并单独验证。

---

## 7. E 类：文档（~90 处 / 20 文件）

### 7.1 主要文档文件

| 文件 | 命中数 | 说明 |
|---|---|---|
| `README.md` | 13 | 标题 `# MusicParty NRT`（中英各一次）、CI 徽章 URL、clone URL、镜像路径、目录说明 |
| `docs/navidrome-rclone.md` | 12 | Navidrome 运维文档 |
| `DESIGN.md` | 5 | 设计文档 |
| `backend-go/deploy/README.md` | 5 | 部署文档 |
| `backend-go/README.md` | 4 | 后端说明 |
| `docs/release-process.md` | 4 | 发布流程 |
| `docs/architecture.md` / `docs/operations.md` / `docs/repository-history-scrub.md` | 2 each | 运维文档 |
| `CONTRIBUTING.md` | 2 | 贡献指南 |
| `ROADMAP.md` | 2 | 路线图 |
| `linkle-web/README.md` | 2 | 前端说明 |
| `docs/java-retirement.md` / `docs/migration-archive-summary.md` | 1 each | 历史归档文档 |
| `qq-music-sidecar/README.md` | 1 | 工具说明 |
| `.claude/plan.md` | 1 | 内部计划 |
| `.impeccable/critique/2026-11-09T02-39-09Z__linkle-web-src.md` | 1 | 设计评审存档 |
| `.superpowers/sdd/task-{1..8}-brief.md` / `task-6-report.md` | ~39 | **历史任务存档** |

### 7.2 分级处理

| 子集 | 处理 | 理由 |
|---|---|---|
| `README.md` / `DESIGN.md` / `CONTRIBUTING.md` / `ROADMAP.md` / `docs/*` | ✅ 改 | 面向人的活文档 |
| `backend-go/deploy/README.md` / `linkle-web/README.md` | ✅ 改 | 活文档 |
| `.superpowers/sdd/*`（~39 处） | ⚠️ **建议不改** | 历史任务存档，记录当时的上下文，改写会失真 |
| `.claude/plan.md` / `.impeccable/critique/*` | ⚠️ **建议不改** | 历史存档 |
| `docs/java-retirement.md` / `docs/migration-archive-summary.md` | ⚠️ 酌情 | 历史归档，记录迁移过程 |

### 7.3 ⚠️ README 的 GitHub URL 与徽章

`github.com/BigBlackBlob/MusicParty` 是**仓库地址**，改产品名不一定意味着要搬仓库。**若仓库地址不变，README 里的 URL 与徽章保持原样**，只改产品名描述。这与 §4.1 保持一致。

> 徽章链接：
> ```
> [![CI](https://github.com/BigBlackBlob/MusicParty/actions/workflows/ci.yml/badge.svg?branch=NRT-Base)](...)
> ```
> **不要改**，除非真的迁移仓库。

### 7.4 `backend-go/cmd/contractgen/main.go:14`

CLI 帮助文本，见 §3.2。

---

## 8. 执行顺序（建议的 5 个提交）

### 进度总览

| Commit | 内容 | 改动量 | 线上可见 | 状态 |
|---|---|---|---|---|
| **1** | i18n 与 UI 文案 | 15 处 / 12 文件 | ✅ 是 | ✅ **已完成** `cf59d57` |
| **2** | 运行时品牌配置 | **2 行** | ✅ **是（最高优先）** | ⬜ 待做 |
| **3** | 生成产物重生成 | 7 处源头 + 4 手改 | ❌ 否 | ⬜ 待做 |
| **4** | 文档 | ~90 处 / 15 文件 | ❌ 否 | ⬜ 待做 |
| **5** | 部署标识 | ~15 处 | ❌ 否 | ⬜ 待做（需协调） |

> **建议顺序**：2 → 3 → 4 → 5。Commit 2 是剩余改动中唯一影响线上页面的，且只有 2 行；Commit 3 依赖 Commit 2 改了 `APP_BACK_WORDS` 默认值后的契约重生成。

---

### Commit 1 — i18n 与 UI 文案（最安全）
```powershell
# A 类 §2.1 - §2.5, §2.8
# 8 处文案 + index.html title
# ⚠️ 必须同时改 e2e/app-flow.spec.ts:13（§2.12），否则 CI 红
```

**验证**：`pnpm --filter linkle-web typecheck` + `pnpm build` + 手动检查登录页/Now Playing 页 + `pnpm test:e2e`

**✅ 已完成** — commit `cf59d57`

> 实际改动 15 处 / 12 文件（清单初版记为 13 处 / 10 文件，差额来自 §2.12 的 E2E 断言）。
> 另发现并修正一处初扫遗漏：`brand-lockup` 把品牌拆成 `MUSIC` + `PARTY` 两行（跨行导致 `MUSIC PARTY` 模式匹配不到），已改为单词标 `Linkle` 并删除孤立的 `.brand-lockup__overline` 样式。
> 验证：typecheck ✅ / build ✅ / 270/270 单测 ✅ / 构建产物 `<title>Linkle</title>` 且旧文案 0 处。
> ⚠️ E2E 未能本地实跑（`playwright install chromium` 被拦截），改用构建产物字符串比对验证。CI 上会真正执行。

---

### Commit 2 — 运行时品牌配置（**线上可见，优先级最高**）

这是剩余改动中**唯一影响生产环境页面**的一项。

#### 改动清单（2 行）

| 文件 | 行 | 当前 | 改为 |
|---|---|---|---|
| `docker-compose.yml` | 58 | `APP_BACK_WORDS=MUSIC PARTY` | `APP_BACK_WORDS=LINKLE` |
| `backend-go/internal/config/config.go` | 250 | `r.string("APP_BACK_WORDS", "THORNEX")` | `r.string("APP_BACK_WORDS", "LINKLE")` |

> ⚠️ **两处不一致**：Go 默认值是 `THORNEX`，compose 覆盖成 `MUSIC PARTY`。**生产环境生效的是 compose 的值**，所以 compose 那行是关键。Go 默认值也要改，否则本地无 compose 启动时会显示 `THORNEX`。

#### 同步影响

`APP_BACK_WORDS` 在 `contracts/config/environment.yaml` 第 27 行有注册条目。改默认值后**该生成产物会漂移**，需在 Commit 3 一并重生成（或在本 commit 后立刻跑一次 `contractgen`）。

#### `APP_AUTHOR_NAME` 决策

| 选项 | 说明 |
|---|---|
| **保留 `ThorNex`** ✅ 推荐 | 作者署名 ≠ 产品品牌，与 §4.2 的处理原则一致 |
| 改为 `Linkle` | 若认为不应混用两个品牌 |

若改，需同步 `docker-compose.yml:57` + `config.go:249`。

#### 验证

```powershell
cd backend-go
go test ./internal/config ./internal/httpapi
go run ./cmd/contractgen -check -repo ..   # 若默认值已改，此处会报漂移 → 正常，走 Commit 3
```

**人工确认**：启动后端，页面中间背景装饰字应显示 `LINKLE` 而非 `MUSIC PARTY`。

---

### Commit 3 — 生成产物重生成

#### 步骤 1：改 7 处源头（见 §3.2 完整表）

| 文件 | 行 | 改动 |
|---|---|---|
| `internal/contractspec/generate.go` | 124 | `"MusicParty Go HTTP API"` → `"Linkle Go HTTP API"` |
| `internal/contractspec/generate.go` | 167 | `"MusicParty Go runtime configuration"` → `"Linkle Go runtime configuration"` |
| `internal/contractspec/generate.go` | 59 | `"MusicParty Go WebSocket client messages"` → `"Linkle ..."` |
| `internal/contractspec/generate.go` | 60 | `"MusicParty Go WebSocket server messages"` → `"Linkle ..."` |
| `internal/contractspec/frontend.go` | 27 | 同上（client） |
| `internal/contractspec/frontend.go` | 28 | 同上（server） |
| `cmd/contractgen/main.go` | 14 | `"MusicParty repository root"` → `"Linkle repository root"` |

#### 步骤 2：重生成 + 校验

```powershell
cd backend-go
go run ./cmd/contractgen -repo ..
go run ./cmd/contractgen -check -repo ..     # 应输出: contract assets verified: 14 files
go test ./internal/contractspec ./integration
```

#### 预期产物变化

| 产物 | 变化 |
|---|---|
| `contracts/config/environment.yaml` | **118 处** `description` 全部变为 `Linkle Go runtime configuration` |
| `contracts/http/openapi.yaml` | `info.title` 变更 |
| `contracts/ws/{client,server}-messages.schema.json` | `title` 变更 |
| `contracts/go/ws-{client,server}.schema.json` | `title` 变更 |
| `linkle-web/src/contracts/generated/*.ts` | 由 Go 侧重新生成（通常无品牌字面量，内容可能不变） |

> ✅ **环境变量名完全不受影响** —— 118 处全是 `description` 文本重复，变量名本身是 `DB_PATH` / `APP_BACK_WORDS` 这类通用名。零部署破坏。

#### 步骤 3：手改 4 个非生成源文件（见 §3.5）

`contracts/README.md`（3 处）、`contracts/db/README.md`（1 处）、`contracts/desktop/api.html`（2 处）

> ⚠️ `contracts/desktop/api.html` 里「原生播放、Rust WS 和 TLS 实机联调由 WatchParty 负责」这句会因合并推进而失效，**建议重写而非替换**。Phase 0 可暂只做品牌词替换。

---

### Commit 4 — 文档

#### 改动范围（按 §7.2 分级）

**应改**（面向人的活文档）：

| 文件 | 命中数 | 备注 |
|---|---|---|
| `README.md` | 13 | 标题 `# MusicParty NRT`（中英各一处） |
| `docs/navidrome-rclone.md` | 12 | |
| `DESIGN.md` | 5 | |
| `backend-go/deploy/README.md` | 5 | |
| `backend-go/README.md` | 4 | |
| `docs/release-process.md` | 4 | |
| `docs/architecture.md` / `docs/operations.md` / `docs/repository-history-scrub.md` | 2 each | |
| `CONTRIBUTING.md` | 2 | |
| `ROADMAP.md` | 2 | |
| `linkle-web/README.md` | 2 | |
| `docs/java-retirement.md` / `docs/migration-archive-summary.md` | 1 each | 历史归档，酌情 |
| `qq-music-sidecar/README.md` | 1 | |

**不改**（历史存档，改写会失真）：

- `.superpowers/sdd/task-*.md`（~39 处）
- `.claude/plan.md`
- `.impeccable/critique/*.md`

#### ⚠️ README 中的 URL 与徽章保持原样

```markdown
[![CI](https://github.com/BigBlackBlob/MusicParty/actions/workflows/ci.yml/badge.svg?branch=NRT-Base)](...)
```

`github.com/BigBlackBlob/MusicParty` 是**仓库地址**，`BigBlackBlob` 是 **GitHub owner**——与产品品牌无关。**除非真的迁移仓库，否则不要改 URL 和徽章**，只改产品名描述（§4.1 同源原则）。

#### 验证

```powershell
# 活文档应无残留
Select-String -Path README.md,DESIGN.md,CONTRIBUTING.md,ROADMAP.md,docs\*.md,backend-go\*.md,backend-go\deploy\README.md,linkle-web\README.md -Pattern "MusicParty|Music Party" -CaseSensitive:$false
```

---

### Commit 5 — 部署标识（**需协调，谨慎**）

> ⚠️ **本 commit 建议单独排期**，且需先确认运维/发布流程能配合。

#### 5.1a 安全的部分（可做）

| 文件 | 改动 | 影响 |
|---|---|---|
| `docker-compose.yml` | `container_name: music-party-netease` → `linkle-netease` | 需 `docker compose down` 再 up，否则旧容器残留 |
| `docker-compose.yml` | `container_name: music-party-app` → `linkle-app` | 同上 |
| `docker-compose.yml` | `networks: music-net` → `linkle-net`（含 3 处引用） | 网络名变化 |
| `docker-compose.yml` | `# 2. MusicParty Go 主应用` 注释 | 无影响 |

#### 5.1b 需要兼容别名的部分（**破坏性**）

`MUSIC_PARTY_*` 前缀改动会破坏现有部署（`.env`、CI secret、运维脚本、监控告警）。

**做法**：新增 `LINKLE_*` 优先，旧名保留为回退：

```yaml
image: ${LINKLE_IMAGE:-${MUSIC_PARTY_IMAGE:?set LINKLE_IMAGE or MUSIC_PARTY_IMAGE}}
pull_policy: ${LINKLE_PULL_POLICY:-${MUSIC_PARTY_PULL_POLICY:-missing}}
user: "${LINKLE_RUNTIME_UID:-${MUSIC_PARTY_RUNTIME_UID:-10001}}:${LINKLE_RUNTIME_GID:-${MUSIC_PARTY_RUNTIME_GID:-10001}}"
ports:
  - "${LINKLE_PORT:-${MUSIC_PARTY_PORT:-8848}}:8080"
```

| 变量 | 新名 | 旧名（保留） |
|---|---|---|
| 镜像 | `LINKLE_IMAGE` | `MUSIC_PARTY_IMAGE` |
| 拉取策略 | `LINKLE_PULL_POLICY` | `MUSIC_PARTY_PULL_POLICY` |
| 运行 UID | `LINKLE_RUNTIME_UID` | `MUSIC_PARTY_RUNTIME_UID` |
| 运行 GID | `LINKLE_RUNTIME_GID` | `MUSIC_PARTY_RUNTIME_GID` |
| 端口 | `LINKLE_PORT` | `MUSIC_PARTY_PORT` |

> 等所有部署环境迁移完成（**一个发布周期**）后，再删除旧名。

#### 5.1c 同步点（**最容易漏**）

| 位置 | 改动 | 漏改后果 |
|---|---|---|
| `.github/workflows/ci.yml:399` | `echo "MUSIC_PARTY_IMAGE=$digest"` → `LINKLE_IMAGE` | **CI 产出的变量名与 compose 消费的名字对不上 → 镜像拉取失败** |
| `.github/workflows/ci.yml:48-51` | 镜像名 `ghcr.io/bigblackblob/musicparty` | 见 §5.4.1，**建议本 commit 不改** |
| `docker-compose.yml:39` | `DB_PATH=/app/data/musicparty.db` | ⛔ **不改**（§4.2，改则丢数据） |

#### 验证

```powershell
docker compose config          # 变量插值正常
docker compose down && docker compose up -d
docker ps                     # 容器名正确
```

---

### 延后到 Phase 2+ 的项目
- §4.1 Go 模块路径（288 处）
- §4.2 DB 文件名（需数据迁移）
- §6 Subsonic salt / client
- §5.4.1 镜像名（需 GHCR/ACR 侧同步建仓库）
- §5.4.2 CI 内部标识（`musicparty-ci` tag / 临时文件前缀等）
- §2.9 Linkle 视觉资产（需设计）
- **OpenList 媒体库 / catalog 审批** — 不并入主线，后续处理播放源时单独立项

---

## 9. 验收检查

执行完后跑这个脚本，应**只在标注「刻意保留」的位置有输出**：

```powershell
cd D:\NRT-GIT\musicparty\MusicParty

Write-Output "=== A. 用户可见残留（应为 0）==="
Get-ChildItem linkle-web\src,linkle-web\index.html,linkle-web\e2e -Recurse -File |
  Where-Object { $_.Extension -in '.vue','.js','.ts','.html' } |
  Select-String -Pattern "MusicParty|Music Party|MUSIC PARTY|音乐派对" |
  Where-Object { $_.Path -notmatch "\\dist\\" }   # dist 为构建产物，自动重生成

Write-Output "=== C. 生成产物残留（应为 0）==="
Get-ChildItem contracts -Recurse -File |
  Select-String -Pattern "MusicParty|MUSIC PARTY" -CaseSensitive:$false

Write-Output "=== 预期保留（人工确认）==="
# B 类: Go import 路径 -> 保持
# F 类: subsonic salt/client, UA -> 保持或已评估
# config.go: NAVIDROME_CLIENT / SQUIDIFY_CLIENT / DB_PATH -> 保持
# ui.test.js: covers.musicparty.test -> 刻意保留（测试假域名）
# .superpowers/ .claude/ .impeccable/ -> 历史存档，刻意保留
```

### 回归测试清单

**基线已验证（2026-11-25 执行前状态）：**

| 检查项 | 命令 / 方法 | 基线结果 |
|---|---|---|
| Go 编译 | `cd backend-go; go build ./...` | ✅ exit 0 |
| Go 配置测试 | `go test ./internal/config` | ✅ ok 0.061s |
| Go HTTP 测试 | `go test ./internal/httpapi` | ✅ ok 98.619s |
| Go 契约测试 | `go test ./internal/contractspec` | ✅ ok 0.037s |
| 契约漂移 | `go run ./cmd/contractgen -check -repo ..` | ✅ `contract assets verified: 14 files` |
| 前端类型检查 | `pnpm --filter linkle-web typecheck` | 待执行 |
| 前端构建 | `pnpm --filter linkle-web build` | 待执行 |
| 前端单测 | `pnpm --filter linkle-web test` | 待执行 |
| **E2E** | `pnpm --filter linkle-web test:e2e` ⚠️ 别漏 | 待执行（**改文案后必跑**） |
| 视觉确认 | 登录页 title、AuthOverlay、Now Playing 回退名、页面背景装饰字 | 手动 |
| Docker | `docker compose config`（若改了 compose） | 手动 |

> 前端四项标记为「待执行」是因为 Phase 0 尚未动代码。**在实施任何改动前应先跑一遍建立基线**，否则无法区分「本次改动引入的失败」与「既有失败」。

---

## 10. 扫描覆盖状态（已更新）

上次标记为「盲区」的部分已补扫，结果如下：

| 原盲区 | 状态 | 结论 |
|---|---|---|
| `.github/workflows/*.yml` | ✅ 已补扫 | 53 处，详见 §5.4 |
| `linkle-web/e2e/` | ✅ 已补扫 | 1 处（`app-flow.spec.ts:13`），**必须改**，见 §2.12 |
| `linkle-web/docs/` | ✅ 已补扫 | 0 处 |
| 根目录 `*.md` / `docs/*.md` | ✅ 已补扫 | ~48 处，详见 §7.1 |
| `music_party/` 数据目录 | ✅ 已确认 | 只含 DB 与缓存，无脚本文本 |
| `packaging/**` | ✅ 已确认 | 构建产物，勿手改 |
| `temp-html/`（27 个未跟踪文件） | ⏸ 保持排除 | 设计稿临时文件，由作者按需处理 |
| `src-tauri/` / `desktop-shell/` | ➖ 不适用 | 属 WatchParty 仓库 |
| `.claude/` `.codex/` `.agents/` `.superpowers/` | ✅ 已扫 | 历史存档，§7.2 建议不改 |
| `linkle-web/src/contracts/generated/` | ✅ 已确认 | 0 处命中（Go 侧生成的 TS 不含品牌字面量） |

---

## 11. 关键决策点

| # | 决策 | 建议 | 影响 |
|---|---|---|---|
| 1 | Go 模块路径是否改 | **不改** | 避免 288 处 import 重写 |
| 2 | `linkle-web/` 目录名是否改 | 随 Vue 重写一起改 | 需同步 workspace/CI **+ ci.yml:79 路径过滤正则** |
| 3 | DB 文件名 `musicparty.db` 是否改 | **不改**（或做兼容双读） | 改则丢数据 |
| 4 | Subsonic salt / client 是否改 | **不改** | 改了无法认证 |
| 5 | `MUSIC_PARTY_*` env 前缀是否改 | **加 `LINKLE_*` 别名，保留旧名** | 避免破坏部署；CI:399 需同步 |
| 6 | `APP_AUTHOR_NAME` 是否保留 `ThorNex` | 保留（作者署名 ≠ 产品品牌） | — |
| 7 | `APP_BACK_WORDS` 改为何值 | `LINKLE` | 用户可见装饰字 |
| 8 | 品牌英文全称 | 待定（`Linkle` / `Linkle Music`） | 影响 §2 全部文案 |
| 9 | GHCR/ACR 镜像名是否改 | **Phase 0 不改** | 需镜像仓库侧同步创建，否则 release 挂 |
| 10 | `.superpowers/` 历史存档是否改 | **不改** | 改写会失真历史记录 |
| 11 | favicon / 视觉资产 | Phase 0 用占位 SVG | 需设计产出 |

---

*文档由 Cursor 生成，基于 2026-11-25 的实际代码扫描。所有行号基于 `NRT-Base` 分支的当前工作区状态。*
