# 03 · 数据层 / 队列 / 缓存 重写评估

> 范围：`packages/backend/src/models/**`、`migration/**`、`postgres.ts`/`ormconfig.js`、`core/{QueryService,CacheService,QueueService,CollapsedQueueService,SearchService,DriveService,InstanceStatsService}`、`queue/**`、`global/**`、`misc/{id,cache,collapsed-queue}`、`server/FileServerService.ts`。
> 方法：只读静态统计（`wc`/`rg`/`git log`/迁移文件解析）+ 代码阅读。运行期数字（连接数、锁等待、索引命中、真实 QPS）**未验证**。
> 估算口径：L1 400 / L2 150 / L3 60 LOC·人日；净人日 = 毛 × 1.55（+40% 测试、+15% 联调）；数据迁移/一致性验证单列。

## TL;DR

1. **"保留 Postgres schema + 只换访问层"可行，且是唯一不破坏 misskey-js/前端的路径**：80 个 entity、104 张表、749 列、757 个 packed 字段是同一份契约的不同投影。
2. 净人日：**乐观 ~180 / 现实 ~250–270（区间 180–280）**；若连 BullMQ 一起换掉，**+57 → 240–330**；全量重设计 schema 需再加 **+100–200** 且放弃 API 兼容，**不建议**。
3. schema 已近似冻结：`DROP COLUMN` 2024/2025 各 3 次，2026 到 5 月只有 3 个迁移、1 次加列；近 12 个月迁移目录仅 17 个文件变动，近 90 天 0 次。剩下的是加列级增量。
4. 真正的成本在广度而非深度：453 个文件（74.8k LOC）通过 80 个 DI token 直连 repository；`QueryService` 的 15 个 QueryBuilder 组合函数被 78 个文件调用 274 次；没有 eager / subscriber / transformer / soft-delete / 悲观锁 —— TypeORM 用法比预期"干净"。

## 1. 规模与演化速率

| 维度 | 数值 | 证据 |
|---|---|---|
| entity 文件 / `@Entity` | 83 / 80（79 具名表 + `NoteEdit` 无参） | `src/models/*.ts`；`models/NoteEdit.ts` |
| 逻辑表 | **104** = 80 entity + 24 chart（12 图 × hour/day） | `core/chart/entities.ts:26-49`，`charts/entities/notes.ts:30` |
| 物理表（迁移推导） | 120（含 6 条表重命名） | 解析 420 个迁移的 `up()` |
| 孤儿表 | 16（9 业务 + 7 旧 chart；如 `messaging_message`/`user_group*`/`__chart__hashtag`，无迁移 drop） | 迁移 `up()` 中 `DROP TABLE` 仅 6 处 |
| 列 / 索引 / 外键 | 749 `@Column` / 234 `@Index` + 12 `synchronize:false` / 124 `@JoinColumn` | `rg` 统计 |
| 特殊列 | 16 enum、59 PG array、33 jsonb、0 transformer、0 eager；复合主键仅 `LatestNote`（2 列，`models/LatestNote.ts:18,25`），自增主键仅 `UserIp` | `rg` |
| 迁移 | 420 个 `.js`，11,588 LOC，均值 27.6 行；含 DML 的 34 个（8%） | `wc`/解析 |
| 迁移提交 | 413 次；按年 2022:41 / 2023:149 / 2024:99 / 2025:112 / 2026:7；最后一次 2026-05-31 | `git log -- migration` |
| 迁移创建年 | 2019:21 / 2020:54 / 2021:36 / 2022:46 / **2023:124** / 2024:58 / 2025:75 / 2026:3 | 文件名时间戳 |
| up() 累计 DDL | ADD 列 449、DROP COLUMN 215、ALTER COLUMN 501、CREATE INDEX 481、CREATE TABLE 126、DROP TABLE 6 | 解析 |

逐年 DDL 强度（up() 内，能看出"演化→冻结"）：

| 年 | 迁移数 | ADD 列 | DROP COLUMN | ALTER COLUMN | CREATE INDEX |
|---|---|---|---|---|---|
| 2022 | 46 | 123 | 51 | 362 | 20 |
| 2023 | 124 | 122 | 78 | 78 | 47 |
| 2024 | 58 | 43 | **3** | 17 | 22 |
| 2025 | 75 | 44 | **3** | 14 | 33 |
| 2026（至 5 月） | 3 | 1 | 0 | 3 | 0 |

**判断**：2022–2023 的破坏式重构（chart v6/v7、列改名）已经结束；2024 起是纯加列 + 加索引，**schema 处于"冻结/仅增量"状态**。CockroachDB 支持**已完全移除**：全仓库 0 处引用，`type:'postgres'` 硬编码在 `ormconfig.js:8`、`postgres.ts:314`；fork 反而新增 5 个 Stelpolva 迁移（`migration/1727538349222..223` 等）绑定 **pgroonga 扩展 + 4 个 pgroonga 索引**，DB 可移植性不升反降。

## 2. TypeORM 用法画像与 ORM 替代矩阵

| 用法 | 次数 | 说明 |
|---|---|---|
| `createQueryBuilder` | **227**（143 文件） | 主要查询形态 |
| `leftJoinAndSelect` / `innerJoinAndSelect` | 147 / 46 | 依赖"relation 对象自动填充"（`note.user`、`note.reply.user`） |
| `leftJoin(` / `innerJoin(` / `relations:` | 22 / 10 / 25 | |
| `andWhere` / `Brackets` | 493 / 120 | 动态 where 拼装 + 子查询分组 |
| `In/Not/IsNull` / `Between/LessThan/MoreThan/Like` | 199 / 153 | 数组化查询 |
| `getRawMany` / `getRawOne` | 21 / 10 | 投影非 entity 形状 |
| 原生 `db.query()` | **11** 处 | pgroonga `&@~`、PG array `&&`、`votes[n]` 自增、`pg_indexes`、`SHOW server_version` |
| `transaction` | **9**（8 处服务 + `models/_.ts:115`） | 无嵌套事务 |
| 悲观锁 / `setLock` | **0** | 并发靠 Redis 锁（见 §4） |
| 软删除 / `@AfterLoad`/subscriber/transformer/cascade | **0** | 全部手写 `isDeleted` 字段 |
| `.update(` / `.delete(` / `.insert(` / `.save(` | 187 / 207 / 67 / 12 | |
| 自定义 repository | 80 DI token（`models/RepositoryModule.ts` 657 行、`di-symbols.ts` 80 项）；`insertOne()` 靠 `metadata` + `returning()` + 事务（`models/_.ts:105-160`） | |
| TypeORM ioredis 查询缓存 | `postgres.ts:345-352`，key 前缀 `<prefix>:query:` | 默认开启（`db.disableCache !== false`） |
| 读写分离 | `postgres.ts:325-341`（master/slaves） | 默认关闭 |
| `pg.types.setTypeParser(INT8, Number)` 全局副作用 | `postgres.ts:119-120` | 新 ORM 不复制 → 所有 count/bigint 变字符串，JSON 类型破坏前端 |

**替代矩阵**（1:1 迁移难度）：

| 能力 | Drizzle | Kysely | Prisma |
|---|---|---|---|
| 749 列 / 33 jsonb / 59 array / 16 enum 声明 | 易（PG 原生） | 易 | 易（array/enum 有坑但可用） |
| 147 处关系图自动填充 | **难**（无 nested include，需手写映射） | **难**（返回扁平行） | 易（`include`，最接近） |
| `QueryService` 15 个可组合 where 函数（274 次调用） | 中偏难（SQL 片段拼装） | **最易**（expression builder 风格同构） | **难**（where 对象组合，子查询/静默条件需重构） |
| 原生 SQL / pgroonga / array 算子（11 处） | 易（`sql` 模板） | 易（`sql`） | 中（`$queryRaw`，失去类型） |
| 复合主键 / 自定义 `insertOne` | 中 | 中 | 易 |
| 420 个既有迁移 | 可原样跑（`queryRunner.query` 已是纯 SQL，加 2 行 shim） | 同 | **不可**（Prisma 自带 migration DSL，历史作废） |
| `migration:generate`（从 entity 反推 DDL） | `drizzle-kit generate` 有，但会重建历史 | 无（手写） | 有，但迁移模型不同 |
| TypeORM 查询结果缓存 | 无（自建或丢弃） | 无 | 无（且有 `@prisma/extension-accelerate` 之类替代） |
| 测试建库方式 | 需自建（当前 `test/utils.ts:608-625` 用 `synchronize` 从装饰器建 schema） | 同 | 需 `migrate deploy` |

**硬骨头清单**：① `QueryService.ts:100-330,794-825` 把 mute/block/静默/可见性条件以 `andWhere`+`Brackets`+子查询注入调用方 builder，语义等价只能逐条重写；② 关系隐式加载 + null 语义；③ `insertOne` 的"插入即回读"原子语义；④ PG 专有算子与 `votes[n]` 下标更新；⑤ TypeORM 查询缓存与复制读；⑥ 79/80 表用应用侧字符串 ID（`IdService.ts`，`misc/id/*` 6 种算法）做 keyset 分页，不能换成 DB 序列。

## 3. schema 冻结边界

契约链：`models/*.ts` → `core/entities/*EntityService` pack → `models/json-schema/*.ts`（37 文件、**757** 个 packed 属性）→ `misskey-js` autogen → 前端。**452 个 API endpoint**（`server/api/endpoint-list.ts` 452 条 import）全部经此链。

| 必须冻结（改列 = 改 API） | 证据 |
|---|---|
| `note`（45 packed 字段）+ `note_reaction` + `note_edit` | `models/json-schema/note.ts`；`note.reactions` jsonb 与 `note.reactionAndUserPairCache` array 由 Redis 缓冲烘焙（`Note.ts:127,190`，`ReactionsBufferingService.ts:23-24,52-57`） |
| `user`(56 列) / `user_profile`(47 列) / 131 个 user packed 字段 | `User.ts`、`UserProfile.ts`、`json-schema/user.ts` |
| 计数列：`note.renoteCount/repliesCount/clippedCount`、`user.{notes,following,followers}Count` | `Note.ts:112-125`；由进程内 CollapsedQueue 以 delta 合并回写（`CollapsedQueueService.ts:110-135,217+`） |
| `meta`（135 列单行表，77 个 packed 字段） | `models/Meta.ts`；`json-schema/meta.ts` |
| `drive_file`(26 列/16 字段，含 `url`/`thumbnailUrl`/`accessKey`/`blurhash`/`properties` jsonb) | `DriveFile.ts`、`json-schema/drive-file.ts` |
| `instance`、`role.policies` jsonb、`announcement`/`ad`/`emoji`/`webhook`/`notification` | admin 端点直接投影 |
| queue 统计形状（`QueueCount(s)`/`QueueLog`，`json-schema/queue.ts`） | admin 面板 + streaming |

**可以不冻结**：索引集合（可重建）、孤儿表、迁移工具链、`__chart__*` 表（只被自家代码读写）、`ap_context`/`ap_inbox_log`/`registry_item` 等纯内部表。

反向证据（schema "真相"已不完整）：`SearchService.ts:299` 引用 `note.tsvector_embedding`，但 entity 与迁移里都**不存在**该列；pgroonga 索引由 fork 迁移手工创建（`1727538349223-stpvAddPgroonga.js`）。任何"重设计 schema / 换迁移工具"的方案都必须先把这类代码外对象挖出来。

**结论**：冻结列名、列类型、enum 取值、jsonb 形状、计数列语义、应用侧 ID 格式；这是"换访问层"可行的前提，也是"重设计 schema"不可行的主因。

## 4. 队列 / Redis 契约

12 个队列（`queue/const.ts:13-25`），默认并发/重试（`const.ts:28-102`，`QueueService.ts`）：

| 队列 | 并发 | attempts | limiter | 内容 |
|---|---|---|---|---|
| deliver | 128 | 12 | — | AP 出站投递，`backoff.custom`，`addBulk` 17 处 |
| inbox | 16 | 8 | — | AP 入站，按 `activity.id` 去重 |
| system | 2 | 1 | — | 10 类 cron（见下） |
| daemon | 1 | 1 | — | 每 2s：tickServerStats / tickQueueCounts |
| endedPollNotification | 4 | 4 | — | delayed 到投票截止 |
| db | 1（0=禁用） | 1 | — | 28 类导入/导出/删号 |
| relationship | 16 | 1 | 64/s | follow/unfollow/block/unblock/move |
| objectStorage | 16 | 4 | — | S3 删文件/清理远端文件 |
| userWebhookDeliver | 64 | 4 | — | 用户 webhook |
| systemWebhookDeliver | 16 | 4 | — | 系统 webhook |
| scheduleNotePost | 1 | 1 | — | delayed 定时发帖（`api/notes/schedule/create.ts:359-364`） |
| backgroundTask | 32 | 8（`QueueService.ts:846`，注意 `QueueDefaults` 的 4 实际不生效） | — | 20+ 类后台任务，按 `type_key` 去重 |

12 个 Job Scheduler（`QueueService.ts:148-316`）：`tickCharts 0 * * * *`、`resyncCharts 20 0`、`cleanCharts 40 0`、`aggregateRetention 0 1`、`clean 10 1`、`bakeBufferedReactions 20 1`、`hibernateUsers 30 1`、`checkModeratorsActivity 30 * * * *`、`cleanupApLogs */10 * * * *`、`checkExpiredMutings */5 * * * *`、daemon 两个 `every: 2000ms`。启动时还会清理未知 scheduler（`QueueService.ts:120-146`）。

**BullMQ 能力依赖**（换队列系统必须重造）：`upsertJobScheduler`/cron/`every`、`deduplication`（6 处：`QueueService.ts:467,641,710,731,752,853`）、delayed job、自定义 backoff（`QueueProcessorService.ts:109-140`：2^n−1 分钟、上限 8h、±20% 抖动、不可重试错误返回 −1）、per-queue limiter、7 天 metrics、`QueueEvents`、以及 **11 个直接暴露 Bull 语义的 admin endpoint**（`server/api/endpoints/admin/queue/*`：delayed/promote/retry/remove/show/stats）。

**跨 job 顺序假设**（都是"cron 时间槽约定"，不是 Bull flow 依赖）：`tickCharts`(:00) → `resyncCharts`(00:20，注释"wait for tickCharts") → `cleanCharts`(00:40)；`aggregateRetention`(01:00) → `clean`(01:10，"wait for aggregateRetention") → `bakeBufferedReactions`(01:20，"wait for clean") → `hibernateUsers`(01:30，"avoid bakeBufferedReactions")；`post-note` 去重保证每 note 一次投递，deliver 必须在 DB commit 之后入队。换队列系统要重排时间槽或改成真实依赖。

**进程内折叠队列**（不在 BullMQ 里）：`CollapsedQueueService.ts`（666 行）+ `misc/collapsed-queue.ts`：按 key 合并 delta、`timeout` 后 flush、`limiter`、关闭时 `performAllNow()`。6 个队列（instance/user/note/accessToken/antenna/channel）全是**进程内状态**，崩机丢增量 —— 这是计数一致性的现有弱点，重写不得改变其语义（否则 API 数字漂移）。

**Redis 命名空间**（统一 `keyPrefix = <host>:`，`config.ts:546-555`）：

| key | 用途 |
|---|---|
| `kvcache:<name>:<key>` / `singlecache:<name>` | 双层缓存（`misc/cache.ts:50-82,176-213`） |
| `list:<timeline>` | 时间线 Redis 列表（`FanoutTimelineService.ts:61-118`），读不到回退 DB（`FanoutTimelineEndpointService.ts`） |
| `reactionsBufferDeltas:<noteId>`(hash) / `reactionsBufferPairs:<noteId>`(zset) | 反应缓冲，cron 烘焙进 `note.reactions` |
| `rl_<actor>_<limit>_c/t` | 限流计数（`SkRateLimiterService.ts:401-403`，`multi` 批量） |
| `ap-object:<uri>` / `chart-insert:<key>` | `redis-lock` 互斥（`AppLockService.ts:26-44`） |
| `fetchInstanceMetadata:mutex:v2:<host>` | SET NX EX 30 |
| `latestReadNotification:*` / `notificationTimeline:*` / `webauthn:challenge:*` / `reversi:game:*` / chat 未读标记 | 各业务 |
| `<host>:queue:<name>`（Bull，`keyPrefix: undefined`） | 12 队列 |
| `<host>:query:` | TypeORM 查询缓存 |

**多进程假设**：`node:cluster` 每 CPU 一个进程（`boot/master.ts:196-228`），共享 DB/Redis；内存缓存与 CollapsedQueue 是进程私有的，失效靠 pub/sub + TTL。注意有 `{ ignoreRemote: true }` 的监听器（`CacheService.ts:680-694`）只清本进程；`misc/cache.ts:111,247` 的 TODO 明确写着"跨进程内存缓存失效尚未实现"。streaming 侧：所有进程订阅同一 Redis 频道 `<host>`（`GlobalModule.ts:99-106`），每个 WS 连接各挂一个 listener 并对**所有**消息 `JSON.parse`（`Connection.ts:342-359`）→ O(连接数×事件数)，换 pub/sub 方案会动性能模型。

## 5. 两条迁移策略对比

| | A：保留 schema，只换访问层 | B：重设计 schema |
|---|---|---|
| 迁移脚本 | 420 个迁移以 `queryRunner.query(sql)` 垫片原样继续跑（纯 SQL，2 行 shim） | 重写 420 个迁移，或 squash 成 baseline（旧库无法升级）+ 一次性数据迁移 |
| 表/列改动 | 0 | 104 表 + 749 列 + 33 jsonb 形状 + 计数列 |
| API/前端 | **零改动**（757 packed 字段不变） | 需同步 `json-schema`→`misskey-js`→前端（超出数据层） |
| 可灰度 | 是（按模块切 repository/query 实现） | 否（一次性切换） |
| 额外人日 | 0 | +100–200（含数据迁移/回滚演练） |
| 主要风险 | 查询语义漂移、缓存/计数一致性 | 生态兼容破裂 + 隐藏 schema 对象 + 无法平滑升级 |

**A 的实施顺序**（建议）：① 新 ORM 定义 104 表（从实体机械翻译）；② 保留 80 个 repository 接口名，内部换实现；③ 先切只读路径（pack/GET），再切写路径（事务/增删）；④ `QueryService` 15 个生成函数整体重写（不要分散到 78 个调用方）；⑤ 双跑影子对比；⑥ 最后换队列/缓存实现（若需要）。A 的收益：misskey-js、前端、ActivityPub、联邦、搜索索引全都不用动。

**B 仅在**愿意 fork 掉 misskey-js 兼容（等于自建 API）时才考虑；本仓库还有 16 张孤儿表、pgroonga 扩展、代码外 `tsvector_embedding` 列要先考古。

## 6. 人日表

假设：1 名熟悉 TypeORM 与目标 ORM、懂 Sharkey 语义的资深后端；不含 web 框架层重写（另一模块）、不含前端/misskey-js 改动；PostgreSQL 不换；LOC 为"需改动代码"的实测/折算值。

| 模块 | 改动 LOC | 层 | 毛人日 | 净人日（×1.55） |
|---|---|---|---|---|
| entity → schema DSL（80 entity + 24 chart 表，749 列） | 6,000 | L1 | 15.0 | 23.3 |
| repository 装配（80 token / `RepositoryModule` / `_.ts`） | 1,050 | L1 | 2.6 | 4.1 |
| 简单 CRUD/查询调用点（453 文件里的机械部分） | 2,800 | L1 | 7.0 | 10.9 |
| QueryBuilder/关系/原生 SQL 改写（227 QB、147 join、11 raw） | 2,000 | L3 | 33.3 | 51.7 |
| QueryService + 搜索 + 时间线组合层（15 个生成函数、4 provider） | 2,400 | L3 | 40.0 | 62.0 |
| 缓存层（58 个缓存实例、双层失效、InternalEvent 52 事件） | 2,600 | L2 | 17.3 | 26.9 |
| 队列装配（12 队列 / 12 worker / 39 processor / 12 scheduler，BullMQ 保留） | 1,600 | L2 | 10.7 | 16.5 |
| 39 个 processor 的数据访问适配 | 2,500 | L2 | 16.7 | 25.8 |
| 文件存储适配（Drive 920 + FileServer 696 + S3 125） | 1,741 | L2 | 11.6 | 18.0 |
| ID/时间/misc 移植（`IdService` + `misc/id` 6 算法） | 606 | L1 | 1.5 | 2.4 |
| 迁移兼容层（420 文件 + 测试建库改造） | — | L2 | 5.0 | 7.8 |
| **小计（A，BullMQ 保留）** | ~23.3k | | **160.7** | **249.4** |
| 数据一致性验证（影子双跑、计数/时间线/队列语义 diff） | — | L3 | 15–20 | 15–20（不乘 1.55） |
| **A 合计** | | | | **≈ 265–270（乐观 180 / 现实 250–270）** |

增量（按需叠加，均已 ×1.55）：

| 变更 | 毛 | 净增量 | 说明 |
|---|---|---|---|
| 换掉 BullMQ（→ pg-boss/Graphile 等），重造去重/延迟/cron/限流 + 11 个 admin endpoint | +47.5（替换「队列装配」行） | **+57**（净 → 240–330） | 还要同步前端 admin 面板 |
| 连 NestJS DI/框架一起换（数据层分摊部分） | — | **+25–40** | 453 个文件的注入/生命周期改写 |
| 弃 Meilisearch 只留 SQL 搜索 | — | +8–12 | 需全量重建/回填 note 索引 |
| B 方案（重设计 schema） | — | **+100–200** | 另需 API/前端同步，方案级风险 |

## 7. 最大 5 个风险

1. **查询语义漂移（最高）**：493 个 `andWhere` + 120 处 `Brackets` 拼出的可见性/静音/屏蔽/静默子查询，编译期发现不了；一旦不等价 = 时间线泄漏或漏帖。缓解：保留 SQL 快照测试 + 新旧实现影子双跑 diff（探针 2 周）。
2. **缓存/计数一致性**：58 个缓存实例 + 6 个进程内 CollapsedQueue + Redis 反应缓冲烘焙 + `ignoreRemote` 局部失效（`CacheService.ts:680-694`）。重写若改变 key/合并语义，API 计数会永久漂移而 DB 仍正确，极难定位。
3. **队列语义重造**：deduplication、自定义 backoff、12 个 cron 时间槽顺序、delayed、Bull 指标，已经泄漏进 11 个 admin endpoint 与 streaming 形状（`json-schema/queue.ts`）；换队列系统不能只换库。
4. **schema 双源与隐藏对象**：迁移链、entity 装饰器、测试 `synchronize` 三套真相（`test/utils.ts:608-625`）；另有 16 张孤儿表、pgroonga 扩展、代码引用的 `tsvector_embedding`；加上 `INT8→Number` 这类全局 pg 解析副作用（`postgres.ts:119-120`），漏复制就会把 count 变成字符串。
5. **pgroonga / PostgreSQL 生态强绑定**：fork 用 5 个自有迁移装 pgroonga 与 4 个索引（`migration/1727538349222-223`），全文搜索 4 provider 之一依赖它；换 DB、换搜索或重设计 schema 都要重建索引并验证 `matchingStrategy`/filter 语义（Meili 侧 `SearchService.ts:168-190,430-490`）。回滚 CockroachDB 不在可行路径内（0 处兼容代码）。
