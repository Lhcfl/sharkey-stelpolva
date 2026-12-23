# 后端固定做法与排查

## 数据库与迁移

- 迁移文件在 `packages/backend/migration/`，文件名 `<真实 Date.now() 毫秒时间戳>-<kebab-case 描述>.js`，时间戳必须大于目录中所有现有迁移（决定执行顺序）。参考手写迁移 `packages/backend/migration/1798005050025-stpv-add-note-cascade-indexes.js`。
- 每个迁移导出类似 `export class StpvAddNoteCascadeIndexes1798005050025 { name = '...'; async up(queryRunner) { ... } async down(queryRunner) { ... } }` 的类；手写 SQL 可以，新建索引用可读的 `IDX_stpv_...` 名称。并发索引可参考上面的迁移与 `packages/backend/migration/js/migration-config.js`。
- **不要直接跑 `pnpm migrate:generate`**：数据库里有实体看不到的历史差异（手工 pgroonga 索引、改过名的枚举等），生成结果会包含危险的 `DROP INDEX`。
- 验证迁移与实体一致：在 `devenv shell` 里 `cd packages/backend && pnpm typeorm schema:log -d ormconfig.js`（只打印差异，不执行）。如果只剩索引/外键名字不同，说明实体一致。根目录 `pnpm migrate` 执行迁移（依赖 `packages/backend/built/config.js`，首次需先 build）。
- `note` 表**没有 `createdAt` 列**：时间由 `id` 承担；按时间过滤/排序用 IdService 生成边界走半开区间 `[startId, endId)`（`IdService.gen(ms)` / `IdService.parse(id).date`）。按天/小时分组只能在应用层解析 `id`；`note` 有 `(userId, id DESC)` 索引。API 返回的 `note.createdAt` 是 `NoteEntityService` 现算的；不要写 `n."createdAt"`。参考 `packages/backend/src/core/YearReviewService.ts`、`packages/backend/src/core/NoteDeleteService.ts`。

## 新增实体（表）

需要改动/新增（不需要建表就不要开这个头，优先用 Redis 缓存）：

1. `packages/backend/src/models/<Entity>.ts`：TypeORM 实体
2. `packages/backend/src/postgres.ts`：`entities` 数组
3. `packages/backend/src/models/_.ts`：import/export 与 Repository 类型
4. `packages/backend/src/models/RepositoryModule.ts`：provider 与 `repositoryProviders`
5. `packages/backend/src/di-symbols.ts`：DI token
6. `packages/backend/migration/`：对应迁移

## 新增 Service / CoreModule

`packages/backend/src/core/CoreModule.ts` 目前只有一个 `@Module`；新增 core service 时按相邻服务（最稳妥是完整对照 `YearReviewService`）修改：

1. 文件顶部 import 服务类
2. 声明字符串 token 别名：`const $XxxService: Provider = { provide: 'XxxService', useExisting: XxxService };`（用于字符串注入/循环依赖）
3. 加进 `providers` 数组（直接类和 `$XxxService` 别名各一项）
4. 加进 `exports` 数组（直接类和 `$XxxService` 别名各一项）

自检：`rg -n 'XxxService' packages/backend/src/core/CoreModule.ts` 通常应看到 6 行（import、别名声明、providers 两行、exports 两行）。如果某个非 core 服务只按类注入，按同类现有写法处理；core 服务通常保留别名。给 service 加公共方法要克制，优先复用统一入口（例如 `NoteDeleteService.stpvBulkAction({ user, sinceDate, untilDate, action, dryRun })`），避免 fork 与上游漂移。

## 缓存（`packages/backend/src/global/CacheManagementService.ts`）

| API | 存储与同步 | 回源 / 适用场景 |
|---|---|---|
| `createQuantumKVCache(name, opts)` | 只存在**进程内存**，带 `lifetime`；`set`/`delete` 通过 `InternalEventService`（Redis 广播）通知其他进程失效，不持久化到 Redis | 必须提供 `fetcher`（以及可选 `optionalFetcher`/`bulkFetcher`）。`get`/`getMaybe` 只读内存（`get` 缺失会抛 `KeyNotFoundError`），`fetch`/`fetchMaybe`/`fetchMany` 缺失时回源。适合实体/关系缓存，实现见 `packages/backend/src/misc/QuantumKVCache.ts`，例：`CacheService` 的 `stpvRemoteUserDecorationsCache`。 |
| `createRedisKVCache(name, opts)` | **两层缓存**：进程内 `MemoryKVCache`（TTL 为 `min(lifetime, memoryCacheLifetime)`）+ Redis 键 `kvcache:<name>:<key>`（TTL 为 `lifetime`） | 适合跨进程共享的结果缓存。`get(key)` 先内存再 Redis；`set(key, value, lifetime?)` 同时写两层；`fetch(key)` 先 `get`，缺失时调用 `fetcher` 再 `set`；`refresh(key)` 直接 `fetcher`+`set`；`delete(key)` 删两层；`clear()` 只清进程内存（不动 Redis）。如果只用显式 `get`/`set`，可让 `fetcher` 抛错。例：`packages/backend/src/core/YearReviewService.ts`、`packages/backend/src/server/web/UrlPreviewService.ts`。 |

调用示例（名称必须带 `stpv` 前缀）：

```ts
this.cache = cacheManagementService.createRedisKVCache<StpvCacheEntry>('stpvFooCache', {
	lifetime: 1000 * 60 * 60 * 24,     // Redis/总 TTL
	memoryCacheLifetime: 1000 * 60 * 10, // 进程内存 TTL
	fetcher: async (key) => { throw new Error('use explicit get/set'); },
	toRedisConverter: (v) => JSON.stringify(v),
	fromRedisConverter: (v) => JSON.parse(v),
});
await this.cache.set(key, value);
const value = await this.cache.get(key); // 缺失返回 undefined
await this.cache.delete(key);
```

- `lifetime` 不要超过 24.8 天（`2^31` 毫秒）；想存更久换个方案。
- Redis 键前缀由 `packages/backend/src/config.ts` 的 `convertRedisOptions` 配置给 **ioredis**：`keyPrefix: \`${options.prefix ?? host}:\``。RedisKVCache 实际写入键形如 `<prefix>:kvcache:<name>:<key>`；`redis-cli --scan` 直连 Redis，不经过 ioredis，所以 pattern 要包含前缀，例如 `redis-cli --scan --pattern '*:kvcache:stpvFooCache:*'`。
- BullMQ 作业队列在 `packages/backend/src/queue/const.ts` 中特意设 `keyPrefix: undefined`，使用自己的 `prefix`（如 `queue:backgroundTask`），不走上面的 ioredis `keyPrefix`。

## API 端点

- 返回类型写在 `meta.res` 里，并且逐字段写全（type、optional、nullable、嵌套 properties）；只写 `type: 'object'` 会让生成器吐出 `Record<string, never>`。最小示例：

```ts
export const meta = {
	tags: ['stpv'],
	requireCredential: true,
	kind: 'read:account',
	res: {
		type: 'array',
		optional: false,
		nullable: false,
		items: {
			type: 'object',
			optional: false,
			nullable: false,
			properties: {
				reaction: { type: 'string', optional: false, nullable: false },
				count: { type: 'number', optional: false, nullable: false },
			},
		},
	},
	errors: { /* 错误定义 */ },
} as const;
```

  完整参考 `packages/backend/src/server/api/endpoints/stpv/reactions-stat.ts`、`stpv/bulk-notes/count.ts`。
- 改了 API 类型后运行 `pnpm run build-misskey-js-with-types` 重新生成 `packages/misskey-js/src/autogen/{types,entities,endpoint}.ts` 和 `packages/misskey-js/etc/misskey-js.api.md`（这些是已提交的生成产物，要一起提交；命令需在 `devenv shell` 里跑）。前端用 `Misskey.entities.*` 推断类型，不要手抄 `*.types.ts`。
- 新端点注册到 `packages/backend/src/server/api/endpoint-list.ts`；需要登录页面的前端路由注册到 `packages/frontend/src/router.definition.ts`。
- 前端错误码判断直接写 `catch (err: any) { if (err?.code === 'XXX') { ... } }`，参考 `packages/frontend/src/pages/settings/preferences.vue`、`packages/frontend/src/utility/admin-lookup.ts`；不要自造 `isApiErrorCode()`。
- `packages/backend/src/server/api/endpoints/notes/make-private.ts` 是继承自 Firefish 的单条接口：保持路径、参数与行为不变以兼容已有客户端；批量走 `stpv/bulk-notes/make-private|delete|count`。
- 危险操作的固定确认短语（`make private` / `delete`）只是前端 UI 门禁，写在 `packages/frontend/src/pages/stpv/bulk-notes.vue`，不走 i18n，也不传给后端；后端端点仍需自己做认证、限流、范围/数量校验。普通文案用 i18n，见 `docs/agents/frontend.md`。

## 后台任务

新增一种 `backgroundTask` 需要三处：

1. `packages/backend/src/queue/types.ts`：任务类型定义并加入 `BackgroundTaskJobData` 联合类型
2. `packages/backend/src/queue/processors/BackgroundTaskProcessorService.ts`：`process()` 分支 + `processXxx()` 方法
3. `packages/backend/src/core/QueueService.ts`：`createXxxJob()` 方法

入队统一走 `createBackgroundTask(data, duplication?)`（内部使用 BullMQ `deduplication`，键为 `${data.type}_${duplication}`）。当前仓库不传 `ttl`：**只在任务处于 waiting/active/delayed 等未结束状态时去重；任务完成、失败、被清理/移除后同一 jobId 可以再次入队**（BullMQ 还会在 `set({ ttl })` 时按 TTL 延长去重，仓库目前没用）。参考 `createStpvBulkNotesJob`、`createYearReviewJob`。

- 重操作/批量写操作不要在 HTTP 请求里同步循环；走 `backgroundTask`。只读的 count/dryRun 聚合查询可以同步返回（例如 `stpv/bulk-notes/count`，以及 `stpv/bulk-notes/delete|make-private` 入队前的 count 校验），但真正的批量循环在 worker 里执行并加延迟/限流。
- 本地排查队列：管理员页面 `http://localhost:3000/admin/job-queue`（`packages/frontend/src/pages/admin/job-queue.vue`）可看各队列统计、按状态查看任务、任务日志/错误、promote/retry/remove；对应 API 在 `packages/backend/src/server/api/endpoints/admin/queue/`（`admin/queue/jobs`、`show-job`、`retry-job`、`remove-job` 等）。后台进程的 `queue` / `background-task` 日志输出在 `pnpm start` 终端（`QueueLoggerService`）。
