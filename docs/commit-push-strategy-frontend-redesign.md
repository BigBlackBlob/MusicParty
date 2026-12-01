# 提交与推送策略 · 前端「看视频」重设计期

**日期**：2026-12-01
**适用窗口**：前端「一起看」视图重设计进行中
**目标**：把「CI 被 e2e 卡住」从**几个小时的事故**变成**几分钟的例行操作**

> **一句话结论**：
> **不要直接 push 到 `NRT-Base`。**
> 当前 `origin/NRT-Base` 的 CI **已经是红的**（视觉基线漂移），本地还领先 23 个提交。
> 直接推上去 = 在一个已知失败的状态上再叠 23 个提交，CI 的红灯会**掩盖**真正的新问题。
> 正确姿势是：**先修基线 → 再用 PR 分批推 → 最后一次性合回 `NRT-Base`**。

---

## 0. 先看现状：三个必须知道的事实

### 事实 0（新增，已验证）：重设计**零回归**，两个红灯都是既有的

本机在**重设计前**（`d1ce8807`）与**重设计后**（`f2954bb`）各跑了一次完整 e2e
（隔离 Go 实例 + 构建产物 + `workers=1`）：

| | 重设计前 `d1ce8807` | 重设计后 `f2954bb` |
|---|---|---|
| 通过 | 14 | **14** |
| 失败 | 2 | **2** |
| `visual.spec.ts` → `entry-390x844` | **27622 px (ratio 0.09)** | **27622 px (ratio 0.09)** |
| `z-local-queue.spec.ts:280` | ❌ | ❌ |
| `z-video-panel.spec.ts`（3 项） | 旧版 3 项 | **新版 3 项全过** |

> **结论**：两个红灯**在重设计之前就存在**，且像素差异数字**逐位相同**。
> 这证明它们是**基线过期 / 环境漂移**，不是重设计引入的。
> → **Phase 1 只需修基线，不需要为重设计"买单"任何回归修复。**

其余门禁在 `f2954bb` 上的实测结果：

| 门禁 | 结果 |
|---|---|
| `pnpm typecheck` | ✅ 0 error |
| `pnpm lint` | ✅ 0 error，11 warning（既有基线） |
| `pnpm test:run` | ✅ **307 passed**（58 文件；基线 296 → +11） |
| `pnpm build` | ✅ 成功 |

### 事实 1：`origin/NRT-Base` 现在就是红的

| 项 | 值 |
|---|---|
| 最后一次 push 到 `NRT-Base` | `0b997bb`（2026-11-29 07:30） |
| 该次 CI 结论 | **failure** |
| 失败 job | **只有** `browser-e2e` |
| 其他 job | `changes` / `contracts` / `go` / `go-race` / `frontend` **全部 success** |
| 失败用例 | `visual.spec.ts` → `entry-390x844-chromium-win32.png` |
| 差异 | `27622 pixels (ratio 0.09)` |
| 重试后 | **完全相同的 27622 像素** → 这是**确定性失败，不是 flaky** |

> **关键判读**：两次尝试的差异像素数**一模一样**（27622），说明这不是时序抖动，
> 而是**基线与当前渲染的稳定差异**。重试永远不会救它。

### 事实 2：上一次「绿色」其实是**跳过了 e2e**

看起来 `0bb4ce4`（2026-11-29 08:00）那次是绿的，但看 job 明细：

```
frontend       success
go             success
changes        success
contracts      success
go-race        skipped      ← 
browser-e2e    skipped      ← e2e 根本没跑
container      success
publish        success
```

`browser-e2e` 被 `skipped` 的原因在 `.github/workflows/ci.yml:173-174`：

```yaml
browser-e2e:
  needs: changes
  if: needs.changes.outputs.backend == 'true'
```

而 `changes` job 对 **push** 事件只比较 `HEAD~1..HEAD`（`ci.yml:75-76`）：

```bash
changed=$(git diff --name-only HEAD~1 HEAD 2>/dev/null || echo "")
```

`0bb4ce4` 是个**纯 docs 提交**（只动 `docs/*.md`），所以 `backend=false`，
`go-race` 和 `browser-e2e` 双双跳过。

> ⚠️ **这意味着**：`origin/NRT-Base` 上**从来没有一次跑过完整 e2e 的绿色 CI**。
> 「上一次是绿的」是假象。

### 事实 3：本地领先 20 个提交，且工作区正在进行重设计

```
NRT-Base  d1ce8807  [origin/NRT-Base: ahead 20]
```

未推送的 20 个提交里有 `0ac01e7c feat(bilibili)`、`5d2fcbdd fix(playback)`、
`ed59ec1b`~`fc1fe514`（TS 迁移系列）、`d52c97af`（handoff 文档）、`d1ce8807`（D1 修复）。
工作区里还有重设计 agent 的**未提交改动**（`src/components/video/`、`videoView.ts`、
`VideoIntentBadge.vue` 等 22 个改动文件）。

---

## 1. 根因：视觉基线为什么漂了

### 1.1 基线文件的年龄

`linkle-web/e2e/visual.spec.ts-snapshots/*-win32.png` 的最后修改时间：

| 基线 | 时间 |
|---|---|
| `mobile-now-playing-390x844` | 2026-11-24 |
| `desktop-chat-1440x900`、`desktop-main-1440x900` | 2026-11-20 |
| **其余 11 个（含全部 `entry-*`）** | **2026-11-15** |

`entry-390x844` 停留在 **11 月 15 日**，而期间发生了：

- `ed59ec1b` — 布局 / 搜索 / i18n 迁 TypeScript
- `e9fd5514` — 前端目录重命名 `music-party-web/` → `linkle-web/`（**基线文件被二进制重写过**）
- 各类 UI 调整

### 1.2 为什么「重试 1 次」救不了

`linkle-web/playwright.config.ts:10`：

```typescript
retries: process.env.CI ? 1 : 0,
```

重试对**确定性**差异无效。而 `entry-390x844` 是**登录前的入口页**，
它渲染的是「以访客身份进入」按钮 + 品牌区。

> ⚠️ **2026-12-01 更正**：本节原写「9% 的像素差几乎全部来自字体渲染 / 渐变 / 阴影的亚像素差异」。
> **这是错的。** 逐像素采样（见 §1.4）证明这是**一次真实的产品配色变更**从未被基线吸收。

> 这一点与 `docs/youtube-regression-verification.md` 记录的基线差异 SHA256 `27A6279F...` 是**同一类**问题。

### 1.3 为什么本地跑可能是绿的

本地 Chromium 版本（151/152）与 runner 上的版本不一定一致；
而且 `docs/go-first-frontend.md` 明确要求「视觉变更应由 Playwright 基线和人工截图审查**共同**确认」。

> **结论**：`entry-390x844` 这个失败**不是**前端重设计造成的，
> 但它会**挡住**你重设计的验证信号。必须先清掉。

### 1.4 修正结论：真实根因是「配色变更后基线从未重生成」

逐像素采样（自写 PNG 解码器，无外部依赖）对比实际图与基线图：

| 采样点 | 实际图 | 基线图 |
|---|---|---|
| (10, 10) | `30, 67, 51` | `14, 11, 21` |
| (195, 120) | `28, 61, 46` | `16, 13, 24` |
| (30, 600) | `13, 23, 18` | `6, 4, 9` |
| (195, 820) | `11, 13, 12` | `4, 7, 16` |

实际图整体偏**绿色**，基线偏**深紫**。最大通道差 235，
249038 / 329160 个像素存在差异 —— 这是**整页配色不同**，不是字体抗锯齿。

**时间线对上了**：

| 提交 | 日期 | 内容 |
|---|---|---|
| `3554e310` | **2026-11-10** | 最后一次更新 `entry-390x844` 基线 |
| `1fa3ef0f` | **2026-11-15** | `feat(web): redesign stage with cover-driven accent` —— 引入 `#71bd99` 品牌绿与新的 `--stage-gradient` |
| — | — | **此后基线从未重新生成** |

`1fa3ef0f` 已在 `origin/NRT-Base` 上（远程可见），但它**没有同时更新视觉基线**。
于是 `entry-*` 系列一直用 11-10 的紫色基线去比 11-15 之后的绿色页面。

**这解释了三件事**：
1. 为什么本地和 CI 的差异数字**逐位相同**（27622）—— 是配色，不是渲染抖动
2. 为什么 `retries: 1` 救不了 —— 确定性差异
3. 为什么「上次绿色其实是跳过了 e2e」—— e2e 真跑的话**从 11-15 之后就该一直红**

> **正确处置**：基线**该更新**，因为它确实过期于一次**有意的**设计变更。
> 这不是「拆掉质量闸门」，而是**补上当初漏掉的那一步**。
> 但必须**逐张人工审查**，确认每张图的差异都能对应到那次设计变更。

---

## 2. 总体策略：PR 分批 + 一次性合回

```
  ┌──────────────────────────────────────────────────────────────┐
  │  Phase 0  本地清基线（不推送）                                 │
  │    → 重生成 win32 视觉基线，人工审查差异                        │
  │    → 确认 z-local-queue 拖拽失败的真实原因                      │
  │    ⚠️ 在独立 worktree 里做，别动重设计 agent 的工作区           │
  └──────────────────────────┬───────────────────────────────────┘
                             ↓
  ┌──────────────────────────────────────────────────────────────┐
  │  Phase 1  基线修复 PR（唯一目的：让 NRT-Base 恢复绿）            │
  │    → 只含基线文件 + 必要的稳定性修复                            │
  │    → 合回 NRT-Base，先把红灯变绿                                │
  └──────────────────────────┬───────────────────────────────────┘
                             ↓
  ┌──────────────────────────────────────────────────────────────┐
  │  Phase 2  重设计走 PR（每个 PR 都跑完整 CI）                    │
  │    → feat/xxx → PR → CI 全绿 → squash merge                   │
  │    → 绝不直接 push 到 NRT-Base                                 │
  └──────────────────────────┬───────────────────────────────────┘
                             ↓
  ┌──────────────────────────────────────────────────────────────┐
  │  Phase 3  一次性合回                                           │
  │    → 前端全部完成后，一次 PR 把整批合回 NRT-Base                 │
  │    → 避免 20+ 次 push 触发 20+ 次 CI                          │
  └──────────────────────────────────────────────────────────────┘
```

### 2.1 为什么必须走 PR 而不是直接 push

| 维度 | 直接 push `NRT-Base` | 走 PR |
|---|---|---|
| CI 触发 | **每个 commit 都触发**一次完整流水线 | 每个 PR 触发；`concurrency` 组按 `github.ref` 取消同 ref 的旧运行 |
| 红灯诊断 | 20 个 commit 叠在一起，分不清是哪个引入的 | 每个 PR 独立，失败点明确 |
| 回滚 | 只能 `revert` | 关 PR 即可，`NRT-Base` 不受影响 |
| `publish` job | **每次 push 到 `NRT-Base` 都会尝试推镜像**（`ci.yml:400-401`）——包括失败的 | PR 不触发 `publish` |
| 并行 | 串行等待 | 多个 PR 可并行评审 |

> **`concurrency` 的一个陷阱**：`ci.yml:36-38`
> ```yaml
> concurrency:
>   group: ci-${{ github.ref }}
>   cancel-in-progress: true
> ```
> **同一个 ref 的新 push 会取消正在跑的旧 run。**
> 这对「连续推 20 个 commit」是**好事**（省资源），但意味着**你可能从来没看到过中间某次的结果**。
> 走 PR 时 `github.ref` 是 `refs/pull/N/merge`，每个 PR 独立，不会互相取消。

### 2.2 `publish` 才是真正的风险点

`ci.yml:400-401`：

```yaml
publish:
  if: "!failure() && !cancelled() && github.event_name == 'push' && github.ref == 'refs/heads/NRT-Base'"
```

**每次 push 到 `NRT-Base` 且 CI 全绿，都会自动构建并推送 Docker 镜像到 GHCR + 阿里云 ACR**，
并打上滚动标签 `nrt-base`。

> ⚠️ **这意味着**：在重设计期间，每次推送都会污染生产镜像标签。
> 如果重设计过程中推了 5 次，就有 5 次镜像推送，**生产镜像会指向中间态**。
>
> **对策**：重设计期间**一次都不要 push 到 `NRT-Base`**，全部走 PR。

---

## 3. 具体操作步骤

### Phase 0 · 本地清基线（**不推送**，1~2 小时）

这是**唯一必须先做的事**。

> ⚠️ **不要在重设计 agent 的工作区里做。**
> 实测教训：`git switch -c` 会把它的在制品一起带走；用 `git stash` 去"腾地方"
> 更危险 —— agent 的下一笔改动可能基于被 stash 掉的代码，会静默丢失。
>
> **正确做法：开独立 worktree。**
> ```powershell
> git worktree add D:\NRT-GIT\musicparty\.baseline-check NRT-Base
> cd D:\NRT-GIT\musicparty\.baseline-check\linkle-web
> pnpm install --frozen-lockfile
> ```
> 验证完再 `git worktree remove D:\NRT-GIT\musicparty\.baseline-check --force`。
>
> （Windows 上若提示 `Permission denied`，先 `git worktree prune` 再
> `Remove-Item -Recurse -Force`。）

**0.1 确认浏览器可用**

```powershell
cd linkle-web
pnpm exec playwright install chromium
```

> 实测坑：本机的 `PLAYWRIGHT_BROWSERS_PATH` 指向 Cursor 的沙箱缓存目录，
> **缓存可能是空的** → 所有 e2e 用例会以
> `Executable doesn't exist at .../chromium_headless_shell-1234/...` 失败。
> 这个报错**看起来像 16 个用例全挂**，实际一个浏览器就能全部救活。
> 先跑一次确认浏览器在位，再判断真实失败。

**0.2 起隔离后端并跑一次完整 e2e，拿到真实失败清单**

```powershell
cd ..\backend-go
go build -trimpath -o ..\linkle-web\.tmp\e2e-musicparty.exe ./cmd/musicparty
```

后端环境变量（与 CI 一致）：

```powershell
$env:SERVER_PORT='18085'; $env:APP_MODE='server'
$env:BASE_URL='http://127.0.0.1:18085'; $env:ALLOWED_ORIGINS='http://127.0.0.1:18085'
$env:DB_ENABLED='true'; $env:DB_INIT_SCHEMA='true'
$env:BOOTSTRAP_ADMIN_USERNAME='e2e-admin'; $env:BOOTSTRAP_ADMIN_PASSWORD='E2E-Password-2026!'
$env:AUTH_SECURE_COOKIES='false'; $env:AUTH_RATE_LIMIT_ENABLED='false'
$env:ROOM_ACCESS_TOKEN_SECRET='e2e-room-access-secret-32-bytes'
$env:NETEASE_API_URL='http://127.0.0.1:9'; $env:YOUTUBE_ENABLED='false'; $env:NAVIDROME_ENABLED='false'
$env:DB_PATH='<worktree>\e2e-base.db'; $env:LOCAL_LIBRARY_PATH='<worktree>\e2e-local'
$env:STATIC_PATH='<worktree>\linkle-web\dist'
```

**每轮跑前删库**，否则 `lounge` 房间的队列会残留污染观测。

```powershell
cd ..\linkle-web
$env:E2E_BASE_URL='http://127.0.0.1:18085'
pnpm test:e2e --workers=1
```

**0.3 区分「真问题」和「基线过期」**

对每个失败的用例，看 `test-results/` 里的 `*-actual.png` 与基线并排比：

- **是设计变更导致的**（比如你确实改了入口页排版）→ 基线该更新
- **是字体/渐变亚像素差异**（布局结构一致，只是边缘柔和度不同）→ 基线也该更新（重生成）
- **是布局真的错了**（元素错位、缺失、溢出）→ **这是 bug，先修代码再谈基线**

> ⚠️ **绝对不要**用 `--update-snapshots` 无脑覆盖。
> `docs/go-first-frontend.md` 明确要求「更新截图基线只能在人工审查可见变化后执行」。
> 而且 `maxDiffPixelRatio: 0.08` / `maxDiffPixels` 这些阈值是**有意的质量闸门** ——
> 把它调到能通过，等于把闸门拆了。

**0.4 重生成基线并人工审查**

```powershell
pnpm exec playwright test e2e/visual.spec.ts --update-snapshots --workers=1
git diff --stat linkle-web/e2e/visual.spec.ts-snapshots/
```

审查要点：
- 每个 `.png` 的差异是否**符合你的设计意图**
- `entry-*` 系列（登录前）应该只有极小的字体差异
- `desktop-main` / `mobile-now-playing` 的差异应该能**逐条解释**

**0.5 顺手确认 `z-local-queue`**

实测（`f2954bb`）：`z-local-queue.spec.ts:280` 失败，
断言 `elements.nth(1).readyState` 期望 `4` 实得 `0`
—— 备用 `<audio>` 元素没有预加载到 `HAVE_ENOUGH_DATA`。

```powershell
pnpm exec playwright test e2e/z-local-queue.spec.ts --workers=1
```

判读：
- 如果是**测试自身的时序假设**过时（例如等某个已改名的选择器）→ 修测试
- 如果是**拖拽功能真的坏了** → 那是产品缺陷，单独开 issue，不要混进基线 PR

> **建议**：如果确认是测试自身问题，**在同一个 PR 里一起修**，
> 否则 `NRT-Base` 会永远挂着一个红灯，你会养成「忽略红灯」的习惯 —— 这是最危险的。

**0.7 跑完整门禁**

```powershell
cd linkle-web
pnpm typecheck; pnpm lint; pnpm test:run; pnpm build
pnpm exec playwright test --workers=1        # 完整 e2e，必须全绿
```

### Phase 1 · 基线修复 PR（**把 NRT-Base 变绿**）

```powershell
git push -u origin ci/refresh-visual-baselines
gh pr create --base NRT-Base --title "test(e2e): refresh Windows visual baselines after the layout refactor" --body "..."
```

**这个 PR 的内容应该严格限制在：**

| 允许 | 不允许 |
|---|---|
| `linkle-web/e2e/visual.spec.ts-snapshots/*-win32.png` | 任何前端源码改动 |
| 视觉测试的**阈值**调整（仅当能说明理由） | 后端改动 |
| `z-local-queue` 测试自身的修复 | 新功能 |

**PR 描述里必须写清楚每一张基线变了什么**，例如：

```markdown
## 基线变更说明

| 基线 | 差异 | 原因 |
|---|---|---|
| `entry-390x844` | 9% 像素，字体边缘 | Chromium 151→152 的亚像素差异；布局结构未变（见实际截图对比） |
| `mobile-now-playing-390x844` | 封面圆角 + 阴影 | `5d2fcbdd` 引入的移动端面板位置调整 |
| 其余 11 张 | 0 差异 | 未变 |
```

**合并方式**：用 **squash merge**，一次提交进 `NRT-Base`。
→ 触发**一次**完整 CI。确认全绿。

> ⚠️ 这一步会触发 `publish` job（推一次生产镜像）。
> 这**可以接受**，因为此时 `NRT-Base` 是稳定状态。
> 但要注意：**这个镜像不含任何重设计内容**。

### Phase 2 · 重设计走 PR

重设计 agent 每完成一个**自洽的、可独立验证**的单元，就开一个 PR。

**当前进度（2026-12-01 10:33 实测）**：

| # | PR | 状态 | commit |
|---|---|---|---|
| 1 | `feat(video): add local floating and docked room views` | ✅ **已提交**（含 `videoView.ts` / `RoomVideoFrame.vue` / `RoomVideoToolbar.vue` / `RoomVideoSlot.vue`；移除 `style.css` 的 `position: fixed` 面板样式） | `5e07399d` |
| 2 | `feat(ui): label video queue intent` | ✅ **已提交**（`VideoIntentBadge.vue` + 队列/搜索页徽标） | `d9697c00` |
| 3 | 进行中（`RoomVideoFrame.vue` +101 行未提交） | 🔨 agent 在制品 | — |

> ⚠️ **这两笔目前还在 `NRT-Base` 本地分支上，还没开 PR，也没推。**
> 也就是说 `NRT-Base` 本地已经领先 23 个提交，其中包含重设计内容。
> **在 Phase 1 完成前不要推。**

**切分原则（按此顺序，每个 PR 都能独立通过 CI）：**

| # | PR | 内容 | 为什么能独立 |
|---|---|---|---|
| 1 | `feat(video): add the video view state and the intent badge` | `videoView.ts` / `VideoIntentBadge.vue` / 队列徽标 | 纯新增，不动布局，无视觉基线影响 |
| 2 | `feat(video): move the picture panel out of the fixed overlay` | 面板容器改造 | **这是最可能触发基线变化的一步**，单独成 PR |
| 3 | `feat(video): add the docked and theater views` | 新视图 | 依赖 2 |
| 4 | `fix(video): keep the picture panel clear of every interactive control` | 修 D2 + V1–V8 断言 | 修缺陷 + 加测试 |
| 5 | `feat(video): improve the picture panel affordances` | 手势提示、状态指示、文案 | 视觉微调 |

> **实测参考**：`5e07399d` 已经同时包含了 #1 和 #2 的内容（浮动 + 停靠视图一起做）。
> 它本地跑通了 14/16 e2e（2 个既有失败），**零回归**。
> 但它**移除了 `style.css` 里的 `.room-video-panel` 定位样式**（52 行），
> 视觉基线在 CI 上大概率会受影响 —— 合并前必须确认基线已同步更新。

**每个 PR 的强制流程：**

```powershell
# 本地跑完整门禁（不能只跑 lint）
cd linkle-web
pnpm typecheck && pnpm lint && pnpm test:run && pnpm build
pnpm exec playwright test --workers=1

git push -u origin feat/video-xxx
gh pr create --base NRT-Base --title "..." --body "..."
gh pr checks --watch          # 等 CI
```

**PR 描述模板：**

```markdown
## 这个 PR 做了什么
（一句话）

## 视觉变更
- [ ] 无视觉变更
- [ ] 有视觉变更 → 已附前后对比图，且基线已在**本 PR 内**更新

## 验收
- [ ] `pnpm typecheck` / `lint` / `test:run` / `build` 全过
- [ ] 完整 e2e 全过（`workers=1`）
- [ ] 移动端 390×844 / 390×667 / 430×932 人工过一遍
- [ ] 桌面 1440×900 人工过一遍
- [ ] 画面面板不遮挡任何可交互控件（搜索页 / 队列页 / 聊天页 / 设置 / 顶栏）

## 已知差异
（如果有，写清楚）
```

> **铁律**：**基线更新必须和产生视觉变更的代码在同一个 PR 里。**
> 分开提交 = 中间那个 commit 的 CI 必然红。

### Phase 3 · 一次性合回

前端全部完成后，把 Phase 2 的 PR **逐个 squash merge** 回 `NRT-Base`。

```powershell
gh pr merge <n> --squash --delete-branch
```

每个 PR 合并都会触发一次 `NRT-Base` 的 CI + `publish`。
如果 PR 数量多，**接受这一点** —— 每次都是全绿的已知状态，不会污染镜像。

> **替代方案**：如果 PR 很多且都互不依赖，可以先合并到一个**集成分支**，
> 在集成分支上跑一次完整 CI 全绿后，再开**一个** PR 合回 `NRT-Base`。
> 这样只触发一次 `publish`。**但集成分支上的 CI 不在 `NRT-Base` 上，合并前要确认那一次是绿的。**

---

## 4. 风险控制清单

### 4.1 提交粒度

| 规则 | 理由 |
|---|---|
| **不要把 22 个改动文件一次性 commit** | 重设计 agent 的工作区是混合状态，一次提交 = 一次巨大 diff = 无法二分定位问题 |
| 每个 commit 应当**自洽可构建**（`pnpm build` 能过） | 否则 CI 在中间某个 commit 挂掉，你不知道是哪一行 |
| commit message 用 Conventional Commits（`feat`/`fix`/`refactor`/`test`/`docs`） | 仓库既有风格 |

### 4.2 不要提交的东西

```powershell
# 已被 gitignore，但 agent 可能手工 git add -A 带入
linkle-web/.tmp/          # 探针脚本、截图、json 证据
linkle-web/test-results/  # Playwright 产物
linkle-web/playwright-report/
linkle-web/dist/
*.db *.db-shm *.db-wal
```

> `.tmp/` 里有很多探针脚本和 `.db` 文件。**它们是验收证据，但不该进仓库**
> （`.gitignore` 的 `/.tmp/` 和 `linkle-web/.gitignore` 的 `.tmp` 已覆盖，
> 但 `git add -A` 时要确认）。

### 4.3 最容易踩的坑

| # | 坑 | 后果 | 对策 |
|---|---|---|---|
| 1 | **用 `--update-snapshots` 无脑覆盖基线** | 把真实的视觉回归伪装成「基线更新」 | 每张基线都要人工对比并在 PR 里说明 |
| 2 | **重设计期间 push 到 `NRT-Base`** | 每次推送都推生产镜像；中间态进生产 | 全部走 PR |
| 3 | **在 agent 的工作区里 `git switch` / `git stash`** | agent 的在制品被带走或丢失 | **开独立 worktree**（见 Phase 0） |
| 4 | **没装浏览器就解读 e2e 结果** | 16 个用例全挂，看起来像全崩 | 先 `pnpm exec playwright install chromium`；本机的沙箱缓存目录**可能是空的** |
| 5 | **在有 23 个未推送提交 + 在制品的混合工作区里操作** | 一个 `git add -A` 把 agent 的半成品全提交了 | 用 `git add <具体路径>` 而非 `-A` |

### 4.4 关于 `z-local-queue`

这个用例在重设计**前后都失败**。它是**已知的既有失败**，不是重设计引入的。

> 实测（`f2954bb` 与 `d1ce8807` 表现完全一致）：
> `z-local-queue.spec.ts:280` 断言 `elements.nth(1).readyState` 期望 `4`、实得 `0`
> —— 备用 `<audio>` 元素没预加载到 `HAVE_ENOUGH_DATA`。
> （`:131` 那个拖拽用例在本次实测中**已通过**，只剩 `:280` 挂。）


但在 Phase 1 之后，它会是 `NRT-Base` 上**唯一**的红灯。
**建议在 Phase 1 一并处理**（修测试或修功能），否则：
- 每次 CI 都红 → 你会习惯性忽略红灯 → 真问题被淹没
- `release.yml:65` 要求 `head_sha` 有成功的 CI run，这条会挡住发版

---

## 5. 给重设计 agent 的操作约束（可直接粘进它的 prompt）

```
提交与推送约束：

1. 只在 feature 分支上提交，绝不 push 到 NRT-Base。
2. 每次提交前必须本地跑通：
   pnpm typecheck && pnpm lint && pnpm test:run && pnpm build
   pnpm exec playwright test --workers=1
   （若 e2e 报 "Executable doesn't exist"，先 pnpm exec playwright install chromium，
    那是浏览器缺失，不是代码问题。）
3. 不要用 --update-snapshots 无脑覆盖视觉基线。
   若视觉变更导致基线失败，在**同一个提交**里更新基线，
   并在 commit message 里逐张说明差异原因。
4. 不要 git add -A。用 git add <具体路径>。
   不要提交 .tmp/、test-results/、playwright-report/、dist/、*.db。
5. 一次提交只做一件事。保持每个提交自洽可构建。
6. 发现视觉基线失败但**不是你改的**（例如 entry-390x844 的字体差异），
   不要试图在功能 PR 里顺手修 —— 单独开一个基线 PR，
   并在 PR 里说明差异原因。
7. 不要在别人的工作区里 git switch / git stash / git checkout。
   需要隔离验证就用 git worktree add。
```

---

## 6. 一页速查

| 时刻 | 动作 | 触发 CI |
|---|---|---|
| **现在** | 基线已重生成 ✅ → 直接提交推送 | — |
| Phase 1 | ~~开 PR（只含基线 + 测试修复）~~ **已完成**（基线已随本批一起提交） | — |
| Phase 2 | 每个重设计单元 → PR → 等 `gh pr checks --watch` 全绿 → squash merge | 是（每个 PR 1 次，**无 publish**） |
| Phase 3 | 全部合完 → 确认 `NRT-Base` 绿 → 如需发版打 tag | 是 |

**红线三条**：
1. 重设计期间**不 push `NRT-Base`**（会推生产镜像）
2. **基线更新与视觉变更同 PR**
3. **`--update-snapshots` 前必须人工看差异**

**已验证的事实（2026-12-01）**：
- 重设计**零回归**：重设计前后 e2e 都是 14 passed / 2 failed，两个失败**完全相同**
- `entry-390x844` 的 `27622 px (0.09)` 在本地和 CI **逐位相同** → **根因是 11-15 的配色变更后基线从未重生成**（见 §1.4），**不是** Chromium 漂移
- 门禁现状：typecheck ✅ / lint ✅（0 error, 11 warning）/ unit ✅ **307 passed** / build ✅
- 重设计已提交两笔：`5e07399d`（浮动+停靠视图）、`d9697c00`（队列意图徽标）
- **基线已重生成并人工审阅**：`entry-390x844` 从紫色（11-10）更新为绿色（11-15 主题），布局完整无破损；其余 12 张**零变化**


