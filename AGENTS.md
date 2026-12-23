# AGENTS.md

给在这个仓库里干活的 AI/新人看的。记录的是**踩过的坑和这个 fork 的固定做法**，不是通用 Misskey 文档。
通用文档见 `README.md`、`CONTRIBUTING.md`、`CONTRIBUTING.Sharkey.md`。

- **commit message 用英文写，遵循 Conventional Commits 格式，并在前面加一个 emoji**，例如 `🐛 fix: ...`、`✨ feat: ...`、`🔧 chore: ...`。
- **每完成一个功能，都把这次得到的教训和固定做法补进这个文件。**
- `stpv-` 前缀的东西是本实例（Stelpolva）自己的定制，不是上游 Sharkey 的。
- **所有持久的、需要保证唯一性的名字都要加 `stpv` 前缀** —— Redis 键与缓存名、数据库表名、
  迁移里的索引/约束名、接口路径、i18n 键。这样不会和上游撞名，fork 出问题时也能无痛回归上游。
- 本站定制的前端页面在 `packages/frontend/src/pages/stpv/`，接口在
  `packages/backend/src/server/api/endpoints/stpv/`，文案在 `stpv-locales/`。

---

## 1. 开发环境

用 `devenv`。它负责起 PostgreSQL、Redis，并生成 `.config/default.yml`。

```bash
devenv up --no-tui     # 起 PG + Redis（长期跑，别设超时）
pnpm start             # 起后端（会自己 check:connect）
pnpm migrate           # 跑数据库迁移
```

**不要用 `pnpm dev` 排障。** 它的流程是「先 `clean` → 全量 `build` → 开 watch」，出问题时很难分清是构建坏了还是 watch 坏了。
先用 `pnpm build` + `pnpm start` 确认是好的，再考虑 watch 模式。

**截至 2026-12，`pnpm dev` 的 watch 重建不可靠**：改完前端后 `built/_frontend_vite_` 的 manifest/chunk
可能不会更新。前端改动请走本文件第 2 节的完整构建流程并重启 `pnpm start`。

**`devenv up` 必须常驻，不要给它加超时。** 它被 kill 掉的话 PG/Redis 会一起停，站点立刻 500
（日志最后一行是 `database system is shut down`）。

**Redis 端口在 `devenv.nix` 里钉死为 6379。** 后端配置里写的就是 6379；不钉死的话 devenv 在
端口被占时会自己换到 6380，后端就 `ECONNREFUSED` 起不来。改这个要两边一起改。

---

## 2. 构建

```bash
pnpm build        # 正规入口：build-pre（含 locales）→ 各包 build → build-assets
pnpm build-assets # 单独跑 build-assets
```

`pnpm build` 的顺序是对的，能用就用它。**只重建单个包时顺序要自己保证**：

```
改 yml           → pnpm --filter locales build
改 backend       → pnpm --filter backend build → node ./scripts/build-assets.mjs
改 frontend      → pnpm --filter frontend build → node ./scripts/build-assets.mjs
```

两个容易漏的点：

1. **`build-assets.mjs` 很容易忘。** 忘了的话 `built/server/web/boot.js` 还是旧的，
   页面会白屏并报 `LANGS_VERSION is not defined`。
2. **只改前端、只重建前端、不重启后端 = 页面还是老代码。** 后端在启动时把 vite 的清单读进
   内存了，chunk 文件名虽然带内容哈希，但入口用的还是旧清单。**任何前端改动都要重启 `pnpm start`。**

### Dockerfile 的层数

`Dockerfile` 使用 `# syntax = docker/dockerfile:1.20`，依赖 `COPY --parents` 把运行时文件合并成
少数几个 `COPY` 层。新增运行时要拷贝的文件时，加进对应的 `COPY --parents` 列表里，不要再写单独的
`COPY --from=build`（每一条都会在最终镜像里多一层）。`/runtime` 只是 build stage 里用来给前端
assets 换个目标路径的中转目录。CI 的 `cache-to` 仍是 `type=gha,mode=max`。

---

## 3. 数据库与实体

### `note` 表没有 `createdAt` 列

时间戳完全由 `id` 承担。想按时间过滤/排序，用 `id` 区间（半开区间 `[start, end)`），
用 `IdService.gen(ms)` 造边界、`IdService.parse(id).date` 解出时间：

```ts
const startId = idService.gen(startMs);
// WHERE "userId" = $1 AND "id" >= $2 AND "id" < $3
```

`note` 上有 `(userId, id DESC)` 索引，这种查询是走索引的。

**注意**：API 返回里的 `note.createdAt` 是 `NoteEntityService` 现算的，不是列。
不要以为表里有这个字段，写下 `n."createdAt"` 会直接报 `column n.createdAt does not exist`。

按天/按小时这种分组，Postgres 侧没有函数能从 id 还原时间，只能在应用层 `IdService.parse()` 后分桶。

### 新增一个 service 要注册在 `CoreModule.ts` 的**四处**

`packages/backend/src/core/CoreModule.ts` 里有四份几乎重复的清单（不同的启动入口用）。
新增 service 必须四处都加，漏一处的话某些启动路径会注入失败。这是 Misskey 的既有写法，不是 bug。

### 新增实体（表）要动五个文件

`postgres.ts`（entities 数组）、`models/_.ts`（import/export/Repository 类型）、
`models/RepositoryModule.ts`（provider + `repositoryProviders`）、`di-symbols.ts`（DI token）、
以及一个 `migration/`。**不需要建表就别开这个头**，见第 5 节的缓存方案。

---

## 4. 迁移

**手写 SQL 是可以的**，`stpvAddPgroonga` 那种就是手写的，索引名也用可读的
（`IDX_stpv_pgroonga_user_name`）而不是 TypeORM 的哈希名。

**不要直接跑 `pnpm migrate:generate`。** 它拿数据库现状和实体做差，而这个库里有一批实体看不到的
历史差异（手工加的 pgroonga 索引、改过名的枚举等），生成出来会把别人的手工索引写进 `DROP INDEX`。

要确认手写的迁移和实体一致，跑：

```bash
cd packages/backend && pnpm typeorm schema:log -d ormconfig.js
```

它只打印「如果同步会执行什么」，不执行任何东西。输出里如果只剩索引/外键**名字**不同，就是一致的。
（`typeorm` 的 CLI 需要在 `devenv shell` 里跑，否则 `re2` 的原生模块加载会失败。）

**文件名里的时间戳必须是真实创建时间**（`Date.now()` 量级），并且要大于现有所有迁移，因为它决定执行顺序。

---

## 5. 缓存与 Redis

这个仓库有两套东西，别混：

| 东西 | 行为 | 什么时候用 |
|---|---|---|
| `createQuantumKVCache`（例如 `CacheService` 里的 `stpvRemoteUserDecorationsCache`） | **内存**缓存 + Redis 广播失效。重启就没了，靠 `fetcher` 重新取 | 数据能从别处重新取到（HTTP / DB） |
| `createRedisKVCache`（`UrlPreviewService`、`SponsorsService` 里的用法） | 真的写进 Redis，带 TTL，跨进程共享 | 算一次存起来、之后直接读的东西 |

```ts
// 自己服务里建自己的缓存，不要都塞进 CacheService
this.cache = cacheManagementService.createRedisKVCache<T>('someName', {
	lifetime: 1000 * 60 * 60 * 24 * 7,       // 7 天
	memoryCacheLifetime: 1000 * 60 * 10,    // 进程内存里 10 分钟
	fetcher: () => { throw new Error('this cache should never fetch'); },
	toRedisConverter: (v) => JSON.stringify(v),
	fromRedisConverter: (v) => JSON.parse(v),
});
```

**`lifetime` 不要超过 24.8 天（`2^31` 毫秒）。** 现在这条路径上只会把它除以 1000 当 Redis 的 `EX`，
不会溢出；但仓库里所有地方用的都是一周以内，一旦有人把 lifetime 接到 `setTimeout` 之类的计时器上，
超 `2^31` 会立刻溢出成立即过期。想存更久就换个思路，别调大这个数。

Redis 键会被客户端自动加上 `host:port:` 前缀，用 `redis-cli --scan` 找的时候记得带。

「不太重要的东西」优先放 Redis，不要为它开表 + 迁移。

---

## 6. API 端点

### 返回值类型写在 `meta.res` 里，写全

写成 `type: 'object'` 而不写 `properties` 的话，生成器会给前端吐出 `Record<string, never>`，
等于没有类型。要逐字段写，嵌套结构和 `nullable: true` 都要写出来。参考
`server/api/endpoints/stpv/reactions-stat.ts`。

### 前端类型来自自动生成，不要手抄

```bash
pnpm run build-misskey-js-with-types
```

会重新生成 `packages/misskey-js/src/autogen/{types,entities,endpoint}.ts` 和
`packages/misskey-js/etc/misskey-js.api.md`，这些是**已提交的生成产物**，改了接口就要一起提交。
这个命令同样要在 `devenv shell` 里跑，否则外部 Node 版本可能和 `re2` 原生模块不匹配而报错。

前端这么用：

```ts
import * as Misskey from 'misskey-js';

type Res = Misskey.entities.SomeEndpointResponse;
const res = await misskeyApi('some/endpoint', { ... });  // 类型自动推断
```

不要新建 `*.types.ts` 手抄一份接口类型，会和后端漂移。

### 错误码判断

```ts
} catch (err: any) {
	if (err?.code === 'SOME_ERROR_CODE') { ... }
```

见 `preferences.ts`、`admin-lookup.ts`。不要自造 `isApiErrorCode()` 之类的辅助函数。

### 新增端点要注册

- `packages/backend/src/server/api/endpoint-list.ts`（不注册 = 接口不存在）
- 需要登录的前端页面还要在 `packages/frontend/src/router.definition.ts` 加路由

---

## 7. 后台任务

`backgroundTask` 队列上加一种任务，三处：

1. `queue/types.ts`：定义任务结构 + 加进 `BackgroundTaskJobData` 联合类型
2. `queue/processors/BackgroundTaskProcessorService.ts`：加分支 + `processXxx()` 方法
3. `core/QueueService.ts`：加 `createXxxJob()`

入队用 `createBackgroundTask(data, jobId)` 的第二个参数做去重，防止同一件事排队排很多次。

---

## 8. 文案（i18n）

- 本站定制的文案在 `stpv-locales/{zh-CN,en-US}.yml`，键名以 `stpv` 开头
- 改完必须跑 `pnpm --filter locales build`，它会重新生成 `locales/index.d.ts`
- 带参数的键用 `i18n.tsx.xxx({ ... })`，不带的用 `i18n.ts.xxx`
- 不要在**后端**返回拼好的自然语言，后端只给数据，文案在前端用 i18n 拼（否则其它语言的用户会收到中文）

---

## 9. 不要做的事

- **前端类型检查统一走 `pnpm --filter frontend typecheck:vue`（tsrs + vize）**，不要用 `vue-tsc`。
  全仓类型检查已经清零，CI 也会检查所有包；如果只想查单个文件，可以用 `vue-tsc`，但别把它当仓库的验证入口。
- **不要改 `packages/frontend/tsconfig.json`**。`packages/frontend/scripts/vue.ts` 会在构建时热替换它，
  改了也会被覆盖，而且会让人误以为改动生效了。
- **不要 `rg` / `grep` `/nix/store`**，那个目录极大。
- `.pi/`（agent 工作目录）已在 `.gitignore` 里，不要提交。

---

## 10. 验证改动

后端接口可以直接 curl，比开浏览器快：

```bash
curl -s -X POST http://127.0.0.1:3000/api/some/endpoint \
	-H 'Content-Type: application/json' \
	-H "Authorization: Bearer $TOKEN" \
	-d '{"foo":1}'
```

前端页面用 `agent_browser` 打开 `http://localhost:3000/...` 验证。注意 Misskey 的滚动容器是
`._pageContainer` 而不是 `window`，`window.scrollTo` 没用。

测试 tsconfig 的固定做法：不要覆盖基础配置的 `types`（否则会丢 jest / vite 全局类型），测试包要显式把需要的类型加进去；
前端测试不要改回 `NodeNext`，继承 `tsconfig.vue.json` 的 Bundler 解析；`backend/test/tsconfig.json` 要设置
`rootDir: "../"` 才能包含 `src`；Storybook 的 tsconfig 在 `packages/frontend/.storybook/tsconfig.json`。

### GitHub Actions 类型检查 CI

`.github/workflows/check.yml` 在 push / PR 到 `stelpolva` 时跑全仓类型检查。workspace 包的
`types` 指向 `built/`，所以先用 `pnpm --filter frontend build:pre` 和
`pnpm --filter megalodon build` 构建依赖，再执行根 tsconfig 的 `tsrs --noEmit` 和
`pnpm -r --no-bail --filter '!misskey-js-type-generator' typecheck`
（`misskey-js-type-generator` 的 autogen 检查依赖生成产物，因此排除）。
CI 使用 `.node-version` 里的 Node 22（`re2` 原生模块不能加载到其他 Node ABI 上）。

GitHub Actions 的版本必须查 GitHub 最新 release / `action.yml`，不要凭记忆写。当前使用大版本标签：
`actions/checkout@v7`、`pnpm/action-setup@v6`、`actions/setup-node@v7`。

---

## 11. 前端与实现习惯（教训记录）

- 前端页面优先用 `PageWithHeader` + `<div class="_spacer" style="--MI_SPACER-w: ...;">`，不要手写
  `MkStickyContainer` / `MkPageHeader` / `MkSpacer` 这一套。
- 优先使用 Misskey 标准组件（`FormSection`、`FormSplit`、`MkInput`、`MkSelect`、`MkInfo`、`MkButton`、
  `MkNotes` 等）和全局布局类（`_gaps_m`、`_gaps_s` 等），不要手写主题 CSS 变量；正确使用组件会自动适配主题。
- `MkInfo` 里直接放内容，不要再包一层 `<p>`。
- 注释一律用英文。
- 不要过度设计前端异步：轻量 count 请求直接 watch 调用赋值即可，不要无必要地加 debounce、
  `AbortController`、requestId 竞态控制。
- 给 service 加成员函数要克制，尽量少加函数以免混淆上游与 fork；参数用命名参数对象。
  能用统一入口就用统一入口，例如 `NoteDeleteService.stpvBulkAction({ user, sinceDate, untilDate, action, dryRun })`。
- 批量/重数据库操作不要在 HTTP 请求里同步循环；走 `backgroundTask`。本 fork 的批量帖子操作统一任务
  `stpv-bulk-notes`（`action: 'makePrivate' | 'delete'`, `dryRun`），接口是
  `stpv/bulk-notes/count`、`stpv/bulk-notes/make-private`、`stpv/bulk-notes/delete`。
- `notes/make-private` 是从 Firefish 继承的单条接口，保持不变，不要修改。
- 危险操作要求用户输入的确认短语用固定英文字符串（如 `make private` / `delete`），不走 i18n。
