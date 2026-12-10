# 04 · fork delta、行为契约与验收基座

> **范围**：与上游 Misskey 的差异盘点、Sharkey/stelpolva 私有行为清单、`packages/backend/test*` 验收基座评估、`misskey-js`↔前端契约耦合、构建/部署/配置运维面、人日与风险。
> **基准**：`aa938164f2`（`Release: 2025.5.0`，即 `bd90a5aeaa` 的第二父）——本地 tag 最新只到 `2024.5.1`，**tag 不可用作上游基准**（918 个 tag 中 2024 年之后只有 1 个，且 `git tag --contains HEAD` 为空）。
> **口径**：L1 400 / L2 150 / L3 60 LOC/人日，+40% 测试、+15% 联调。只读静态分析（`git diff`/`rg`/`wc`/`read`），未 build / 未跑测试 / 未联网。
> **不重复计**：ActivityPub 层重写成本见 [01-ap-federation.md](./01-ap-federation.md)；本文不重复计入其 127 净人日。

## TL;DR

1. **fork delta 比预想大一个量级**：相对上游 2025.5.0 全仓 **2,037 文件 / +172,399 / −67,000 = 239,399 改动行**；其中 backend/src **825 文件 +46,730 / −12,985**（现 132,474 LOC，推算上游 ≈98,729，**+34%**）。净新增语义代码约 **33.7k LOC**，按 L2/L3 混合计 **427 裸人日 → 662 净人日**（边际口径 ≈25k → 400–600）。
2. **验收基座"看起来很像、实际是空的"**：CI 只跑 `pnpm --filter backend test` = `jest.config.unit.ts`（`.gitlab-ci.yml:119-130`）；**e2e、test-federation、cypress 全部不在 CI**。unit 55 文件 / 1,052 用例里 22 文件（8,390 LOC）直接 `Test.createTestingModule([GlobalModule, CoreModule])`，换框架即废；其余 33 文件（8,093 LOC）虽是纯函数测试，但测的是旧实现内部对象。
3. **唯一真实度够的 e2e 只有 19% 的面**：真 PG17 + Redis7 + 真 Fastify server，但只静态引用 **86/452 端点**，且 **0 个 Sharkey-only 端点**有测试（`notes/edit`、`notes/schedule/*`、`notes/bubble-timeline`、`notes/like`、`notes/versions`、`i/import-notes`、`stpv/reactions-stat` 在 `test/`+`test-federation/` 中 grep 命中数为 0）。
4. **"API 兼容 ≠ 前端兼容"**：前端静态引用 **329/452 端点（73%）**，剩 **123 个（27%）在仓库内没有任何消费者**；还有 18 个 streaming channel、`Connection.ts` 的自定义连接治理、30+ 个非 `/api` 路由（i18n JSON、字体、OG 页、`/url` 预览、Mastodon `/api/v1/*` 79 条）都不在 api.json 里。
5. **三个最会"静默丢失"的功能**：① 帖子编辑的联邦语义（`Update` + 确定性 activity id）；② 可见性/force-CW/实例 NSFW 重写（隐私与合规）；③ 定时发帖 + 气泡时间线（存量数据在新后端"永不触发"，无报错）。
6. **人日（本文口径的边际成本）**：验收基座 **195–320**；fork delta 重实现 **400–600**（保守边际）／**550–780**（全量口径）；其他隐性成本 **203–350**。**合计 798–1,270 人日 ≈ 38–60 人月**，另加 01 的 AP 127。

---

## 1. fork delta 规模（vs upstream 2025.5.0）

| 子树 | 文件 | + | − | 说明 |
|---|---|---|---|---|
| 全仓 | 2,037 | 172,399 | 67,000 | 含 lockfile（+8,890/−10,020） |
| `packages/backend/src` | 825 | 46,730 | 12,985 | 核心：132,474 LOC（上游推算 98,729） |
| `packages/backend/test` | 92 | 11,031 | 1,148 | Sharkey 自己加厚了测试（上游也有） |
| `packages/backend/migration` | 110 | 2,095 | 72 | 421 个迁移（上游 322） |
| `packages/backend/assets` | 40 | 115 | 1 | 32 个字体文件 + sharkey-icons |
| `packages/frontend/src` | 451 | 24,113 | 3,903 | 137,818 LOC（前端保留，但契约要保） |
| `packages/misskey-js` | 42 | 51,449 | 30,824 | 主要是 `src/autogen/*` 重新生成（types.ts 1.5MB） |
| `packages/megalodon` | 131 | 7,457 | 0 | **整包新增**（workspace fork，src 7,356 LOC） |
| `locales`+`sharkey-locales`+`stpv-locales` | 56 | 12,153 | 526 | 6,694 行 i18n |

按子系统：`server/api` +14,735/−3,646（460 文件）、`server` 整体 +17,412/−4,689、`core` +16,709/−6,158、`queue` +3,922/−908、`activitypub` +2,831/−1,036、`misc` +4,209/−260、`global` **+751/−0**（全新：CacheManagement/Time/Env/InternalEvent/Dependency）。
提交层面：HEAD 33,863 提交 / 918 tag；`origin/develop..stelpolva` **5,657 提交**（stelpolva 自有叠加层）。

**结论**：上游版本并不旧（2025.5.0），所以这 33.7k 净增行几乎全部是 fork 真实私有语义，不是"落后上游"。

## 2. Sharkey-only 行为清单（27 项，含丢失后果分级）

> 后果标签：**【联】** 联邦对端可见；**【前】** 前端/客户端可见；**【管】** 仅管理端；**【隐】** 不可见（性能/隐私/运维）。

| # | 行为 | 代码位置（本地路径省略 `packages/backend/`） | 丢失后果 |
|---|---|---|---|
| A1 | **帖子编辑**：本地版本表 + 联邦 `Update`（确定性 `#updates/{ts}` id 供对端去重） | `src/core/NoteEditService.ts:234`、`src/core/activitypub/ApRendererService.ts:775-789,943-960`、`src/models/NoteEdit.ts`、`migrations/1682753227899-NoteEdit`、`src/server/api/endpoints/notes/{edit,versions}.ts` | 【联】【前】编辑不扩散→远端永久旧版本；id 不稳定→对端重复/幽灵编辑；【管】无版本历史 |
| A2 | **quote renote 的 5 种入站表示**（`_misskey_quote` / `quoteUrl` / `quoteUri` / `quote`(FEP-044f) / FEP-e232 `tag.rel`）+ 出站 `_misskey_quote` + 正文内联链接回退 | `src/core/activitypub/type.ts:215-229`、`ApRendererService.ts:432-486`、`ApNoteService.ts:703-760` | 【联】【前】引用贴退化为纯 renote 或纯文本；跨软件引用链断 |
| A3 | **force CW / mandatory CW**（取代旧"实例标记 NSFW"） | `src/misc/append-content-warning.ts:1-65`、`endpoints/admin/cw-{instance,user,note}.ts`、`migrations/1738043621143,1738446745738` | 【联】【管】远端内容不再自动加 CW；moderation 回退，且是历史事故源（`UPGRADE_NOTES.md:10-25`） |
| A4 | **Authorized Fetch**（取代 `checkActivityPubGetSignature`，含运行时开关+DB 迁移导入） | `src/config.ts:143,294,501,687`、`endpoints/admin/meta.ts:809` | 【联】【隐】安全策略静默回默认；漏迁即"看起来在工作"的安全回退 |
| A5 | **按软件/版本停投** `deliverSuspendedSoftware` | `src/models/Meta.ts:781,791`、`config` 无关（DB 设置） | 【联】对已知坏 peer 的停投失效→投递风暴 |
| A6 | **AP inbox/fetch 日志**（写多读少，且**当前无 API 读取入口**，只在 `models/_.ts:82-83,152-153` 注册） | `src/core/ApLogService.ts:1-240`、`src/models/SkAp{Inbox,Fetch}Log.ts`、`migrations/1731565470048-add-activity-log`、`1733756280460-rename_activity_log_to_ap_inbox_log`、`1738293576355-create_ap_fetch_log` | 【隐】审计/可观测性丢失；表结构漂移不影响任何可见功能→重写必漏 |
| B1 | **气泡时间线**（`LatestNote` 物化表 + 端点 + channel） | `src/core/LatestNoteService.ts:1-122`、`models/LatestNote.ts`、`endpoints/notes/bubble-timeline.ts:1-176`、`channels/bubble-timeline.ts:1-94`、`migrations/1727659258948`；前端 `MkTimeline.vue:145,230`、`admin/moderation.vue:31-38` 的 `bubbleTimeline` 实例开关 | 【前】【管】时间线列/页空白；实例级开关静默失效 |
| B2 | **定时发帖** | `models/NoteSchedule.ts`、`endpoints/notes/schedule/{create(373),list,delete}.ts`、`queue/processors/ScheduleNotePostProcessorService.ts:1-148`、`migrations/1699437894737` | 【前】【隐】存量排期贴**永不发布**且无报错（最典型的静默丢失） |
| B3 | **收紧可见性** make-private / make-private-many | `endpoints/notes/make-private{,-many,-many-count}.ts`、`pages/make-private-many.vue`、`get-note-menu.ts` | 【前】【隐】用户以为已转私密的贴仍公开→**隐私事故** |
| B4 | **点赞语义** `notes/like` + `defaultLike` | `endpoints/notes/like.ts:1-81`、`migrations/1699819257000-defaultLike`、reaction 计数 | 【前】【联】默认 reaction 变化；跨实例 reaction 归并错 |
| B5 | **关注流** `notes/following` | `endpoints/notes/following.ts:1-196`、`pages/following-feed.vue` | 【前】页面 404 |
| B6 | **账号数据导出/导入**（backgroundTask 队列） | `endpoints/i/{export-data(35),import-notes(86)}.ts`、`queue/processors/ExportAccountDataProcessorService.ts:1-808`、`ImportNotesProcessorService.ts:1-738` | 【前】【隐】数据可携带性/合规缺失；大任务型作业全丢 |
| B7 | **Mastodon API**（79 条路由，非 Misskey API） | `src/server/api/mastodon/**`（2,989 LOC + `MastodonConverters.ts:1-481`）、路由挂载 `ServerService.ts:169` `/api` | 【前】所有 Mastodon 客户端（含 megalodon 生态、Fedilab 等）静默 404 |
| B8 | **共享登录/内部端点** shared-access、`app/current`、`i/registry/get-unsecure` | `endpoints/i/shared-access/{list,login}.ts`、`app/current.ts`、`SkSigninSharedAccessDialog.vue` | 【前】"共享登录"功能失效；密码管理器 App secret 流断 |
| B9 | **streaming 连接治理**：每客户端 32 连接 / 每连接 32 channel / 512 订阅 / 10s close 超时 / 511 backlog / WS 连接限流 bucket(30) | `src/server/api/stream/Connection.ts:39-67,152-161`、`WebSocketUser.ts:1-375`（唯一用户共享缓存） | 【前】【隐】限流/内存保护消失→DoS 面；多连接缓存放大→DB 压力 |
| B10 | **stats 三件套 + sponsors** | `InstanceStatsService.ts:446`、`QueueStatsService.ts:89`、`ServerStatsService.ts:96`、`SponsorsService.ts:105`、`endpoints/sponsors.ts:87`、`channels/{queue-stats,server-stats}.ts` | 【前】【管】关于页/控制面板数据缺失 |
| B11 | **stelpolva 叠加**：reactions 统计、愚人节彩蛋、pgroonga 全文检索 | `endpoints/stpv/reactions-stat.ts:79`、`config.stpvAprilFoolsEnabled`、`migrations/1727538349222,1727538349223`（`fulltextSearch.provider=sqlPgroonga`） | 【前】【管】搜索降级为 meilisearch/无；统计页 404 |
| C1 | **注册审批流**（pending user + approve/decline） | `endpoints/admin/{approve-user,decline-user}.ts`、`models/UserPending.ts`、`migrations/1697580470000-approvalSignup`、`SkApprovalUser.vue` | 【管】审批形同虚设→注册直接放行（安全后果） |
| C2 | **角色系统扩展**（条件注释、克隆、DEFAULT_POLICIES） | `endpoints/admin/roles/{annotate-condition,clone}.ts`、`core/RoleService.ts:1-484` | 【管】【隐】权限矩阵漂移；限流因子/文件大小上限全挂在角色上 |
| C3 | **15+ admin 端点**（reject-quotes、restart-migration、set-root、nsfw/silence/unsilence/cw-user…） | `endpoints/admin/` 下新增列表见 §2 附录 | 【管】UI 仍在→按钮 500 |
| C4 | moderation log / queue 管理 / index stats | `endpoints/admin/{show-moderation-logs,get-index-stats,get-table-stats,queue/*}.ts` | 【管】运维排障能力缺失 |
| D1 | **缓存体系**（CacheManagement + QuantumKV + 64 处工厂调用） | `src/global/CacheManagementService.ts:221`、`src/misc/QuantumKVCache.ts:1,114`、`src/misc/cache.ts:518`、`src/core/CacheService.ts:1,341` | 【隐】失效语义错→陈旧数据或缓存穿透打爆 DB；功能测试全绿 |
| D2 | **CollapsedQueue**（写合并） | `src/core/CollapsedQueueService.ts:666`、`src/misc/collapsed-queue.ts:151` | 【隐】reaction bake/热度合并写放大→DB 抖动 |
| D3 | **队列体系** 12 类型 × 39 processor（含 scheduleNotePost/backgroundTask 两个新类型） | `src/queue/types.ts:517`、`src/queue/const.ts:12-25`、`src/core/QueueService.ts:1,124`、`QueueProcessorService.ts:478` | 【隐】重试/去重/并发/背压全变 |
| D4 | **leaky bucket 限流 + `X-RateLimit-*`/`Retry-After` 头** | `src/server/SkRateLimiterService.ts:408` + `SkRateLimiterService.md:1-160`、`src/misc/rate-limit-utils.ts:161`；**11 个文件注入**，另有 **339 个端点**各自声明 `limit:` 配置 | 【前】【隐】突发流量行为变化；第三方客户端依赖的 429/header 契约消失；339 份 limit 定义要逐条等价迁移 |
| D5 | **进程内事件/IPC/时间抽象** | `src/global/{InternalEventService,TimeService,EnvService,DependencyService}.ts`（+751） | 【隐】多进程一致性与顺序依赖（stream↔deliver）错乱 |
| D6 | **可见性引擎** | `src/core/NoteVisibilityService.ts:597`、`QueryService.ts(+711/−170)`、`entities/NoteEntityService.ts(+721/−218)` | 【隐】FF/home/specified 判定错=隐私事故；e2e 只有零星用例 |

附录（C3 新增 admin 端点，`endpoints/admin/`）：`approve-user / decline-user / silence-user / unsilence-user / nsfw-user / unnsfw-user / cw-instance / cw-note / cw-user / reject-quotes / restart-migration / set-root / gen-vapid-keys / roles/annotate-condition / roles/clone`（15 个，`git diff --diff-filter=A` 实测）。

## 3. 验收基座评分

| 层 | 规模 | 真实度 | 对重写可用度 | 评分 |
|---|---|---|---|---|
| `test/unit` | 55 文件 / 1,052 用例 / 16,483 LOC | 低：仅 2 文件碰真 DB、7 个用 Redis 替身（`test/misc/MockRedis.ts:793`、`FakeRedis`）；22 文件（8,390 LOC）经 `Test.createTestingModule`，33 文件（8,093 LOC）为纯函数测试 | 纯函数部分（`test/unit/misc/` 18 文件、`id/is-renote/…`）可作规格参考 ≈30%；建 Nest 模块的那 22 文件换框架即废 | **3/10** |
| `test/e2e` | 27 文件 / 526 用例 / 12,702 LOC | **高**：`test/compose.yml` 起 `postgres:17`+`redis:7`；`test-server/entry.ts:1-104` 真启动 `MainModule`+`ServerService`，另开 `port+1000` 控制面做 env 重置；`initTestDb` `dropSchema+synchronize`（`test/utils.ts:608-626`），`maxWorkers:1` 串行 | 黑盒 HTTP 骨架可复用；但 `test/utils.ts`(714) 直连 `@/models`、`@/boot/common`，另有 11 文件 import 后端内部 → 需解耦；覆盖面 **86/452 端点（19%）**、**Sharkey-only 端点 0 覆盖** | **5/10** |
| `test-federation` | 10 文件 / 98 用例 / 2,323 LOC（156K） | **高但已腐烂**：compose 双实例 a.test/b.test + nginx TLS + rootCA + `daemon.ts` 清限流；但 `compose.yml:46-51` 挂载的 `jest.config.cjs`/`jest.config.fed.cjs` **已不存在**（现为 `.ts`）→ 按现有文件起不来；**不在 CI** | 修 2 行 + 重建 CI 后可复用；场景仅 9 类（note/timeline/user/emoji/block/drive/move/notification/abuse） | **4/10** |
| `test-server` | 1 文件 / 104 LOC | 启动器，无断言 | 必须重写（绑 NestFactory/MainModule） | — |
| `cypress` | 3 spec（basic/router/widgets）+ 1 config | 需要真前端+真后端 | 不在 CI、无断言深度；可作为"前端未破"冒烟 | **2/10** |
| `misskey-js/test-d` | 3 文件 / 58 行（仅 `meta` 与 streaming 示例） | 类型层，`tsd` 断言很薄 | 价值不在断言强度，而在它是 autogen 的消费端：后端 schema 一偏，这个包第一次红——可当作 **canary** 而非闸门 | **5/10** |
| 前端 vitest | 11 文件 | 纯工具函数 | 与后端无关，可全留 | — |

**关键判断**：作为"重写验收闸门"，现状合计 **3/10**。原因是三件事同时成立——(a) CI 门禁只跑 unit；(b) unit 与框架强绑定；(c) e2e 只覆盖前端会用到的一部分，且**恰好是最容易被记住的那部分**，而 §2 里所有"静默丢失"项都在覆盖盲区。

**改进成本（重建验收基座）**：
- **S（指向新后端）25–40 人日**：重写 `test/utils.ts`（714 行，含 `api/successfulApiCall/failedApiCall/signup/uploadFile/connectStream/streamCatcher/initTestDb` 30+ 导出），剥掉 11 个 e2e 文件的 `@/` import，重建 test-server 启动器，CI 接线（`.gitlab-ci.yml:119-130` 加 e2e job + service）。≈2.2k LOC。
- **M（契约对拍）70–120 人日**：452 端点 ×（请求语料 + 响应快照）≈5.4k LOC；18 channel × 事件流 ≈1.2k；30 个 web/`.well-known`/asset 路由 ≈0.8k；差分 runner（同一请求打旧/新后端，JSON 规范化后 diff）≈1.5k。**推荐差分+快照自动生成**，手写逐端点会翻倍（130–180）。
- **L（真联邦+客户端+数据）100–160 人日**：修 `compose.yml` 并接 CI、场景从 9 类扩到 30+（编辑联邦、quote、force-CW、move、block、emoji、drive、通知、时间线分页）、Mastodon 79 路由一致性、Cypress 冒烟、**421 迁移 → schema dump 等价 diff**、长稳/性能基线。
- **合计 195–320 人日**。

## 4. 契约层与前端耦合

**API 面**：`endpoint-list.ts` 452 个端点（`grep -c "export \* as"`）；`paramDef` 1,354、声明 `res` 286、`errors` 251、`kind:'write:*'` 190、`secure:true` 57、**声明 `limit:` 的端点 339**；另有 1 个手写兼容 alias（`endpoint-list.ts:48`：`admin/delete-account → admin/accounts/delete`，正是"文件已改名但端点名不能变"的证据）。类型链路：`src/server/api/openapi/gen-spec.ts:1-226` → `scripts/generate_api_json.js`（先 `pnpm build`）→ `built/api.json` → `misskey-js/generator/src/generator.ts`（openapi-typescript）→ `src/autogen/{types(1.5MB),endpoint,apiClientJSDoc,entities,models}.ts` → 前端 323 文件 `import from 'misskey-js'`。
**推论**：规章上"API 兼容"= 连 `paramDef`/`res`/`errors` 的形状都要一致，否则 autogen 重生成后前端 TS 全红，或（更糟）运行期静默错——因为前端 511 处 `misskeyApi()` + 226 处 `os.api*()` 只做运行期校验。

**前端引用实测**：329/452 端点被静态引用（`misskeyApi('x')` ∪ `os.api*('x')` ∪ `fetch('/api/x')`）；**123 个（27%）无仓库内消费者**，含 `admin/queue/*`、`charts/*`、`app/create|show`、`auth/session/*`、`notes/search*`、`users/relation`、`ping`、`test` 等。→ 重写时这些端点"丢了也没人发现"，但对第三方客户端是破坏性变更。

**不在 api.json 里的契约（必须单独验收）**：
1. **streaming 线协议**：18 channel（`main/homeTimeline/…/chatUser/chatRoom` 等，`misskey-js/src/streaming.types.ts:34+`），消息别名 `s/sr/un/ch/h`（`Connection.ts:386-399`），连接限制见 B9。
2. **i18n 资产**：前端 `boot.js:56` 取 `/assets/locales/${lang}.${langsVersion}.json`（`ClientServerService.ts:284-290` 的 `/assets/` 静态根）。
3. **字体/图标**：13 个字体族 32 个文件，CSS 指向 `/static-assets/fonts/...`（`frontend/src/styles-font/*.scss`，assets 目录 80MB）。
4. **其它路由**（均不在 452 内）：`/files/:key`、`/proxy/:url*`、`/url`（预览，`UrlPreviewService.ts:71`）、`/emoji/:path`、`/manifest.json`、`/robots.txt`（读 `meta.robotsTxt`，`:417`）、`/opensearch.xml`、`/_info_card_`、`/bios`、`/cli`、`/flush`、`/streaming`、`/api/v1/*`（Mastodon 79 条）、`/oauth/*`、`/miauth/*`、`/.well-known/{host-meta,nodeinfo,webfinger,oauth-authorization-server,change-password}`、`/nodeinfo/2.{0,1}`、`/inbox`、AP 对象路由，以及 catch-all SPA（17 个 pug 视图 + OG/`customHtml`）。
5. **`/api/meta` 响应体**（47 行端点但字段极多）：前端有 **79 处不同的 `$instance.*`/`$i.*` 字段引用**来自该端点，另含 captcha/turnstile 三套配置、`manifestJsonOverride`、`repositoryUrl`、`serverRules` 等。
6. **错误与限流语义**：251 个端点声明 `errors`，错误体 `{error:{code,id,message,kind}}`；前端按 `code` 分支（`utility/misskey-api.ts` 有 stelpolva 专属状态码特判）。

**结论**：只做"HTTP+JSON 端点兼容"能保住前端 **73%** 的引用面；剩下的 27% 端点、streaming、非 API 路由、asset 路径任意一处漂移都是"用户发现而你没发现"的损失。

## 5. 运维面重建成本

| 面 | 现状（证据） | 重建量 |
|---|---|---|
| 镜像 | `Dockerfile:3-125` 两阶段 alpine、`git submodule update --init --recursive`、`scripts/trim-deps.js`、`pnpm prune` 二次装 prod、`/sbin/tini` + `pnpm run migrateandstart` | 中（2–5 人日） |
| 多进程 | `boot/entry.ts` cluster primary/worker（`boot/master.ts:1-219`、`boot/worker.ts`）、`clusterLimit`、`--disable-clustering`、`pidFile` | 高（新框架需重做调度模型） |
| 配置 | `src/config.ts:691`（80 个 key；`db/dbSlaves/redis×6/fulltextSearch/sentry×2/max*Length/queue×12`）；`.config/{example,ci,docker_example}.yml`（22KB；`example.yml` +221/−36）；`_apply_top` 废弃键应用（`:687`）；`MISSKEY_CONFIG_DIR/_YML` + `EnvService` | 高（15–25 人日，含 CI 里 `echo "clusterLimit: $(nproc)" >> .config/ci.yml` 这类脚本耦合） |
| DB | 421 迁移（fork 新增 102）、85 entities（新增 6：`LatestNote/NoteEdit/NoteSchedule/SkApContext/SkAp{Inbox,Fetch}Log`） | 高（schema 必须等价，否则前端与联邦数据全错） |
| 队列/后台 | 12 BullMQ 队列、39 processor、`repeatable` 任务、`backgroundTask` | 高 |
| 可观测 | `/healthz`（`healthcheck.sh` + `HealthServerService`）、Sentry backend/frontend + profiling、`config.logging`、正确率统计 | 中 |
| CI/开发环境 | `.gitlab-ci.yml` 250 行（build/lint/backend_tests/frontend_tests/misskey-js/megalodon/deploy）、`devenv.nix` 94 + `devenv.yaml/lock`、`chart/`、`.okteto/`、`.devcontainer/`（349 行） | 中（10–20 人日） |
| 供应链 | fork/别名包 4 个：`@misskey-dev/summaly→@transfem-org/summaly@5.2.3`、`cli-highlight→@transfem-org/cli-highlight@2.1.13`、`mfm-js→@transfem-org/sfm-js@0.26.1`、`megalodon=workspace:*`（7,356 LOC 自维护 fork）；2 个 submodule（`fluent-emojis`、`tossface-emojis`）；`pnpm-workspace.yaml:42-76` 的 20+ overrides 与 5 个 `workspace:stub` | 中（8–15 人日 + 长期维护负担） |

## 6. 人日表

| 项 | 方法/假设 | 人日 |
|---|---|---|
| 验收基座 S | 黑盒回归骨架迁移，≈2.2k 新测试 LOC @L3 | 25–40 |
| 验收基座 M | 452 端点差分/快照 + 18 channel + web 路由，≈8.9k LOC | 70–120 |
| 验收基座 L | 真联邦 + Mastodon + 前端冒烟 + 迁移等价 + 长稳，≈8k LOC | 100–160 |
| **验收基座小计** | | **195–320** |
| fork delta 重实现（边际口径） | 新文件 18.6k + 既有文件净增 15.1k 中约 40–60% 属真功能 ≈25k LOC；60% L3 / 40% L2（0.012667 人日/LOC）→ 317 裸 → ×1.55 | **400–600** |
| fork delta 重实现（全量口径） | 净增 33.7k LOC 全计 | 550–780 |
| 隐性：契约再生链保真（api.json→autogen→前端 323 文件） | schema 形状对拍 + autogen 重生成验证 | 20–35 |
| 隐性：缓存/队列/限流语义规格化 + 对拍 | 64 个缓存工厂、12 队列、39 processor、leaky bucket | 40–70 |
| 隐性：可见性/查询引擎等价 | `NoteVisibilityService` 597 + `QueryService`/`NoteEntityService` 各 600–900 改动 | 25–40 |
| 隐性：Mastodon API 一致性 | 79 路由 + 9 转换器，需真 Mastodon 客户端测试 | 20–35 |
| 隐性：数据/迁移保真 | 421 迁移、85 entity、pgroonga 扩展、schema dump diff | 25–45 |
| 隐性：运维面 | §5 全部 | 30–50 |
| 隐性：Web/静态/i18n/字体/OG 页 | 17 pug + 80MB assets + 56 locale + 30 路由 | 15–25 |
| 隐性：streaming 线协议 | 18 channel + 前端 69 处使用 + 别名/连接限制 | 20–35 |
| 隐性：供应链 | 4 fork 包 + 2 submodule + 20 overrides + trim-deps | 8–15 |
| **隐性小计** | | **203–350** |
| **本文合计（边际）** | 不含 01 的 AP 层 127；不含"重写上游等价后端"本身 | **798–1,270**（≈38–60 人月） |

**用法**：若 Lead 的基线估算已覆盖"重写上游 Misskey 等价后端"，则取边际口径 **798–1,270**；若要含全量 fork diff，把 fork delta 换成 550–780 → **948–1,450**；再叠加 01 的 AP 127（仅当其未计入基线）→ **925–1,577**。

## 7. 五个最大风险

1. **验收闸门是假的（最危险）**。CI 只跑 unit（`.gitlab-ci.yml:119-130` → `jest.config.unit.ts`），e2e/联邦/cypress 零门禁；unit 主体（22/55 文件）又绑 Nest DI。重写后"测试全绿"证明力≈0，团队会误以为功能保住了。
2. **覆盖盲区与丢失清单高度重合**。123 个端点无仓库内消费者，Sharkey-only 端点 e2e 覆盖为 0，且 `notes/edit`/`schedule`/`make-private` 这类"不改也不会报错"的功能天然不被发现——静默丢失是**默认结局**而不是意外。
3. **不可见正确性（性能/隐私）无法靠功能测试回归**。缓存失效（64 处工厂）、CollapsedQueue 合并写、leaky bucket、可见性引擎，任一错了都表现为"能用但慢/能用但漏"，需要专门的对拍与压测预算。
4. **协议细节无法从类型系统恢复**。streaming 别名与连接限制、AP `Update` 的确定性 activity id、quote 的 5 种入站表示、`X-RateLimit-*` 头、`/assets/locales` 的 `${lang}.${version}.json` 命名——TS 类型全部不体现，只有真实对端联调能发现。
5. **运维与供应链被低估**。421 迁移 + 子模块 + 4 个 fork 包 + 80MB 字体资产 + 20 条 pnpm overrides + 250 行 CI + devenv/chart/okteto：任何一项缺失都是"本地能跑、部署挂"或"环境相关的诡异失败"。

---

### 未验证 / 需实测
- 上游 98,729 LOC 为差分推算（无法在本机 checkout 上游核对）。
- 各测试套件实际运行时长、`test:e2e` 在 CI 机器上的可行性（未跑）。
- `test-federation` 修复后能否在 arm64 上稳定（未起容器）。
- `packages/backend/built/api.json` 未生成，452 端点数的第二权威来源（openapi spec 的 paths 数）未取到。
