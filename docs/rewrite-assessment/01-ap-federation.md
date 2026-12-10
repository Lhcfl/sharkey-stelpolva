# 01 · ActivityPub 联邦层重写成本

> **范围**：`core/activitypub/**` 25 文件 7,294 LOC + `server/ActivityPubServerService.ts` 1,158 + `WellKnownServerService.ts` 223 + `NodeinfoServerService.ts` 166 + `server/web/FeedService.ts` 131 + `core/HttpRequestService.ts` 384 + `core/FetchInstanceMetadataService.ts` 352 + `queue/processors/InboxProcessorService.ts` 312 + `DeliverProcessorService.ts` 99 = **10,119 LOC**。
> 另计相邻胶水 ~700（`RelayService` 132、`ApLogService` 240、`SystemAccountService` AP 部分 ~150、`UserKeypairService` 65、`QueueService` deliver/inbox ~150），**未计入**分层与人日。
> **口径**：L1 400 / L2 150 / L3 60 LOC/人日；+40% 测试、+15% 集成联调（真实联邦上不封顶）。
> 方法：只读静态阅读（`wc`/`rg`/`read`），未 build/未起服务/未联网。对 Fedify 具体版本能力的描述标注 **未验证**。

## TL;DR

1. **10,119 LOC / 78.9 裸人日 / 127 净人日**（手写移植含测试联调）。分层：L1 2,890（29%）、L2 4,875（48%）、L3 2,354（23%），但按费率 L3 吃掉 **49%** 的工期（39.2 人日）。
2. **贵的地方不是"协议"，是"非协议的协议工作"**：SSRF/私网拦截、签名失败重取 key、410 perm-fail、实例级 blocklist/软件停投、各类 peer workaround。这些库一概不接管。
3. **Fedify 在本层净亏损**：能替掉的只有 ~550–900 LOC（5–9%），折 6–11 人日；但 KvStore/MessageQueue→BullMQ、vocab→TypeORM 实体的接线是 **+16~30 人日** L2/L3 新工作。全接管路径反而 134–207 人日。
4. **私有语义密度高**：15 个自定义 JSON-LD term、6 条非标准路由、4 种 quote 表示法、instance actor = `system.actor`、relay 靠 `activity.id` 正则匹配、`Network` 投递配方。这些在 Misskey/Sharkey 生态外无任何库覆盖。
5. **建议**：保留 `ApPersonService`/`ApNoteService`/`ApInboxService` 的业务语义手工移植；只把签名原语（draft-cavage 解析/验签/摘要）换库，`RsaSignature2017` 必须自留。

## 1. LOC 分层

| # | 模块 | 文件（LOC） | L1 | L2 | L3 | 分层依据 |
|---|---|---|---|---|---|---|
| A | 序列化/类型/JSON-LD context | type 478, contexts 618, Renderer 969, ApLogger 19, tag 24, icon 10, identifier 10, ApMfm 45 | **1,859** | **314** | 0 | 90% 是对象字面量与类型；Renderer 的 L2 部分是可见性→to/cc、emoji 过滤 |
| B | Inbox 分发与处理 | ApInboxService 867, InboxProcessor 312 | 0 | **842** | **337** | 15 个 activity handler 全是业务；L3 是验签/LD-Sig 回退/actor-key 解析 |
| C | Actor 摄取 | ApPersonService 1,069 | 0 | **919** | **150** | 字段映射+move 状态机；L3 是 `validateActor` 与循环防护 |
| D | Note/对象摄取 | ApNoteService 874, Question 128, Image 109, Mention 42, get-content 74, extract-media 144 | 0 | **1,231** | **140** | 4 种 quote 解析、投票、附件、媒体嗅探；L3 是 `validateNote` |
| E | 解析/HTTP 客户端/签名/LD | Resolver 477, DbResolver 165, ApRequest 280, ApUtility 184, JsonLd 261, HttpRequest 384, validator 40 | **210** | **352** | **1,229** | 签名、JSON-LD 规范化、SSRF、authority 校验 |
| F | Fanout/deliver | DeliverManager 279, DeliverProcessor 99 | 0 | **338** | **40** | recipe→inbox 集合；L3 是 410/不可重试分类 |
| G | Audience/可见性 | ApAudienceService 128 | 0 | **128** | 0 | public/home/followers/specified 判定 |
| H | HTTP 路由 | ActivityPubServerService 1,158 | **300** | **400** | **458** | 15 处 `federation === 'none'` 短路、集合分页；L3 是 `checkSignature`/digest/authorized-fetch |
| I | .well-known/Nodeinfo/Feed | WellKnown 223, Nodeinfo 166, Feed 131 | **431** | **89** | 0 | XRD/JRD/Atom 拼装 |
| J | 实例元数据 | FetchInstanceMetadata 352 | **90** | **262** | 0 | nodeinfo 解析 + 网页/manifest 回退 |
| | **合计** | **10,119** | **2,890** | **4,875** | **2,354** | |

补充：E 里 `JsonLdService` 261 全记 L3（规范化 + `RsaSignature2017` + 禁止指令），`HttpRequestService` 384 中 264 是私网/代理/DNS 缓存等 L3 防护；H 的 458 里约 180 是纯密码学。

## 2. 标准 vs 私有

### 2.1 标准语义（现成库可承担）

| 能力 | 证据 | 可替代性 |
|---|---|---|
| HTTP Signature 解析/验签（draft-cavage） | `ActivityPubServerService.ts:189-192,242,292`；`@peertube/http-signature@1.7.0` | 高（换成 `activitypub-http-signatures`/`http-message-signatures`） |
| Signature 生成 + Digest | `ApRequestService.ts:44-140`（`Digest: SHA-256=...`，headers 固定 `(request-target) date host digest`） | 高 |
| Digest 校验 | `ActivityPubServerService.ts:305-348`（只接受 `SHA-256`，base64 比对 rawBody） | 高 |
| JSON-LD 规范化/compact | `JsonLdService.ts:151-166`（`jsonld@8.3.3`） | 高（库即 jsonld 本身） |
| WebFinger | `WellKnownServerService.ts:124-219`（JRD + XRD 双格式、`acct:`/URI/`@handle` 五种 resource 形态） | 中高 |
| NodeInfo 2.0/2.1 | `NodeinfoServerService.ts:43-51,55-129` | 中（metadata 全是私有字段） |
| Actor/Note 的 AP 类型模型 | `type.ts:1-478` | 中（接口可生成，私有 term 不行） |
| 集合（outbox/followers/following）分页 | `ActivityPubServerService.ts:357-708` | 中（数据库分页仍要写） |
| Atom/RSS | `FeedService.ts:47-131` | 高 |

### 2.2 Misskey/Sharkey 私有约定（库零覆盖）

| 约定 | 证据（路径:行） |
|---|---|
| `_misskey_summary` / `_misskey_followedMessage` / `_misskey_requireSigninToViewContents` / `_misskey_makeNotesFollowersOnlyBefore` / `_misskey_makeNotesHiddenBefore` | `type.ts:18-22,293-296`；`contexts.ts:582-591`；解析 `ApPersonService.ts:491-500,771-777` |
| `_misskey_content` / `_misskey_quote` / `_misskey_reaction` / `_misskey_votes` / `_misskey_license` | `type.ts:215-219,244,427,351-353`；`contexts.ts:582-591`；`ApRendererService.ts:562-569` |
| **quote 四写**：`_misskey_quote` + `quoteUrl`(as:) + `quoteUri`(fedibird:) + FEP-044f `quote` | `ApRendererService.ts:567-569,572`；`ApNoteService.ts:705-710`；`contexts.ts:559-565` |
| FEP-e232 Link tag（`rel="https://misskey-hub.net/ns#_misskey_quote"`） | `ApRendererService.ts:528-536`；`ApNoteService.ts:712-727` |
| `quote-inline` span（给非 Misskey 客户端的回退链接） | `ApRendererService.ts:484-502` |
| `toot:Emoji` + `Emoji` tag + `_misskey_license.freeText` | `contexts.ts:567-568`；`type.ts:345-357`；`ApNoteService.ts:653` |
| reaction = `Like`/`EmojiReaction`/`EmojiReact` + `_misskey_reaction` | `type.ts:425-428,451`；`ApInboxService.ts:228` |
| `sk`/Sharkey ns: `hideOnlineStatus` `backgroundUrl` `listenbrainz` `enableRss` `noindex` `isCat` `speakAsCat` | `contexts.ts:600-605`；`type.ts:282-296` |
| instance actor = 用户名含 `.` 的本地账号 `system.actor`（`system.relay`/`system.proxy`） | `SystemAccountService.ts:26,93`；`ApRendererService.ts:589` |
| 非标准路由：`/users/:user/publickey`、`/emojis/:emoji`、`/likes/:like`、`/follows/:follower/:followee`、`/follows/:followRequestId`、`/notes/:id/replies` | `ActivityPubServerService.ts:972,1033,1055,1083,1110`；`ApRendererService.ts:885-906` |
| relay：`renderFollowRelay` + `activity.id` 正则 `/follow-relay\/(\w+)/` 反查 | `ApRendererService.ts:227`；`ApInboxService.ts:278-281`；`RelayService.ts:47-110` |
| `featured` 集合（pinned notes）作为 Add/Remove target | `ApRendererService.ts:645`；`ApInboxService.ts:288-310`；`ApPersonService.ts:672-681,919-1000` |
| `Network` 投递配方（向所有已知共享收件箱广播） | `ApDeliverManagerService.ts:31-33,130-152,209`（30s 内存缓存） |
| `sharedInbox` 兼容字段（`IActor.sharedInbox` 为"後方互換"） | `type.ts:273,279-281` |
| `requireSigninToViewContents` 红acted actor（`renderPersonRedacted`）+ 双轨 authorized-fetch（`allowUnsignedFetch` 三态） | `ApRendererService.ts:680-716`；`ActivityPubServerService.ts:1148-1157` |
| `attachLdSignatureForRelays`（默认 true）→ relay 转发时附 LD-Signature | `ApRendererService.ts:817-833`；`config.ts:500` |
| 隐私/安全加固：authority+PSL 校验、`secureResolve(sentFromUri)`、禁止 `@graph/@included/@reverse` | `ApUtilityService.ts:33-58`；`ApResolverService.ts:186-215`；`JsonLdService.ts:66-72,168-187` |
| 实例策略：blockedHosts 后缀匹配、`federation: none/specified/all`、软件级停投 | `UtilityService.ts:82-89,222-233,305`；入站三处短路 `InboxProcessorService.ts:115`、`ActivityPubServerService.ts:208`、`DeliverProcessorService.ts:61-73` |

`sk-*` 形式的私有 term **未找到**（全仓 `rg "sk-"` 于 AP 目录 0 命中）；`Sk` 只出现在内部类型名（`SkApLog`、`SkRateLimiter`），不影响线上协议。

## 3. 换 Fedify 的适配缺口

| 能力 | 现状 | 库覆盖（未验证） | 缺口 / 需自写 |
|---|---|---|---|
| shared inbox | `POST /inbox` + `/users/:user/inbox`（`ActivityPubServerService.ts:815-816`）；收件人去重+shared/个人 inbox 优先（`ApDeliverManagerService.ts:128-190`） | Fedify 有 shared inbox 与 followers 派发 | `Network` 配方无对应；"direct 被 shared 覆盖则跳过"的语义要重写（~60 行 L2） |
| 出站签名 + digest | `ApRequestService.ts:44-140`（cavage，固定 4 头，`keyId=.../users/:id#main-key`） | 有，且新版本支持 RFC 9421 | 需按 peer 选择 cavage/RFC9421；`Host`/redirect 行为（`:104-105`）要重新验证 |
| 入站验签 + digest | `ActivityPubServerService.ts:175-354`；`InboxProcessorService.ts:113-265` | 有 | Sharkey 的 `(request-target)` **含/不含 query 双尝试**（`APSS:239-260`）、keyId 大小写、`acct:` keyId 拒绝（`Inbox:119-122`）、签名者 host == activity.id host（`:256-261`）全部是私有策略 |
| RFC 9421 | **全仓 0 命中**（只支持 draft-cavage，`@peertube/http-signature@1.7.0`） | Fedify 0.7+ 支持（版本待考证） | 生态仍是 cavage；引入即需**双栈**，不是替换 |
| actor key 轮换 | `findPublicKeyByKeyId/UserId`（`ApPersonService.ts:1061-1069`）+ 验签失败重取（`APSS:264-271`、`Inbox:170-176`） | 有 key 概念，无"失败→重取"策略 | 自写 ~40 行 + 速率限制（现状 TODO 未做） |
| DELETE / Undo | `ApInboxService.ts:518-597`（note/actor）、`:696-819`（undoFollow/Like/Block/Accept/Announce） | 只给 dispatch | 全是 Misskey 业务（Tombstone、退订、reaction 删除），0 覆盖 |
| Announce / fanout | `ApInboxService.ts:313-426`（含二级 Announce 展开）；`ApRendererService.ts:108-142` | `sendActivity` 能算 recipients | `Network`、relay 双投、`renderAnnounce` 仅 public（`Renderer:124`）要自写（~80 行） |
| relay | `RelayService.ts:47-132`、`Inbox:278-281`、`Renderer:227` | 无 | 全私有，~130 行原样保留 |
| move / migration | `ApInboxService.ts:860`；`ApPersonService.ts:1002-1045`（10 次上限、`alsoKnownAs` 双向、14 天冷却 `:839-846`） | 无 | 全私有 |
| blocklist | `UtilityService.ts:82-89,222-233,305`；入站三处 | 有域名 blocklist 概念 | 无软件级停投、无 PSL 后缀语义、无 `federation: specified` |
| 自定义 context / 未知 extension | `contexts.ts:540-618`；`PRELOADED_CONTEXTS:613-618`；loader 仅 http(s)（`JsonLd:190-213`） | Fedify 用自有 vocab，非 jsonld.js；不支持任意 JSON-LD context | `_misskey_*` 需定义自定义 vocab/`defineObject`；未知扩展会被**丢弃**而非透传 → 与"尽量保留功能"冲突（这是最大单点风险） |
| 重试 / 存储抽象 | BullMQ：custom backoff、`removeOnComplete 7d`、`deduplication: activity.id`（`QueueService.ts:368-470`）；410→`UnrecoverableError`（`DeliverProcessor:83-93`）；整条链路与 instance chart/AP log 耦合（`Inbox:82-101,275`） | KvStore + MessageQueue（Postgres/Redis/AMQP/内存） | 需 **MessageQueue adapter 包 BullMQ**，或换队列并重接 charts/stats/AP log；语义（去重窗口、死信、并发）必须重新定义 |
| 对象模型 | TypeORM 实体驱动，AP 对象只是渲染产物（`ApRendererService` 注入 20+ repository） | Fedify 以 AP object 为一等公民 | 需要双向 vocab↔entity 映射层；这也是接线成本的主要来源 |

## 4. 用库能删掉多少 LOC

| 项 | 现状证据 | 乐观 | 保守 | 说明 |
|---|---|---|---|---|
| 签名/摘要原语 | `ApRequestService.ts:44-140`(100)、`APSS:175-354`(180)、`InboxProcessor:168-252`(90) | 330 | 240 | 策略判断（含/不含 query、key 重取、host 校验）**删不掉** |
| WebFinger/NodeInfo 样板 | `WellKnown:49-113`、`Nodeinfo:43-51` | 90 | 40 | Sharkey 自定义 metadata 必须原样输出 |
| 集合分页样板 | `APSS:357-708` 中 ~120 | 120 | 60 | DB 查询仍要写，库只给 Collection 对象 |
| Inbox 类型分发表 | `ApInboxService.ts:156-192` | 30 | 0 | handler 语义仍在 |
| deliver 收件人集合 | `ApDeliverManagerService.ts:128-194` | 50 | 20 | `Network` 保留 |
| `JsonLdService`（RsaSignature2017） | `JsonLdService.ts:1-261` | **0** | **0** | Fedify 不实现 LD Signatures；默认 `attachLdSignatureForRelays=true` |
| 类型/context 骨架 | `type.ts`+`contexts.ts` 1,096 | 280 | 190 | 接口可生成，私有 term 仍要写 |
| **合计** | | **900（8.9%）** | **550（5.4%）** | 折 **11 / 6 人日** |

**接线新增**（不算删除）：MessageQueue/KvStore↔BullMQ/Redis 适配 5–8 人日；vocab↔TypeORM 双向映射 8–14 人日；自定义 context + 未知扩展策略调研 3–8 人日 ⇒ **+16~30 人日**。

## 5. 人日

### 5.1 净人日表（模块 × 分层）

| 模块 | L1 人日 | L2 人日 | L3 人日 | 小计 |
|---|---|---|---|---|
| A 序列化/context | 4.6 | 2.1 | 0 | **6.7** |
| B Inbox | 0 | 5.6 | 5.6 | **11.2** |
| C Actor | 0 | 6.1 | 2.5 | **8.6** |
| D Note/对象 | 0 | 8.2 | 2.3 | **10.5** |
| E 解析/HTTP/签名/LD | 0.5 | 2.3 | 20.5 | **23.3** |
| F Fanout | 0 | 2.3 | 0.7 | **3.0** |
| G Audience | 0 | 0.9 | 0 | **0.9** |
| H 路由 | 0.8 | 2.7 | 7.6 | **11.1** |
| I .well-known/Nodeinfo/Feed | 1.1 | 0.6 | 0 | **1.7** |
| J 实例元数据 | 0.2 | 1.7 | 0 | **1.9** |
| **基础合计** | **7.2** | **32.5** | **39.2** | **78.9** |

### 5.2 场景（假设：1 名非常熟悉 Sharkey 的高级 Node 开发者；非并行；不含产品/QA/运维）

| 路径 | 基础 | 测试 | 联调 | 乐观 | 现实 |
|---|---|---|---|---|---|
| **A 手写移植（推荐基线）**：按现有行为 1:1 重写，只换框架 | 78.9 | +40% (31.6) | +15% (16.6) | **127** | **159** |
| **B Fedify 全接管** | 82.9（乐观）／102.9（现实：替换仅省 6、接线 30） | +40% | +15% | **134** | **207** |
| **C 只换签名原语**（cavage→`activitypub-http-signatures`/RFC9421 库） | 76.2 | +40% | +15% | **123** | **154** |

乘数口径：**乐观 = ×1.40 × 1.15**（题给比例）；**现实 = ×1.55 × 1.30**（测试面 55%、联调 30%，因真实联邦联调上不封顶）。

**区间结论**：路径 A/C **乐观 123–127 人日、现实 154–159 人日**；Fedify 全接管乐观 134、现实 207。若不计入灰度期运维，建议再加 15–25 人日观察窗。

## 6. 五大风险

1. **协议差异数月后才暴露（最高）**。`APSS:239-260` 的"签名串含/不含 query 各试一次"、`Inbox:181-252` 的 LD-Signature 回退、keyId 大小写、`acct:` 前缀拒绝——这些都没有规范依据，是十年 peer 磨合的产物。重写时被当成"脏代码"清理，症状是某几个实例**静默停止互通**，且只在特定软件版本/特定请求路径上出现。
2. **Fedify 的"丢弃未知属性"与私有扩展冲突**。`_misskey_*`、`quote` 三写、`Emoji` tag、`featured`、reaction 全靠未声明 term 传递；Fedify 不走 jsonld.js、不支持任意 context，未知属性会被 vocab 层吞掉。若不用自定义 vocab 全量建模，等于**功能静默丢失**（表现为远端看不到 CW/quote/自定义 emoji）。
3. **LD Signatures 无替代**。`attachLdSignatureForRelays` 默认 true（`config.ts:500`），中继转发依赖 `RsaSignature2017`；Fedify 不实现。丢掉它 = relay 转发的活动在开启 authorized-fetch 的实例上全部被拒。必须保留 `JsonLdService` 261 LOC + `jsonld` 依赖（这也是 §4 乐观删除额的主要扣减项）。
4. **队列/重试语义迁移**。BullMQ 的 `deduplication: activity.id`、custom backoff、`removeOnComplete 7d`、410→`UnrecoverableError`（`DeliverProcessor:83-93`）与"先刷新实例元数据再投"（`DeliverProcessor:67`）共同决定了**不重复投递、不死循环、不雪崩**。换成 Fedify 的 MessageQueue 后这些要重新定义；错配的典型故障是重复投递风暴或活动静默丢件，且难以观测（AP log 也在旧链路里）。
5. **安全加固回归**。`ApUtilityService` 的 PSL authority 校验、`secureResolve(sentFromUri)`、JSON-LD 禁止指令、`HttpRequestService` 私网拦截、`fetchDocument` 的 `validateContentTypeSetAsJsonLD`、blocklist 后缀匹配——这些是 Sharkey 相对上游的加固，任何通用框架都不自带。漏一处即 SSRF/身份欺骗/内存耗尽（`@graph` 展开）回归，且单元测试很难覆盖。

## 7. 复用什么 / 丢弃什么

**复用（作为规格与数据模型，不重写逻辑）**
- `type.ts`（478）与 `misc/contexts.ts`（618）：私有 term 的**唯一权威定义**，可直接搬，或转成 Fedify 自定义 vocab 的对照表。
- `ApRendererService` 的字段映射与 `to/cc` 可见性判定（`:397-583, 587-716`）：这是 Sharkey 语义的"输出契约"。
- `ApInboxService` 的 15 个 handler（`:102-867`）当作验收用例清单 + 语义参考实现。
- `ApPersonService` 的 move 状态机（`:1002-1045`）、`ApNoteService.getQuote`（`:703-769`）、`ApAudienceService`（整文件）。
- 现有测试：`test/unit/activitypub.ts`（947）、`test/unit/ap-request.ts`（172）、`test/unit/core/activitypub/ApUtilityService.ts`（476）、`test/e2e/fetch-validate-ap-deny.ts`、`test/e2e/move.ts`、`test/e2e/nodeinfo.ts`。
- 依赖与配置：`jsonld@8.3.3`（LD-Sig 必需）、`@peertube/http-signature`（可替换）、`config.attachLdSignatureForRelays`。

**丢弃（换框架后不再自写）**
- NestJS DI/`bindThis`/`@Inject` 样板（范围内构造器与装饰器约 800 行，属 L1，已计入但重写即消失）。
- `ApRequestService` 手写签名（`ApRequestCreator` 44-140）→ 换签名库。
- `ActivityPubServerService` 的 fastify 路由与 15 处 `federation === 'none'` 重复短路（`:284,361,462,560,612,822,872,973,1004,1018,1034,1056,1084,1111`）→ 换框架中间件/守卫。
- `ApDeliverManager` 的 recipe 抽象（`:18-194`）→ 换成"收件人解析 + 批量投递"直白实现，只保留 `Network` 配方。
- `HttpRequestService` 的 agent/DNS 缓存样板（若新框架/undici 自带分流，仍需保留私网拦截策略）。

**不要丢**：`ApUtilityService`、`JsonLdService`、`misc/validator.ts`、`UtilityService` 的联邦策略、BullMQ 的去重/重试参数——它们承载了 §6 的 1/3/4/5 号风险。
