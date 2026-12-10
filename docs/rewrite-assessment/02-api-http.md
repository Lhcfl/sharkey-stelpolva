# 02 · HTTP/API/鉴权/流式层重写成本

> **范围**：`server/api/**` 51,327 + `ServerService` 340 + `ServerUtilityService` 216 + `FileServerService` 696 + `HealthServerService` 93 + `SkRateLimiterService` 408 + `server/web/*.ts` 1,859 + `server/web/views/*.pug` 722 + `server/oauth` 152 + `misc/fastify-*` 33 + 限流/错误胶水 419 + `misc/errors` 167 = **56,432 LOC / 约 600 文件**（不含 AP 路由服务 1,158、WellKnown 223、Nodeinfo 166，已归 01 报告）。
> **口径**：L1 400 / L2 150 / L3 60 LOC/人日；+40% 测试、+15% 联调。方法：只读 `wc`/`rg`/`read`，未 build/未起服务/未联网。LOC 均为 `wc -l`（`cat|wc` 口径，均按文件少算 1 行内）。
> **"薄"判定启发式**：`exec` 体 ≤30 行 且 `this.x.y()` 调用 ≤4 且无事务/流/循环/JSON-LD。**未验证**项已标注。

## TL;DR

1. **本层最重要的一个事实**：451 个端点文件 **0 个 `import 'fastify'`**、451 个全部 `import '@nestjs/common'`；全后端 **0 个 `@Controller`/Guard/Interceptor/Pipe/Reflector/SetMetadata`**，Nest 只被 `NestFactory.createApplicationContext()`（`boot/common.ts:35`）当作纯 DI 容器用，连 HTTP adapter 都没挂。→ **HTTP 适配集中在 1,937 LOC**（`ApiCallService` 452 + `ApiServerService` 232 + `endpoint-base` 74 + `endpoints.ts` 124 + `endpoint-list` 467 + `EndpointsModule` 32 + `ServerService`/`ServerUtilityService` 556），加插件/错误胶水约 170 行，不在 42k 端点里。
2. 因此成本极不对称：**A 保留 Nest ≈ 0–5 人日；B 去 Nest、留 Fastify ≈ 65–80；C Hono+zod ≈ 135–160；D Elysia 不适用**。而"把 API 层 1:1 全部重写一遍"（换不换框架都要付的极端上限）是 **基础 402 / 乐观 647 / 现实 743 人日**（§7），那个数字不是"换框架的价格"。
3. **框架样板只有 2,680 LOC ≈ 6.7 人日（占全层 4.7%、占工期 1.7%）**。想同时把 16,498 LOC 的 schema 声明从自研 JSON-Schema 迁到 zod，是 **+41 人日**的纯转写，净倒亏；TypeBox 是唯一的零转写选项（它本身就是 JSON Schema）。
4. **真正不能动的契约**：`error.id` UUID（前端 81 处硬编码分支）、只认 200/204（`misskey-js/src/api.ts:130`）、`?i=` 与 `Authorization: Bearer` 双通道、WS `{type,body}` 信封 + 4001/4003/4029 关闭码、`Date`→ISO 字符串、`sinceId/untilId`（78/81 处）。
5. **结论：不值得为了 HTTP 层换框架**。Fastify 5.8 已在位，缺的只是 HTTP 层的类型安全，而那是 TypeBox + `@fastify/type-provider-typebox` 一天的事，不是换框架的事。

## 1. 端点数 × LOC 分布

`rg` 统计：**451** 个 `extends Endpoint<typeof meta, typeof paramDef>`；`endpoint-list.ts` 注册 **452** 条路由（`admin/delete-account` 是 `admin/accounts/delete` 的别名，`endpoint-list.ts:27,48`）。目录 41,819 LOC，中位 79 行、p90 137、max 830（`admin/update-meta.ts`）、min 35。**声明占 40%**：meta 12,114（errors ≈3,117、res ≈4,331）+ paramDef 4,384；执行体 25,322。

meta 旗标分布：`requireCredential:true` **343**（+1 可选）、`requireModerator` **77**、`requireAdmin` **17**、`requiredRolePolicy` **36**、`kind` 权限域 **305**、`secure`（只允许原生 token）**57**、`prohibitMoved` 56、`cacheSec` 26、`requireFile` **1**（`drive/files/create`）、显式 `limit` **339**（余 112 走默认 10 次/秒），其中 bucket 型 43 / 旧式窗口 275。`errors` 块 251 个、**515 个 UUID**。

| 域 | 端点 | LOC | 均 | 薄 | 实质 | 均执行体 | 备注 |
|---|---|---|---|---|---|---|---|
| admin | 112 | 10,236 | 91 | **61** | 51 | 28 | 61 薄的一大半是 `admin/*/list`、`*/delete`；3 个巨型文件 `update-meta` 830 / `meta` 816 / `i/update` 744 全是 schema |
| notes | 41 | 5,952 | 145 | 9 | **32** | **60** | 全层最贵：`create` 409、`edit` 461、timeline 系列含可见性/分页 |
| i（账号） | 61 | 5,590 | 92 | 31 | 30 | 28 | 含 2FA 8 个、registry 10 个、import/export 16 个（多为流式写文件） |
| users | 30 | 3,163 | 105 | 7 | 23 | 33 | `users/notes`、`users/search` 实质 |
| (根) | 26 | 2,189 | 84 | 12 | 14 | 22 | `meta`、`stats`、`ping`、`reset-db` 等 |
| chat | 24 | 1,595 | 66 | 8 | 16 | 16 | 薄，但 24 个端点 × 4 消息类型 |
| drive | 17 | 1,560 | 92 | 2 | 15 | 28 | 唯一 multipart 端点 + 配额/直链 |
| channels | 13 | 1,077 | 83 | 4 | 9 | 25 | |
| following/blocking/mute/renote-mute | 19 | 1,685 | 89 | 5 | 14 | 24 | 典型薄 CRUD，全靠 `QueryService` |
| clips/gallery/flash/pages | 36 | 2,961 | 82 | 8 | 28 | 24 | `pages` 有 blocks 校验 |
| federation/ap/sw/invite | 17 | 1,638 | 96 | 6 | 11 | 27 | `ap/*` 均执行体 89 行（签名/转发） |
| charts/hashtags/reversi/antennas/roles/app | 37 | 2,740 | 74 | 16 | 21 | 20 | `charts` 11/12 是薄查询 |
| auth/miauth/v2/notifications | 11 | 840 | 76 | 5 | 5 | — | |
| 小域（stpv/promo/my/username/announcements/email-address/bubble-game） | 7 | 594 | 85 | 6 | 1 | — | `stpv/reactions-stat`、`notes/make-private*` 是 fork 私有（含一个可疑命名 `endpoints/notes/make-private-many-count`，按 `endpoint-list.ts:17` 原样注册） |
| **合计** | **451** | **41,819** | **93** | **180 (40%)** | **271 (60%)** | **29** | |

## 2. 框架耦合度与样板比例

| 耦合面 | 实测 | 证据 |
|---|---|---|
| NestJS HTTP 能力 | **完全未用** | `@Controller`/`UseGuards`/`CanActivate`/`NestInterceptor`/`UsePipes`/`Reflector` 各 0 命中；`NestFactory.createApplicationContext` 无 adapter（`boot/common.ts:35`） |
| NestJS DI | **全部耦合点** | 508 `@Injectable()`、536 `@Inject(DI.x)`、1,803 构造器参数、93 个 `DI` symbol（`di-symbols.ts`）、7 个 `@Module`、动态 provider `ep:<name>`（`EndpointsModule.ts:13` + `ModuleRef.get` 于 `ApiServerService.ts:76`）、46 文件实现生命周期钩子 |
| Fastify | **只在外壳** | 端点层 0 引用；`fastify.all` 循环注册（`ApiServerService.ts:71-118`）、29 处 `register`、13 处 `addHook`、`fastify-raw-body`（`ServerService.ts:106`）、`@fastify/{static,cors,multipart,view,http-proxy,accepts}`、自定义路由约束 `apOrHtml`（`ActivityPubServerService.ts:751`） |
| 可消灭样板 | **2,680 LOC ≈ 4.7%** | 508 `@Injectable` + 536 `@Inject` + 520 构造器括号 + 511 nest import + 209 `@bindThis` + ~400 DI/bindThis import 行；端点文件内即 4,371/41,819 ≈ 10.5% |

**"换不换都得重写"的行为代码**（占 65%；另 29% 是声明契约、5.5% 是框架样板）：451 个执行体（25.3k）、`ApiCallService` 的 452 行策略引擎（鉴权/限流/角色/权限域/参数强制转型/错误映射/IP 记录，`ApiCallService.ts:302-451`）、`SkRateLimiterService` 408、stream 3,435、`FileServerService` 696、`ClientServerService` 983+722 pug、mastodon 2,989。
**"纯框架样板"**（占 4.7%）：DI 注解与 import；另有 413 LOC 手写 OpenAPI 转换（`openapi/gen-spec.ts` 226 + `schemas.ts` 114 + `errors.ts` 73）—— 这是**资产**（`@fastify/swagger` 未使用，spec 由自研生成器从同一份 `paramDef` 产出），不是负债。

## 3. 候选框架对比

| 维度 | A 保留 Nest（只换 ORM/队列） | **B Fastify-native（去 Nest）** | C Hono on Node + zod-openapi | D Elysia |
|---|---|---|---|---|
| request/response 类型安全 | 弱（`SchemaType<Ps>` 类型级推导 + Ajv 运行时；fastify 泛型手写） | 可原地升级 TypeBox（`Schema` 去 4 个私有 kw 后即 JSON Schema，写 50 行适配器） | 强（zod 一等公民） | 强 |
| schema 迁移量 | 0 | **0**（保留自研 DSL；可选 TypeBox 渐进） | **16,498 LOC 转写** + `optional/nullable/ref/selfRef` 语义映射 | 同 C |
| multipart 上传 | 原生（`@fastify/multipart` 9.4 + 临时文件，`ApiCallService.ts:188-245`） | 原生 | **缺口**：`c.req.parseBody()` 全量缓冲到内存，需自写流式落盘 | 部分 |
| raw body（HTTP Sig） | 原生（`fastify-raw-body@5`，`ServerService.ts:106`；`ActivityPubServerService.ts:815`） | 原生 | **缺口**：需中间件先 clone/缓冲，`c.req` 语义不同 | 缺口 |
| WebSocket（`?i=` 鉴权/子协议/心跳/关闭码） | `ws` + `noServer` + `server.on('upgrade')`（`StreamingApiServerService.ts:103-160`，空 subprotocol、4000-4029 关闭码、应用层 `{type:'ping'}` + WS 层 ping 双心跳） | 原样保留（`ws` API 不变） | `hono/ws` 或手写 upgrade；关闭码/心跳需复刻 | Bun 原生 WebSocket，`ws` 语义差异最大 |
| 错误体兼容（`error.id/info/kind`、status 映射） | 保留（`ApiCallService.ts:68-96` + `error.ts`） | 保留 | 需重写同语义中间件（`200/204` 之外都是错误，`misskey-js/src/api.ts:130`） | 同 C |
| OpenAPI 生成 | 自研（ok） | 保留，或换 `@fastify/swagger` + TypeBox 双收益 | zod-openapi（但 misskey-js 生成链要重验） | 内置，但需重验 |
| 限流 | `SkRateLimiterService` 自研（Redis 漏桶 + 角色因子 + 锁定，408 行） | 保留 | 保留（与框架无关） | 保留 |
| CORS / trust proxy | `@fastify/cors` + `trustProxy:true`（`ServerService.ts:91`） | 原生 | `hono/cors`，代理信任需手配 `getConnInfo` | 部分 |
| pug SSR（17 视图） | `@fastify/view` | 原生 | **缺口**：无 `@fastify/view`，需手写 `res.end(pug.render(...))` | 缺口 |
| static / 缓存头 / range | `@fastify/static` 5 处注册 + `immutable`/`maxAge`（`ClientServerService.ts:233-300`） | 原生 | `serveStatic` 可用，range/immutable 需核对 | 有 |
| 路由约束（同 URL 按 Accept 分流 AP/HTML） | 原生 `addConstraintStrategy` | 原生 | **缺口**：无 route constraints，需 `c.req.header('accept')` 手写三处 | 缺口 |
| graceful shutdown | `BeforeApplicationShutdown` + `fastify.close()`（`ServerService.ts:316-337`） | 手写 signal → 先 detach WS 再 close | 手写 | 手写 |
| **净结论** | 省不了任何东西，但也不添风险 | **唯一性价比为正：缺口 0** | 收益（类型）可被 B+TypeBox 覆盖 90%，代价 40+ 人日 + 4 个补齐项 | Bun 运行时依赖、`ws`/`@fastify/*` 生态不可平移 → 排除 |

## 4. 迁移缺口清单（C/D 才需要补，B 为零）

1. **multipart → 临时文件**：`ApiCallService.handleMultipartRequest`（`:188-245`）`request.file()` → `stream.pipeline` 落盘 → `truncated` 判 413 → 清理；语义含"无 multipart 报 400"、"token 从 field `i` 取"。
2. **raw body 与 body parser 冲突**：AP inbox 需要原字节算 `Digest`（`ActivityPubServerService.ts:336-342`），与 JSON parser 并存靠 `rawBody:true` 逐路由开启。
3. **Accept 路由约束**：`/notes/:note`、`/users/:user`、`/@:acct` 三处同路径双表示。
4. **WS 全语义**：空子协议、`?i=` + Bearer、`{type,body}` 信封、`{type:'connect',body:{channel,id,params,pong}}`、连接级 `MaxChannelsPerConnection=32`/`MaxSubscriptionsPerChannel=512`/`SocketConnectRateLimit`/`MaxConnectionsPerClient`、30s 清扫定时器、`backlog=511`（`Connection.ts:44-67`、`StreamingApiServerService.ts:120-160`）。
5. **`fastify.server.on('error')` 的 EACCES/EADDRINUSE → cluster `listenFailed`**（`ServerService.ts:277-300`）。
6. **pug + `sendFile` + 5 组 static + dev 期 `@fastify/http-proxy` 到 Vite**（`ClientServerService.ts:226-300`）。
7. **健康检查的自定义探针**（redis 6 池/DB/Meili，`HealthServerService.ts`）。
8. `@fastify/cookie` 已声明但 src 无引用 —— 疑似死依赖（**未验证**用途）。

## 5. 契约硬约束（前端/misskey-js 实际依赖）

| 契约 | 证据 | 破坏后果 |
|---|---|---|
| 只有 **200**（有体）/ **204**（void）/ 其他=错误 | `misskey-js/src/api.ts:130`；前端 `utility/misskey-api.ts:77-90` | 返回 201/206/304 会被当错误 reject；204 会被解释成 `undefined` |
| 错误体 `{error:{message,code,id,kind?,info?}}` | `ApiCallService.ts:250-263` | 缺字段 → 前端 dialog 显示 `undefined` |
| **`error.id` UUID 是行为契约** | 前端 81 处 UUID；`accounts.ts:94,99,109,119`、`utility/upload.ts:113,119`、`pages/install-extensions.vue:97`；`os.ts:53-85` 按 `code` 分支 | 改 id → 特定错误提示/重试逻辑静默失效 |
| HTTP status 映射 | 401（+`WWW-Authenticate: Bearer realm="Misskey"`）、403 permission、400 client、429 限流、500 默认；GET 非 `allowGet` → 405；未知路径 → 404 + `UNKNOWN_API_ENDPOINT` | `ApiCallService.ts:68-96`、`ApiServerService.ts:108,219-228` |
| 限流响应头 | `X-RateLimit-Clear/Remaining`、429 时 `Retry-After`/`X-RateLimit-Reset`（`rate-limit-utils.ts:145-161`） | 客户端退避失效 |
| `?i=<token>` + Bearer 双通道；`Cache-Control: private, max-age=0` 默认、`cacheSec` 覆盖、`X-Robots-Tag: noindex` | `ApiCallService.ts:154-172` | 缓存/CDN 行为漂移 |
| 分页 `sinceId/untilId`（78/81 处）、`offset` 27、`sinceDate/untilDate` 14、`limit` 默认 10 上限 100（101 处）/500（12 处） | 端点 paramDef；前端 `pages/chat/room.vue:242`、`components/MkDrive.vue:596` | 缺键→无 `?`→静默不生效 |
| `Date` → ISO 字符串（无自定义序列化器，靠 `JSON.stringify`） | `new Date(note.createdAt)`：`boot/main-boot.ts:259`、`MkDateSeparatedList.vue:62` | 时间戳/number 会 `Invalid Date` |
| 嵌套 `user: UserLite` 对象（不是 `userId`） | `models/json-schema/note.ts:57-60`；前端 `appearNote.user.name`（`get-note-menu.ts:327`） | 需二次请求或白屏 |
| WS 消息格式 | `streaming.ts:170-200`（`{type:'channel',body:{id,type,body}}`、`{type:'ping'}`→客户端 `pong`）、`_connected_`/`_disconnected_` 事件、`/streaming?i=&_t=` | 时间线不刷新、心跳被判死 |
| OpenAPI→类型链 | `gen-spec.ts` → `built/api.json` → `misskey-js/generator/src/generator.ts:444`（openapi-typescript）→ `src/autogen/*`；`res` schema 仅 **269/451** 端点声明 | 换 schema 方言会让 autogen 的 `optional/nullable` 漂移（编译期报错是好事，静默漂移才是灾难） |

**静默破坏高发区**：① 响应体 `null` vs 键缺失（`optional` 语义）；② `res` schema 没覆盖的 182 个端点，任何"顺手补 schema"都可能改变类型；③ 错误 id/status 组合；④ 分页是否包含边界 id（含/不含）。

## 6. 鉴权与安全结论

- **MiAuth**：极薄 —— `miauth/gen-token`（136）+ `POST /miauth/:session/check`（`ApiServerService.ts:192-217`）+ `AccessToken` 表（`session`/`fetched` 字段）。自研成本已付，重写收益 ≈0。
- **OAuth2**：**152 行壳**，`/oauth/authorize` 只是 base64 解 `client_id` 后 302 回前端；`/oauth/token` 直接委托 megalodon（`OAuth2ProviderService.ts:118-150`）。不是真实现，换标准库（oidc-provider）反而会引入 schema/scope 迁移 —— **不值得**。
- **Passkey**：`SigninWithPasskeyApiService` 183 + `@simplewebauthn/server 13.2`，只是 challenge 存取与 verify 包装，标准库已在用。
- **2FA/TOTP**：8 个 `i/2fa/*` 端点 + `SigninFlowResponse` 状态机（`password → totp → passkey → captcha`，`SigninApiService.ts:80-180`），另有 6 种 captcha（hcaptcha/mcaptcha/recaptcha/turnstile/friendly/test）在 `SignupApiService.ts:99-131`。
- **权限模型是真正不可替换的部分**：**106 个 `kind` scope**（`const.ts:86`）+ `secure` 原生 token（57 端点）+ `requiredRolePolicy`（36）+ 角色策略（`RoleService`）。换 Auth.js/oidc-provider 需重建"access token → app permission → endpoint kind"三层映射，且要与 `attachCallerId` 的降权逻辑对齐（`AuthenticateService.ts:84-95`）—— **风险 >> 收益，保留自研**。

## 7. 人日表

### 7.1 全量 1:1 重写（换框架与否都要付；用于给 C/D 路径封顶）

| 模块 | LOC | L1 | L2 | L3 | 人日 |
|---|---|---|---|---|---|
| A 端点声明（meta 12,114 + paramDef 4,384） | 16,498 | 11,549 | 4,949 | 0 | **61.9** |
| B 薄执行体（180 文件） | 6,870 | 6,180 | 690 | 0 | **20.1** |
| C 实质执行体（271 文件） | 18,452 | 0 | 12,916 | 5,536 | **178.3** |
| D API 核心策略（ApiCall/endpoint-base/error/endpoints/list/module/logger/Getter） | 1,315 | 0 | 315 | 1,000 | **18.8** |
| E 路由/启动/插件（ApiServer + Server + ServerUtility） | 788 | 332 | 300 | 156 | **5.4** |
| F 鉴权/登录/2FA/passkey（不含 `endpoints/auth` 554，已在 A–C 内） | 1,088 | 0 | 600 | 488 | **12.1** |
| G 限流（SkRateLimiter + rate-limit-utils） | 569 | 0 | 200 | 369 | **7.5** |
| H 流式（server 383 + Connection 809 + WebSocketUser 375 + 19 频道 1,868） | 3,435 | 0 | 1,635 | 1,800 | **40.9** |
| I Mastodon 兼容 | 2,989 | 800 | 1,500 | 689 | **23.5** |
| J OpenAPI 生成器 | 449 | 300 | 149 | 0 | **1.7** |
| K 文件服务/健康检查 | 789 | 0 | 400 | 389 | **9.2** |
| L Web/SSR + pug + UrlPreview + Feed | 2,581 | 1,000 | 1,300 | 281 | **15.9** |
| M OAuth2 | 152 | 0 | 152 | 0 | **1.0** |
| N 错误/misc 胶水 | 458 | 0 | 200 | 258 | **5.6** |
| **合计** | **56,433** | **20,161** | **25,306** | **10,966** | **401.9** |

| 场景 | 基础 | 测试 +40% | 联调 +15% | 结果 |
|---|---|---|---|---|
| 乐观 | 401.9 | 160.8 | 60.3 | **647** |
| 现实（测试 55%/联调 30%/返工 10%） | 401.9 | 221.0 | 120.6 | **743** |

### 7.2 样板节省（负值，仅当真的换掉 Nest 才成立）

| 项 | LOC | 层 | 节省人日 |
|---|---|---|---|
| DI/装饰器/构造器/import/`@bindThis`（本层 508+536+520+511+209+~400） | −2,680 | L1 | **−6.7** |
| 手写 spec 转换（若换 `@fastify/swagger`+TypeBox） | −413 | L1/L2 | −1.6 |
| **小计（B 路径可享）** | **−3,093** | | **−8.3** |
| 反例：schema DSL → zod 转写（C/D 路径） | +16,498 | L1 | **+41.2** |
| 反例：C/D 缺口补齐（§4 第 1–8 项） | — | L3 | **+25~35** |

### 7.3 三条路径的真实价格（"换框架"而非"重写 API"）

| 路径 | 内容 | 人日 | 说明 |
|---|---|---|---|
| **A 保留 Nest** | 只做 ORM/队列/AP 内部替换，HTTP 层不动 | **0–5** | 唯一代价是 `@Inject(DI.db/db-pool)` 与新 ORM 接线（属 03 报告） |
| **B 去 Nest、留 Fastify** | 重写 1,937 LOC 适配层 + 170 胶水（L3，35）+ 手写 DI 容器替代 93 symbol/1,083 `@Inject`/46 生命周期/动态 `ep:` provider（15–20）+ 451 端点回归（20–30）+ 插件/bootstrap 复刻（5–10）− 样板 8.3 | **65–80** | 端点文件近乎零改动（只删注解），**缺口 0** |
| **C Hono + zod-openapi** | B 的全部 + schema 转写 41 + 缺口 25–35 + misskey-js autogen 重验 10 | **135–160** | 类型收益可被 B+TypeBox 覆盖 |
| **D Elysia** | Bun 运行时依赖（`@elysiajs/node` 存在但 `ws`/`@fastify/*` 不可平移）、生态与 `ws`/pug/static 语义差异最大 | **≥160** | 排除 |

**假设**：1 名非常熟悉 Sharkey 的高级 Node 开发者；非并行；不含产品/QA/运维；不含 DB 迁移；不含 core services（属 03）；不含灰度期观察窗（+15~25）。

## 8. 五大风险

1. **静默契约漂移（最高）**：`error.id`（515 个 UUID，前端 81 处硬编码）、`200/204` 唯一性、`Date`→ISO、`optional` 与 `null` 的区分、分页边界。**没有运行时响应校验**（`endpoint-base.ts` 只校验入参，`res` schema 仅用于 OpenAPI），所以破坏不会报错，只会表现成"某个按钮没反应/某条错误提示错位"。
2. **丢 Nest 的真实成本在 DI 容器不在 HTTP**：93 个 symbol、1,083 处 `@Inject`、46 个文件的生命周期钩子（`BeforeApplicationShutdown` 里是"先 detach WS 再 close HTTP"的顺序，`ServerService.ts:316-337`）、`ModuleRef.get('ep:'+name)` 动态 provider。手写容器最常见的失败是**漏 shutdown / 循环依赖**，表现为进程不退出、BullMQ 任务丢失。
3. **451 端点的回归面**：现有 e2e 有 24 文件 / 838 处 `api()` 调用（`test/e2e/**` 12,218 LOC），但集中在 happy path；错误路径（限流、角色策略、passkey、`secure` token）、`admin` 112 个端点覆盖薄。任何"顺手重构"都会留下无人守的角落。
4. **Fastify 生态里"已经解决"的硬骨头**：Accept 路由约束（3 处）、raw body（AP inbox）、multipart→临时文件、static 的 `immutable`/range、`@fastify/view`+pug（17 视图）、dev 期 Vite 代理、`EACCES/EADDRINUSE` cluster 上报。逐个补都是 L3，且**只有生产/联邦流量能暴露**。
5. **OpenAPI → misskey-js 类型链断裂**：`paramDef/res` 是唯一事实源，经 `gen-spec.ts` → `api.json` → openapi-typescript 生成 `src/autogen/*`。换 schema 方言后 `optional/nullable/ref/selfRef` 语义若映射不严，生成的 TS 类型与真实响应错位：编译期不报错的地方（`any`/可选字段）就是运行期白屏。

## 9. 一句话结论

**HTTP 层已经是 Fastify 5，Nest 只是个 DI 容器；换框架在端点层能省的只有 3,093 LOC ≈ 8 人日，而验证 451 个端点 × 269 份 res schema × 515 个 error id 的回归面要 20–30 人日。** 若目标是类型安全，`TypeBox + @fastify/type-provider-typebox` 在 B 路径内 1–2 天即可拿到 Hono+zod 90% 的收益，不需要动框架。
