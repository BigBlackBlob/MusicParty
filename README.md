# Linkle

[中文](#中文) | [English](#english)

[![CI](https://github.com/BigBlackBlob/Linkle/actions/workflows/ci.yml/badge.svg?branch=NRT-Base)](https://github.com/BigBlackBlob/Linkle/actions/workflows/ci.yml)
![Go](https://img.shields.io/badge/Go-1.27-00ADD8?logo=go&logoColor=white)
![Vue](https://img.shields.io/badge/Vue-3-42b883?logo=vuedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-amd64-2496ED?logo=docker&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-green)

---

## 中文

> 一个面向自托管场景的多人实时「一起听 + 一起看」空间。搜索、点歌、同步播放、视频同看、歌词、队列与歌单、聊天以及房间管理都在同一个 Web 应用中完成。

Linkle 采用单二进制 Go 后端 + Vue 3 / TypeScript 前端的极简架构：Go 是唯一的运行时与契约所有者，前端通过自动生成的类型契约连接 HTTP 与 WebSocket，SQLite 保存账号、房间、歌单与播放数据，Docker 镜像经完整 CI 门禁验证后发布至 GHCR 与阿里云 ACR。

### 界面预览

![桌面端主界面](docs/assets/readme/desktop.png)

![移动端播放界面](docs/assets/readme/mobile.png)

### 核心特性

- **实时同步听歌与一起看**：房间级 WebSocket 运行时维护权威播放快照、队列版本、在线成员与服务端时间锚点；断线、切回前台或版本间隙自动触发 resync。支持 **YouTube**（IFrame 视频嵌入）与 **Bilibili**（后端代理 720p DASH 视频轨 + 独立临时缓存）的音视频流切换与「一起看」视图。
- **多平台媒体源**：
  - **网易云音乐**：关键词搜索、直链解析（`music.163.com`、`y.music.163.com`）、歌词与翻译、外部歌单导入。
  - **Bilibili**：关键词搜索、`BV` 链接解析、音频播放与 720p 视频一起看。
  - **YouTube**：关键词搜索（需 YouTube Data API Key）与直链解析（`watch?v=`、`youtu.be/`、`/embed/`、`/shorts/`、`m.youtube.com`、`music.youtube.com`）；支持后端 `yt-dlp` 音频流与 IFrame 回退，以及视频同看。
  - **SoundCloud**：完整永久链接解析，基于 `api-v2` + `yt-dlp` + `ffmpeg` 免 OAuth 播放，独立会话级缓存并在重启时自动清理。
  - **QQ 音乐歌单导入**：可选实验性 [`qq-music-sidecar`](qq-music-sidecar/README.md) 支持公开歌单导入。
  - **本地媒体库**：授权用户可上传音频，选择文件后自动读取 ID3 标签并预填标题/艺人/专辑（上传前可编辑），支持逐文件 XHR 进度、失败重试与双并发上传；后端负责封面提取、转码与代理播放。
  - **Subsonic / Navidrome**：支持接入多个私有曲库与用户白名单代理播放。
- **统一的队列与歌单管理**：
  - 协作队列与歌单整合为标签页模块：支持点歌、拖拽重排、置顶、批量操作、ACK/NACK 回滚与单用户点歌上限。
  - 个人歌单、房间歌单与服务端权威的「喜欢歌曲」支持封面、单曲备注、自定义排序、外部歌单导入与一键批量入队。
- **播放控制与歌词体验**：支持分平台音量偏移、主音量/静音同步、封面动态取色；桌面端与移动端共享同一套歌词状态（自动滚动、译文切换、字号与对齐方式）。
- **多房间、访问控制与聊天**：支持公开/私有房间、房间密码、房主与平台管理员权限；房间聊天、公共聊天、系统事件、在线成员与未读状态相互隔离并实时同步。
- **桌面自由布局与独立移动端**：桌面端各功能模块支持自由拖拽、组合与布局持久化；移动端提供独立 Shell、底部导航、音源栏、成员页与 Lite Mode，并与桌面端共享同一套领域状态。
- **中英双语与无障碍**：核心流程支持中英文切换、键盘焦点与可访问语义。

### 访问模型

Linkle 使用后端签发的 HttpOnly Cookie，不向浏览器脚本暴露认证 Token。

| 身份 | 典型能力 |
| --- | --- |
| 访客 | 进入允许的房间、听歌/看视频、点歌与聊天 |
| 邀请成员 | 持久身份、个人歌单、喜欢歌曲与受授权的私有音源 |
| 房主 | 管理当前房间信息、密码、成员、邀请码与房间歌单 |
| 平台管理员 | 管理站点平台凭据、媒体源、上传权限与所有房间 |

首次启动通过 `BOOTSTRAP_ADMIN_USERNAME` 与 `BOOTSTRAP_ADMIN_PASSWORD` 创建平台管理员。邀请码可在设置中心的房间管理区域创建与撤销。

### Docker 快速部署

#### 1. 准备配置

```bash
git clone -b NRT-Base https://github.com/BigBlackBlob/Linkle.git
cd Linkle
cp .env.example .env
```

至少在 `.env` 中配置以下变量（为兼容既有部署，部分镜像与容器变量仍保留历史前缀）：

```dotenv
MUSIC_PARTY_IMAGE=ghcr.io/bigblackblob/musicparty@sha256:<immutable-digest>
NETEASE_API_IMAGE=moefurina/ncm-api:4.41.1@sha256:2fcf4dc49313109a91f6cec99c6b36ebd17e8f1fdc89686121dfd14525937896
BASE_URL=https://linkle.example.com
ALLOWED_ORIGINS=https://linkle.example.com
BOOTSTRAP_ADMIN_USERNAME=admin
BOOTSTRAP_ADMIN_PASSWORD=replace-with-a-strong-password
```

生产环境请使用 GitHub Actions 摘要中的不可变 `@sha256:` digest；`nrt-base` 滚动标签仅适合临时验证。如果服务器访问 GHCR 不稳定，可使用同一次构建发布至阿里云 ACR 的镜像：

```dotenv
MUSIC_PARTY_IMAGE=crpi-533x5q1t88ew0x21.cn-hangzhou.personal.cr.aliyuncs.com/nrt-base/nrt-music-party@sha256:<immutable-digest>
```

#### 2. 检查数据目录权限

容器默认以 `10001:10001` 运行，请确保以下挂载目录对配置的 UID/GID 可写（已有部署可通过 `MUSIC_PARTY_RUNTIME_UID` / `MUSIC_PARTY_RUNTIME_GID` 保持原有 owner）：

```text
./music_party/data
./music_party/cached_media
./music_party/cached_media_soundcloud
```

#### 3. 启动服务

```bash
docker compose config --quiet
docker compose pull
docker compose up -d
curl --fail http://127.0.0.1:8848/actuator/health/readiness
```

默认访问地址为 `http://localhost:8848`。如需从源码本地构建镜像：

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

### 更新与回滚

每次向 `NRT-Base` 推送应用代码均需依次通过契约校验、Go 测试与竞态检测、前端构建与单测、Playwright 端到端测试、容器 readiness 及安全扫描后，才会发布镜像到 GHCR 与 ACR。GitHub Actions **不会自动部署 VPS**。

1. 从成功的 CI Summary 复制不可变镜像 digest。
2. 若涉及数据库迁移，先创建并校验 SQLite 快照。
3. 更新部署环境中的 `MUSIC_PARTY_IMAGE` 并重建容器。
4. 验证 readiness、登录、房间连接、队列、聊天与已启用平台。

回滚时切回上一份已知正常的 Go 镜像 digest；若版本含 schema 变更，同时恢复对应的迁移前数据库快照。详细流程见 [发布流程](docs/release-process.md) 与 [运维手册](docs/operations.md)。

### 本地开发

环境要求：

- Go 1.27
- Node.js 22
- pnpm 11.10.0
- 可选：FFmpeg、yt-dlp、Docker Desktop

启动 Go 后端 + Vite 前端：

```bash
./start-dev.sh
```

常用参数：

```bash
./start-dev.sh --start-netease-api        # 同时启动固定版本的本地网易云 API
./start-dev.sh --navidrome-local          # 启用本地 Navidrome
./start-dev.sh --backend-only --skip-browser
./start-dev.sh --frontend-only --env-file .env.local
```

Windows PowerShell 启动方式：

```powershell
.\scripts\fresh-start.ps1 -StartNeteaseApi
```

默认本地端口：

| 服务 | 地址 |
| --- | --- |
| Go API | `http://127.0.0.1:18081` |
| Vite 前端 | `http://127.0.0.1:5173` |
| Netease API | `http://127.0.0.1:3000` |
| QQ Sidecar（可选） | `http://127.0.0.1:3100` |

### 测试与验证

```bash
# 后端完整门禁（契约、单测、竞态、构建）
cd backend-go && ./ci/verify.sh

# 前端检查与构建
cd linkle-web
pnpm install --frozen-lockfile
pnpm typecheck && pnpm lint && pnpm test:run && pnpm build
pnpm audit --audit-level=moderate --registry=https://registry.npmjs.org

# 隔离容器与 Playwright 验证
./local-verification.sh
```

### 架构概览

```text
Vue 3 / Vite / Pinia / TanStack Vue Query (linkle-web)
                         │
            generated typed HTTP + WebSocket
                         │
   Go / Chi / room-scoped realtime runtime (backend-go)
                         │
        serialized SQLite writer + media pipeline
                         │
Netease / Bilibili / YouTube / SoundCloud / Local / Subsonic
```

- **契约单一来源**：Go 拥有 HTTP、WebSocket、环境变量与 SQLite migration 契约；前端 [`linkle-web/src/contracts/generated/`](linkle-web/src/contracts/generated/) 为自动生成产物，禁止手改。
- **前端状态边界**：TanStack Vue Query 管理服务端 HTTP 资源；Pinia 管理会话、房间实时状态、播放引擎、布局与偏好。
- **单一容器镜像**：根目录 [`Dockerfile`](Dockerfile) 构建包含 Go 应用、静态前端、`dbcheck`、`dbsnapshot`、FFmpeg 与 yt-dlp 的统一镜像。

延伸文档：

- [架构说明](docs/architecture.md) · [Go-first 前端边界](docs/go-first-frontend.md)
- [运维手册](docs/operations.md) · [发布流程](docs/release-process.md)
- [本地验证指南](docs/local-verification-guide.md) · [手工验收清单](docs/manual-acceptance.md)
- [Navidrome 与 rclone 部署](docs/navidrome-rclone.md) · [完整环境变量契约](contracts/config/environment.yaml)
- [贡献指南](CONTRIBUTING.md) · [工程路线图](ROADMAP.md) · [迁移归档摘要](docs/migration-archive-summary.md)

### 数据与安全

- 切勿将 SQLite 数据库、媒体缓存、平台 Cookie、`.env` 或本地构建产物提交到 Git。
- Netease Cookie、Bilibili SESSDATA、YouTube API Key、SoundCloud Client ID 与 Subsonic 凭据请通过管理员设置页或未跟踪的环境变量提供；已保存的 Secret 不会以明文回传。
- 备份请连同对应镜像 digest 与 SHA-256 保存在仓库之外，切勿对生产数据库运行测试或契约工具。

### 免责声明与许可证

- 本项目仅用于学习、交流与个人自托管，请遵守所在地法律法规及各第三方平台服务条款，尊重内容版权。
- 第三方平台的搜索、播放与歌词能力依赖外部服务，项目不保证其长期可用性。
- 本项目基于 **MIT License** 开源，许可证全文见 [`LICENSE`](LICENSE)，项目血缘与上游署名说明见 [`NOTICE`](NOTICE)。

---

## English

> A self-hosted, real-time multiplayer listening and watch-together space. Search, song requests, synchronized audio/video playback, lyrics, collaborative queues & playlists, chat, and room management all live in one web application.

Linkle is built as a single-binary Go backend paired with a Vue 3 / TypeScript frontend: Go is the sole runtime and contract owner, the frontend communicates over generated HTTP and WebSocket contracts, SQLite persists accounts, rooms, playlists, and playback data, and verified Docker images are published to both GHCR and Alibaba Cloud ACR.

### Screenshots

![Desktop main interface](docs/assets/readme/desktop.png)

![Mobile playback interface](docs/assets/readme/mobile.png)

### Features

- **Synchronized Listening & Watch-Together**: A room-scoped WebSocket runtime maintains the authoritative playback snapshot, queue version, online members, and server time anchor; disconnects, tab restoration, and version gaps trigger automatic resync. Supports per-track audio/video stream toggling and a dedicated Watch-Together view for **YouTube** (IFrame video embed) and **Bilibili** (proxied 720p DASH video with an ephemeral video cache).
- **Multi-Platform Media Sources**:
  - **Netease Cloud Music**: Keyword search, direct track URL parsing (`music.163.com`, `y.music.163.com`), lyrics & translations, and external playlist import.
  - **Bilibili**: Keyword search, `BV` link resolution, audio playback, and 720p DASH watch-together video.
  - **YouTube**: Keyword search (with YouTube Data API key) and direct URL resolution (`watch?v=`, `youtu.be/`, `/embed/`, `/shorts/`, `m.youtube.com`, `music.youtube.com`), host-side `yt-dlp` audio streaming with IFrame fallback, and watch-together video.
  - **SoundCloud**: Direct permalink resolution and OAuth-free audio streaming via `api-v2` + `yt-dlp` + `ffmpeg`, backed by an ephemeral session-only cache cleared on restart.
  - **QQ Music Playlist Import**: Optional experimental [`qq-music-sidecar`](qq-music-sidecar/README.md) for importing public QQ Music playlists.
  - **Local Media Library**: Authorized audio uploads with automatic ID3 tag prefill (title, artist, album) editable before upload, per-file XHR byte progress, retry on failure, up to 2 concurrent uploads, plus backend cover extraction, transcoding, and proxy playback.
  - **Subsonic / Navidrome**: Connect multiple private music libraries with user allowlists and proxied streaming.
- **Unified Queue & Playlists**:
  - Tabbed Queue & Playlists module supporting song requests, drag-and-drop reordering, pinning, bulk actions, ACK/NACK rollback, and per-user queue caps.
  - Personal playlists, room playlists, and server-authoritative liked songs with covers, custom track notes, personal ordering, external playlist import, and batch enqueueing.
- **Playback & Lyrics**: Per-platform volume offsets, master volume/mute sync, dynamic album-art color extraction, and shared desktop/mobile lyrics state (auto-scroll, translations, font size, alignment).
- **Multi-Room Access Control & Live Chat**: Public/private rooms, room passwords, host and platform admin roles, and isolated real-time room chat, public chat, system events, online member lists, and unread badges.
- **Flexible Desktop Layout & Dedicated Mobile Shell**: Draggable, resizable, savable desktop workspace modules; independent mobile shell with bottom navigation, source rail, members tab, full player, and Lite Mode sharing the same domain state.
- **Bilingual & Accessible**: Chinese and English UI with keyboard focus management and accessible semantics.

### Access Model

Linkle issues HttpOnly session cookies from the backend and never exposes authentication tokens to browser scripts.

| Role | Typical Capabilities |
| --- | --- |
| Guest | Join permitted rooms, listen/watch, request tracks, and chat |
| Invited Member | Persistent identity, personal playlists, liked songs, and authorized private sources |
| Room Host | Manage room settings, password, members, invites, and room playlists |
| Platform Admin | Manage platform credentials, media sources, upload permissions, and all rooms |

On first startup, `BOOTSTRAP_ADMIN_USERNAME` and `BOOTSTRAP_ADMIN_PASSWORD` create the platform administrator. Invitation codes can be created and revoked under Room Management in Settings.

### Quick Start with Docker

#### 1. Prepare configuration

```bash
git clone -b NRT-Base https://github.com/BigBlackBlob/Linkle.git
cd Linkle
cp .env.example .env
```

Set at least the following in `.env` (legacy environment variable prefixes are retained for deployment compatibility):

```dotenv
MUSIC_PARTY_IMAGE=ghcr.io/bigblackblob/musicparty@sha256:<immutable-digest>
NETEASE_API_IMAGE=moefurina/ncm-api:4.41.1@sha256:2fcf4dc49313109a91f6cec99c6b36ebd17e8f1fdc89686121dfd14525937896
BASE_URL=https://linkle.example.com
ALLOWED_ORIGINS=https://linkle.example.com
BOOTSTRAP_ADMIN_USERNAME=admin
BOOTSTRAP_ADMIN_PASSWORD=replace-with-a-strong-password
```

Production deployments must pin an immutable `@sha256:` digest from the GitHub Actions summary (`nrt-base` is a moving tag for temporary testing only). If GHCR is unreliable from your host, use the identical image published to Alibaba Cloud ACR:

```dotenv
MUSIC_PARTY_IMAGE=crpi-533x5q1t88ew0x21.cn-hangzhou.personal.cr.aliyuncs.com/nrt-base/nrt-music-party@sha256:<immutable-digest>
```

#### 2. Verify bind-mount permissions

The container runs as `10001:10001` by default. Ensure these directories are writable by the configured UID/GID (existing deployments may override `MUSIC_PARTY_RUNTIME_UID` and `MUSIC_PARTY_RUNTIME_GID`):

```text
./music_party/data
./music_party/cached_media
./music_party/cached_media_soundcloud
```

#### 3. Start

```bash
docker compose config --quiet
docker compose pull
docker compose up -d
curl --fail http://127.0.0.1:8848/actuator/health/readiness
```

The default URL is `http://localhost:8848`. To build locally from source:

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

### Updates and Rollbacks

Every application-code push to `NRT-Base` must pass contract checks, Go tests & race detection, frontend checks, Playwright E2E, container readiness, and security scans before images are published to GHCR and ACR. GitHub Actions **does not automatically deploy to a VPS**.

1. Copy the immutable image digest from a passing CI summary.
2. Create and verify a SQLite snapshot first if the release includes a database migration.
3. Update `MUSIC_PARTY_IMAGE` in your deployment environment and recreate the container.
4. Verify readiness, sign-in, room sync, queue, chat, and enabled platforms.

To roll back, revert to the previous known-good Go image digest (and restore the pre-migration SQLite snapshot if the schema changed). See [Release Process](docs/release-process.md) and [Operations Guide](docs/operations.md).

### Local Development

Requirements:

- Go 1.27
- Node.js 22
- pnpm 11.10.0
- Optional: FFmpeg, yt-dlp, Docker Desktop

Start Go backend + Vite frontend:

```bash
./start-dev.sh
```

Common flags:

```bash
./start-dev.sh --start-netease-api        # Also start the pinned local Netease API
./start-dev.sh --navidrome-local          # Enable local Navidrome
./start-dev.sh --backend-only --skip-browser
./start-dev.sh --frontend-only --env-file .env.local
```

On Windows PowerShell:

```powershell
.\scripts\fresh-start.ps1 -StartNeteaseApi
```

Default local ports:

| Service | Address |
| --- | --- |
| Go API | `http://127.0.0.1:18081` |
| Vite Dev Server | `http://127.0.0.1:5173` |
| Netease API | `http://127.0.0.1:3000` |
| QQ Sidecar (optional) | `http://127.0.0.1:3100` |

### Verification

```bash
# Full backend gate (contracts, unit tests, race detector, build)
cd backend-go && ./ci/verify.sh

# Frontend checks and build
cd linkle-web
pnpm install --frozen-lockfile
pnpm typecheck && pnpm lint && pnpm test:run && pnpm build
pnpm audit --audit-level=moderate --registry=https://registry.npmjs.org

# Isolated container and Playwright E2E
./local-verification.sh
```

### Architecture Overview

```text
Vue 3 / Vite / Pinia / TanStack Vue Query (linkle-web)
                         │
            generated typed HTTP + WebSocket
                         │
   Go / Chi / room-scoped realtime runtime (backend-go)
                         │
        serialized SQLite writer + media pipeline
                         │
Netease / Bilibili / YouTube / SoundCloud / Local / Subsonic
```

- **Single Contract Owner**: Go owns HTTP, WebSocket, environment variable, and SQLite migration contracts. Generated TypeScript types under [`linkle-web/src/contracts/generated/`](linkle-web/src/contracts/generated/) must not be edited by hand.
- **Frontend State Boundaries**: TanStack Vue Query manages server HTTP resources; Pinia manages session, realtime room state, playback engines, layout, and user preferences.
- **Single Container Image**: The root [`Dockerfile`](Dockerfile) packages the Go binary, static frontend, `dbcheck`, `dbsnapshot`, FFmpeg, and yt-dlp.

More documentation:

- [Architecture](docs/architecture.md) · [Go-first Frontend Boundaries](docs/go-first-frontend.md)
- [Operations Guide](docs/operations.md) · [Release Process](docs/release-process.md)
- [Local Verification Guide](docs/local-verification-guide.md) · [Manual Acceptance Checklist](docs/manual-acceptance.md)
- [Navidrome & rclone Setup](docs/navidrome-rclone.md) · [Environment Variable Contract](contracts/config/environment.yaml)
- [Contributing](CONTRIBUTING.md) · [Engineering Roadmap](ROADMAP.md) · [Migration Archive Summary](docs/migration-archive-summary.md)

### Data and Security

- Never commit SQLite databases, media caches, platform cookies, `.env`, or local build outputs to Git.
- Supply Netease cookies, Bilibili SESSDATA, YouTube API keys, SoundCloud client IDs, and Subsonic credentials via Admin Settings or untracked environment files; saved secrets are never returned in plaintext.
- Store database backups outside the repository alongside their SHA-256 and image digest, and never run tests or contract tools against a production database.

### Disclaimer & License

- This project is intended for learning, discussion, and personal self-hosting. Follow local laws, third-party platform terms of service, and copyright rules.
- Third-party search, playback, and lyrics depend on external services whose availability cannot be guaranteed.
- Released under the **MIT License**. See [`LICENSE`](LICENSE) for the full license text and [`NOTICE`](NOTICE) for project lineage and upstream attribution.
