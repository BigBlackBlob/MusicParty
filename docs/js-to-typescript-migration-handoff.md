# JS → TypeScript 迁移交接文档

**盘点日期**：2026-11-29
**盘点范围**：`linkle-web/src/`（全部 `.js` 文件）
**基准文档**：`docs/go-first-frontend.md`
**基线提交**：`8a2d3c94`（分支 `NRT-Base`）
**性质**：交接文档。本轮盘点**未修改任何产品代码**，只有审计与数据采集。

---

## 0. 给接手 agent 的一句话

`linkle-web/src` 还剩 **51 个 `.js` 文件**（22 个业务 + 29 个测试）。其中 **11 个业务文件被 TypeScript
代码导入**，导致类型在边界处 **100% 退化为 `any`**（已实测验证，非推测）。

**最高优先级不是迁移本身，而是先修两个护栏漏洞**——它们正在被我们的迁移工作掏空：
1. `importCycles.test.js` 的解析器不认 `.ts`，只覆盖了 **45% 的导入图**。
2. `useSearchLogic.js` 里有指向已不存在的 `.js` 文件的导入。

---

## 1. 现状数据

### 1.1 存量统计

| 指标 | 数值 |
|---|---|
| JS 文件总数 | 51 |
| ├ 业务代码 | 22（2,052 行） |
| └ 测试代码 | 29（1,882 行） |
| **被 TS 代码导入的业务 JS** | **11 个文件，422 行** |
| 仅被 JS 引用的孤岛文件 | 11 个文件 |
| Vue 文件总数 | 59 |
| ├ `<script setup lang="ts">` | **13（22%）** |
| └ 仍是 JS | 46（9,357 行） |

### 1.2 根因

`linkle-web/tsconfig.app.json` 与 `tsconfig.vitest.json` 都是：

```json
"allowJs": true,
"checkJs": false
```

JS 文件虽被 `include` 收录，但**完全不参与类型检查**。因此任何 TS 文件导入 JS 模块时，
该模块的所有导出在 TS 侧一律是 `any`。

### 1.3 实测证据（务必先理解这条）

盘点时构造了探针文件，用 `never[]` 作为赋值目标：

```ts
export const probe: never[] = [
  buildQueueReorderPayload, getSongExternalUrl, useToast, useQueueSelection,
  useShortcuts, parseId3v2Tags, safeJsonStorage, useVirtualQueue,
  bindPlaylistSort, extractErrorMessage, shouldForceSocketReconnect,
]
```

若导入是有类型的，TS 会报「不可赋给 `never`」。实测结果：**11 个导入全部报
`Type 'any' is not assignable to type 'never'`**，即 11/11 全部退化为 `any`。

接手 agent 可以用同样方式复验。**不要**因为「文件里有 JSDoc 注释」就以为它有类型——
`checkJs: false` 意味着注释不产生任何检查效力。

---

## 2. P0：类型断裂已进入核心业务路径

以下 11 个文件被 TS 代码导入。按「影响面 × 修复成本」排序即为建议迁移顺序。

| # | 文件 | 行数 | `checkJs` 错误 | 被 TS 导入方 |
|---|---|---|---|---|
| 1 | `utils/queueReorder.js` | 73 | 14 | `roomCommandStore.ts`、`QueueTabPane.vue`（TS） |
| 2 | `utils/safeJsonStorage.js` | 41 | 12 | `stores/user.ts` |
| 3 | `utils/id3Tags.js` | 43 | 12 | `composables/useLocalUpload.ts` |
| 4 | `composables/useQueueSelection.js` | 67 | 7 | `QueueTabPane.vue`（TS） |
| 5 | `composables/useVirtualQueue.js` | 36 | 6 | `QueueTabPane.vue`（TS） |
| 6 | `utils/likedSongs.js` | 32 | 5 | `LikedTabPane.vue`、`PlaylistsTabPane.vue`（均 TS） |
| 7 | `composables/useToast.js` | 20 | 4 | `roomCommandStore.ts`、`socketHandler.ts` |
| 8 | `domains/playlists/playlistSort.js` | 28 | 2 | `PlaylistsTabPane.vue`（TS） |
| 9 | `composables/useShortcuts.js` | 61 | 3 | `SoundCloudPlayerAdapter.test.ts` |
| 10 | `utils/errors.js` | 11 | 1 | `composables/useLocalUpload.ts` |
| 11 | `utils/socketHealth.js` | 10 | 1 | `roomRealtimeCoordinator.ts` |

11 个文件合计 **422 行**。

### 2.1 最危险的一处：队列重排

`utils/queueReorder.js` 同时被**两个 TS 文件**消费，且类型断裂直接流向有类型的 API：

**断点 A** — `domains/realtime/roomCommandStore.ts:507`
```ts
queue.value = applyQueueReorder(queue.value, { ...payload, queueId: queueId ?? null, targetQueueId: targetQueueId ?? null })
```
`applyQueueReorder` 返回 `any`，直接赋给 `QueueItem[]`。**编译器不会检查它是否真的返回 `QueueItem[]`。**

**断点 B** — `components/modules/queue-playlists/QueueTabPane.vue:182-191`
```ts
const payload = buildQueueReorderPayloadFromDom(evt)
  || (isQueueReorderSourceCurrent(queue.value, evt)
    ? buildQueueReorderPayload(queue.value, evt.oldIndex, evt.newIndex)
    : null)
...
commands.reorderQueue(payload.oldIndex, payload.newIndex, payload.queueId, ...)
```
`payload` 是 `any`，`payload.oldIndex` / `payload.newIndex` / `payload.queueId` 全部无检查地流入
**有类型签名的** `reorderQueue(oldIndex: number, newIndex: number, queueId?: string | null, ...)`。
拖拽排序是房间核心交互。

### 2.2 其余 P0 的具体风险

| 文件 | 风险 |
|---|---|
| `utils/safeJsonStorage.js` | `read(key, fallback, { validate })` 的 `validate` 回调无类型 → 用户数据校验形同虚设 |
| `utils/id3Tags.js` | `parseId3v2Tags` 返回 `any` → 本地音频上传的标签解析结果无类型 |
| `utils/socketHealth.js` | 心跳超时判定入参全 `any` → `lastPongAt`/`staleAfterMs` 传错类型不会被发现（断线重连路径） |
| `utils/likedSongs.js` | `createLikedSongsText(songs)` 的 `songs` 无类型 → 导出点赞歌单文本 |
| `domains/playlists/playlistSort.js` | 歌单拖拽排序绑定 |
| `composables/useToast.js` | 只是 `stores/toast.ts` 的薄适配层；`show(options)` 的 `options` 无类型 |
| `composables/useVirtualQueue.js` | 虚拟队列切片，返回值全 `any` |
| `composables/useQueueSelection.js` | 队列多选状态，`selectedQueueIds` 集合元素类型丢失 |
| `utils/errors.js` | `extractErrorMessage(error)` 的 `error` 无类型 → 错误信息提取 |
| `composables/useShortcuts.js` | 键盘快捷键；`actions` 回调无类型 |

---

## 3. P1：结构性隐患（必须先修，优先级高于迁移）

### 3.1 ⚠️ `importCycles.test.js` 已对 TypeScript 失明

这是**本轮盘点最重要的发现**。

`src/importCycles.test.js` 的文件收集与解析只认 `.js` 和 `.vue`：

```20:22:linkle-web/src/importCycles.test.js
    if (!/\.(js|vue)$/.test(entry) || entry.endsWith('.test.js')) return [];
    return [path];
```

```27:30:linkle-web/src/importCycles.test.js
function resolveImport(fromFile, specifier) {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), specifier);
  const candidates = extname(base)
    ? [base]
    : [`${base}.js`, `${base}.vue`, resolve(base, 'index.js')];
```

实测数据（盘点时用脚本统计）：

| 指标 | 数值 |
|---|---|
| 相对导入语句总数 | 364 |
| 该测试能解析的边 | **108** |
| `.ts` 感知解析器能解析的边 | 239 |
| **对测试不可见的边** | **131** |
| **不可见的不同 `.ts` 目标** | **36** |

即这个「防循环」护栏目前**只覆盖 45% 的导入图**。

**为什么必须现在修**：我们正在把 JS 迁成 TS，每迁一个文件，这个护栏就瞎掉一块。
目前**实测循环数仍为 0**（用 `.ts` 感知解析器验证过），所以这是**潜在陷阱，不是现存 bug**——
但窗口正在关闭。

**修法**：给 `collectSourceFiles` 加 `\.ts$`，给 `resolveImport` 的候选加 `.ts` 与 `index.ts`。
改完必须验证测试仍然绿（预期是绿的，因为当前 0 循环）。

### 3.2 ⚠️ `useSearchLogic.js` 里有指向已消失文件的导入

```6:8:linkle-web/src/composables/useSearchLogic.js
import { useRoomStore } from '../stores/room.js';
import { usePlatforms } from './usePlatforms.js';
import { useExternalPlaylist, parseNeteasePlaylistId } from './useExternalPlaylist.js';
```

**这三条全部是失效引用**——目标文件实际都已是 `.ts`：

| 导入写法 | 实际文件 | 状态 |
|---|---|---|
| `'../stores/room.js'` | `stores/room.ts` | ❌ 失效 |
| `'./usePlatforms.js'` | `composables/usePlatforms.ts` | ❌ 失效 |
| `'./useExternalPlaylist.js'` | `composables/useExternalPlaylist.ts` | ❌ 失效 |

Vite 会回退解析到 `.ts`，所以 `pnpm build` 仍然成功（已验证）。但：

- 这些边正是 §3.1 里「不可见的边」
- 显式 `.js` 后缀是迁移遗留，**一旦源文件转 `.ts` 就会断链**

**`useSearchLogic.test.js` 里有 4 处同样的失效引用**（`vi.mock` 与 `vi.importActual`）：

```3:3:linkle-web/src/composables/useSearchLogic.test.js
import { useSearchLogic } from './useSearchLogic.js';
```
```22:22:linkle-web/src/composables/useSearchLogic.test.js
vi.mock('./usePlatforms.js', () => ({
```
```30:31:linkle-web/src/composables/useSearchLogic.test.js
vi.mock('./useExternalPlaylist.js', async () => {
  const actual = await vi.importActual('./useExternalPlaylist.js');
```

`vi.mock` 的路径是**按字符串精确匹配**的，改了被 mock 模块的路径就必须同步改 mock 路径，
否则 mock 会静默失效（不会报错，只会不再拦截）——这是最容易踩的坑。

仓库里其他带显式 `.js` 后缀的导入：

| 位置 | 目标 | 处理 |
|---|---|---|
| `stores/user.ts:7` → `../utils/safeJsonStorage.js` | 仍是 `.js` | 迁移 `safeJsonStorage` 时同步去后缀 |
| `composables/useSearchLogic.test.js:3` → `./useSearchLogic.js` | 仍是 `.js` | 迁移时同步去后缀 |
| `utils/safeJsonStorage.test.js:2` → `./safeJsonStorage.js` | 仍是 `.js` | 迁移时同步去后缀 |
| `buildPayload.test.js:2` → `../config/vendorChunks.js` | **真 `.js`**（`config/vendorChunks.js`） | **保持不动** |

规则：**迁移某个文件时，必须同步去掉指向它的显式 `.js` 后缀，包括 `vi.mock` 里的。**

### 3.3 `useToast.js` 存在双路径引入

`composables/useToast.js` 导入 `../stores/toast`（已是 `.ts`），而 `roomCommandStore.ts` /
`socketHandler.ts` 也直接导入 `stores/toast`。同一个 store 有两条引入路径，
迁移 `useToast.js` 时应统一。

---

## 4. P2：JS 孤岛（自洽，低优先级）

这些文件只被其他 JS 文件引用，形成自洽孤岛，不造成类型断裂。

| 文件 | 行数 | `checkJs` 错误 | 消费方 |
|---|---|---|---|
| `i18n/zh.js` | 507 | 0 | `i18n/index.js` |
| `i18n/en.js` | 507 | 0 | `i18n/index.js` |
| `stores/layout.js` | 241 | **45** | 7 个 JS 组件 |
| `composables/useSearchLogic.js` | 208 | 5 | `SearchModal.vue`、`MobileSearchView.vue` |
| `layouts/moduleManifest.js` | 48 | 0 | `LayoutColumn.vue`、`LayoutRenderer.vue` |
| `utils/parser.js` | 35 | 3 | 3 个歌词组件 |
| `utils/selection.js` | 21 | **31** | `SearchModal.vue`、`MobileSearchView.vue` |
| `i18n/index.js` | 15 | 0 | `main.js` |
| `utils/invites.js` | 10 | 2 | **仅自己的测试 → 死代码** |
| `utils/format.js` | 8 | 1 | 2 个 JS 组件 |
| `main.js` | 30 | 3 | 应用入口 |

### 4.1 `utils/invites.js` 是死代码

`getInviteStatus` / `buildInviteUrl` 在全仓库**只有自己的测试引用**，生产代码零引用：

```
src/utils/invites.js:1,9    ← 定义
src/utils/invites.test.js    ← 唯一引用方
```

建议：删除 `utils/invites.js` 与 `utils/invites.test.js`。

### 4.2 孤岛必须整块迁移

`stores/layout.js` 被 7 个 JS `.vue` 组件消费；`useSearchLogic.js` 被 2 个 JS `.vue` 消费。
单独迁一个 JS 文件到 TS，会把它的消费方拖进迁移范围。**因此孤岛要么整块做，要么先别做。**

---

## 5. 建议执行顺序

### 阶段 A：修护栏（零风险，优先）

- [ ] **A1** 修 `src/importCycles.test.js`：支持 `.ts` 文件与 `.ts` 解析候选。
      验证：测试仍绿；用独立脚本确认包含 TS 后循环数仍为 0。
- [ ] **A2** 清理失效的显式 `.js` 后缀（见 §3.2 的完整清单）：
      - `useSearchLogic.js:6-8` → `../stores/room`、`./usePlatforms`、`./useExternalPlaylist`
      - `useSearchLogic.test.js:3` → `./useSearchLogic`，
        以及 `:22` `:30` `:31` 的 `vi.mock` / `vi.importActual` 路径
      - 改完**必须跑 `useSearchLogic.test.js`**，确认 mock 仍然生效（`vi.mock` 路径
        按字符串精确匹配，不匹配时静默失效，不会报错）
- [ ] **A3** 删除 `src/utils/invites.js` 与 `src/utils/invites.test.js`（死代码）。

> A2/A3 会改变导入图，**必须在 A1 之后做**，这样护栏才能验证到改动。

### 阶段 B：P0 类型止血（按 §2 表格顺序）

逐个把 `.js` 转成 `.ts`，每个文件附带：

1. 定义显式类型。优先复用既有契约：
   - `contracts/generated/models` → `Music`、`QueueItem`、`NowPlaying`
   - `contracts/generated/websocket` → `ClientEnvelope` 等
   - `domains/playback/likedSongs` → `LikedSong`
2. **迁移时同步去掉指向它的显式 `.js` 后缀**（见 §3.2）。
3. 同步迁移其测试文件（`queueReorder.test.js`、`id3Tags.test.js`、
   `socketHealth.test.js`、`likedSongs.test.js`、`safeJsonStorage.test.js`）。
4. 该文件的 TS 消费方（如 `roomCommandStore.ts`）会出现**新的类型错误**——这是好事，
   说明类型开始生效了，逐个修掉，不要用 `as any` 绕过。

**顺序建议**（小的先做，快速建立信心）：
```
utils/errors.js (11)  → utils/socketHealth.js (10)  → domains/playlists/playlistSort.js (28)
→ utils/likedSongs.js (32)  → composables/useToast.js (20)
→ composables/useVirtualQueue.js (36)  → utils/safeJsonStorage.js (41)
→ utils/id3Tags.js (43)  → composables/useQueueSelection.js (67)
→ utils/queueReorder.js (73)  ← 放最后，它触及最多消费方
→ composables/useShortcuts.js (61)  ← 消费方全是 JS 组件，可最后处理
```

### 阶段 C：Vue 组件层（可选，工作量大）

46 个 JS `.vue` 组件。`checkJs` 错误数可作优先级参考：

| 组件 | 错误数 |
|---|---|
| `MobileSearchView.vue` | 50 |
| `AppleLyricsPanel.vue` | 50 |
| `SearchModal.vue` | 25 |
| `App.vue` | 20 |
| `NativeAudioPlayerAdapter.vue` | 19 |
| `AdminSettingsPanel.vue` | 18 |
| `MobileQueueView.vue` | 13 |

注意 `App.vue` 是入口，改动影响面最大。

### 阶段 D：孤岛收尾（整块）

- `stores/layout.js` + 7 个消费组件
- `useSearchLogic.js` + `SearchModal.vue` + `MobileSearchView.vue`
- `i18n/*` + `main.js`

---

## 6. 迁移时的硬性约束

1. **不要开全局 `checkJs`**。实测开启后全仓 **483 个错误**，其中 `MobileSearchView.vue` 50、
   `AppleLyricsPanel.vue` 50、`stores/layout.js` 45、`utils/selection.js` 31。
   `checkJs` 只能**逐文件**开启作为迁移验收手段：
   ```powershell
   cd linkle-web
   npx vue-tsc --noEmit -p tsconfig.app.json --checkJs 2>&1 | Select-String "你的文件名"
   ```
   目标文件错误数归零后，再考虑是否保留 `checkJs: true` 于该文件。

2. **不要用 `as any` / `as never` 绕过**。`docs/go-first-frontend.md` 已明确：
   「用 `as never` 或 `as any` 绕过检查等于把漂移藏起来。」

3. **`tsconfig` 三件套要保持**。`pnpm typecheck` 跑三个项目：
   `tsconfig.app.json`（应用，排除测试）、`tsconfig.node.json`（构建配置）、
   `tsconfig.vitest.json`（测试 + 其导入的源码）。
   迁移测试文件时，`tsconfig.vitest.json` 的 `allowJs: true` 依然要保留，
   否则未迁移的 JS 测试文件会立刻报错。

4. **ES2020 目标**。`tsconfig` 的 target 是 ES2020，`Object.hasOwn`（ES2022）不可用。
   需要时用 `Object.prototype.hasOwnProperty.call(obj, key)`。

5. **契约来源唯一**。类型定义优先从 `src/contracts/generated/` 取，
   不要手写重复的 `Music` / `QueueItem` / `NowPlaying`。

6. **不动视觉**。迁移是纯类型重构，不得改变任何 UI 布局或交互。
   参见 `docs/mobile-frontend-agent-guardrails.md`。

---

## 7. 每个文件的验收清单

迁移单个文件后必须全部通过：

```powershell
cd linkle-web
pnpm typecheck          # 三个 tsconfig 全绿
pnpm lint               # 0 error
pnpm test:run           # 测试数只增不减
pnpm build              # 构建成功
```

额外自查：

- [ ] 该文件的 `checkJs` 错误数归零
      （`npx vue-tsc --noEmit -p tsconfig.app.json --checkJs 2>&1 | Select-String "文件名"`）
- [ ] 指向它的显式 `.js` 后缀已清理
- [ ] 其测试文件已一并迁移，且仍被 `tsconfig.vitest.json` 覆盖
- [ ] 消费方（TS 文件）**没有**新增 `as any` / `as never`
- [ ] 消费方因类型生效而报出的新错误已被逐个修掉

**当前基线（交接时）**：

```
Test Files  57 passed (57)
Tests       287 passed (287)
typecheck   ✅ (app + node + vitest)
lint        ✅ 0 error
build       ✅
```

---

## 8. 相关文档

- `docs/go-first-frontend.md` — 架构边界基准（**必读**），含类型检查覆盖范围说明
- `docs/phase1c-frontend-architecture-audit.md` — 前端边界审计，JS 迁移的后续应更新此文档
- `docs/mobile-frontend-agent-guardrails.md` — 移动端 UI 约束（阶段 C 涉及移动组件时必读）
- `docs/phase1d-completion-and-next-steps.md` — 前序阶段完成状态

## 9. 前序提交（迁移工作序列）

```
8a2d3c94  refactor(frontend): migrate the ui store to TypeScript and type-check the tests
4b0190b1  refactor(frontend): migrate the native audio engine to TypeScript
397bcd20  refactor(frontend): remove dead code and write down the lyrics cache boundary
892d6cd5  refactor(playback): move the liked-songs list into Vue Query
```

后续提交建议沿用同一格式：`refactor(frontend): migrate <name> to TypeScript`。
