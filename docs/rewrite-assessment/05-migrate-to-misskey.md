# 05 · 数据库 migrations 差异与「迁到 Misskey」可行性评估

> **范围**：本仓库 `packages/backend/migration/**`（420 个 migration）vs 上游 `misskey-dev/misskey` **2026.10.1**（349 个 migration）。
> **口径**：只读静态分析。没有拉起任何实例、没有连接任何数据库；Misskey 侧用 `git clone --depth 1 --filter=blob:none --sparse` 只取 `packages/backend/migration`、`packages/backend/src`，TypeORM 1.1.2 的 `MigrationExecutor` 从 unpkg 取源码核对。`node` 版本、PG 实际版本、站点 DB 的真实表规模均**未验证**。
> **结论先行**：DB schema 层面**可以**从本 fork 原地切到 Misskey（核心数据不丢），但有 **2 处迁移冲突必须打补丁**、**1 个应用层硬阻塞（argon2 密码）**，以及一批 **Sharkey 独有语义/数据会失效或孤儿化**。对「大站点」，真正贵的不是 DDL 数量，而是密码兼容、moderation 语义映射、索引/锁的维护窗口和演练。

---

## TL;DR

1. **基线**：本 fork 的 Misskey 迁移历史停在 **2025-04-23**（`1745378064470-composite-note-index`）。此后 Sharkey 自己往前走了（102 个 fork 独有 migration），Misskey 也往前走了（31 个）。
2. **切换时会执行 31 条 Misskey migration**。其中 **第 1 条 `1695901659683-note-updated-at` 必然失败**（向 `note` 加已在 Sharkey 中存在的 `updatedAt`），整个 migrate 中止。把 `NoteUpdatedAt1695901659683` / `RevertNoteEdit1696388600237` 两条标记为已执行（或在 Misskey 迁移目录里删掉这两个文件）后，**剩余 29 条经逐条核对均可在 Sharkey DB 上执行**（29 条里 3 条需要关注锁/耗时）。
3. **schema 差异是「加法」而不是「减法」**：Misskey 2026.10.1 需要的列/表，除这 31 条迁移带来的之外，本地 DB 全都有；fork 多出来的列全部 nullable 或带 DB 默认值，不会破坏 Misskey 的 INSERT。实体层逐列比对只发现 11 个实体文件有差异（见 §5）。
4. **最严重的应用层阻塞是密码**：本 fork 从 2023-09 起写 **argon2**，并在登录时把 bcrypt rehash 成 argon2（`UserAuthService.hashPassword`）。Misskey 2026.10.1 **只有 bcryptjs**（`SigninApiService` 里 `bcrypt.compare`），没有 argon2 依赖。切过去后**所有 `$argon2` 用户登录失败**。大站点的实际用户 hash 大概率以 argon2 为主。
5. **另一类硬阻塞是语义而非 schema**：Misskey 2026.10.1 已经没有「用户级 silence」（无 `admin/silence-user` 端点，`User` 实体不再映射 `isSilenced`），实例级 moderation 只用 `meta.silencedHosts/mediaSilencedHosts/blockedHosts`。Sharkey 的 `user.isSilenced`、`instance.isBlocked/isSilenced/isMediaSilenced`、`rejectQuotes`、`mandatoryCW`、公告 `forRoles` 等都不会被 Misskey 继承（部分还会造成可见性变化，见 §6）。
6. **大站点运维**：默认 `migrationsTransactionMode: 'all'`（一个事务跑完 29 条，锁一直持有到提交）——必须用 `MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY=1` 切成 `each`；`1767169026317-birthday-index` 是唯一一条必然长时间阻塞 `user_profile` 写的大表索引，建议单独用 `CONCURRENTLY` 预建或改迁移。
7. **工作量判断**：DB 侧 0.5–1 人日补丁 + 1 人日演练；密码 shim 0.5–2 人日；moderation/数据映射 1–3 人日；整体「可上线」约 **1–2 周工程 + 一个维护窗口**。风险中高，主要风险不在 DDL，而在密码长尾和语义静默丢失。

---

## 1. 基线是怎么确认的

| 事实 | 证据 |
|---|---|
| 本 fork 版本 | `package.json` → `2025.5.2-dev-stelpolva.6` |
| 本地 migration 数 | 420 个 `.js`（`migration/js/migration-config.js` 是 Sharkey 的辅助文件） |
| Misskey 侧版本 | tag `2026.10.1`（349 个 `.js`） |
| 两边「共同」migration | **318** 个，文件名与类名完全一致（TypeORM 按类名记录，这些在 DB 里已有记录，会被跳过） |
| fork 独有 | **102** 个 |
| Misskey 独有 | **31** 个 |
| 最后一个共同 migration | `1745378064470-composite-note-index`（2025-04-23） |
| 第一个 Misskey 独有 | `1746330901644-visibleUserGeneratedContentsForNonLoggedInVisitors`（2025-05-04） |

即：**Sharkey 在 2025.4.x 之后不再跟踪 Misskey 的 migration 序列**。仓库里 `Hazelnoot/dakkar/Hazelnoot 等 Sharkey 开发者在 2025-06 ~ 2026-03 期间加的 102 个 migration 全部是 fork 自己的功能。

分类：102 个 fork 独有带 `stpv-` 前缀的只有 5 个（`1727538349222/23-stpv*pgroonga`、`1727998351591-stpv-after-increase_character_limits copy`、`1750541176035/37-stpv-*user-desc-idx`），其余属于 Sharkey 本体（作者统计：Hazelnoot 53、Mar0xy 14、dakkar 6、Marie 5 等）。**也就是说：本 fork 与 Misskey 的差异 ≈ Sharkey 与 Misskey 的差异**，自带的功能面很大。

---

## 2. 切换时 Misskey 会执行哪些迁移

TypeORM 1.1.2（Misskey 2026.10.1 用的版本）与 0.3.27（本 fork）的 `migrations` 表结构一致（`id` / `timestamp` / `name`），pending 判定就是「Misskey 的 migration 类名不在 DB 的 `migrations.name` 里」。已在本地源码级核对 `MigrationExecutor.getPendingMigrations()`。因此 **pending 恰好是那 31 条**。

31 条里，**只有 2 条会与现有 Sharkey DB 冲突**（`note.updatedAt` 这对），其余 29 条逐条核对过前置对象：

| 类别 | migration | 现状判定 |
|---|---|---|
| ⛔ 冲突 | `1695901659683-note-updated-at` | `note.updatedAt` 已由 Sharkey 自己的 `1682753227899-NoteEdit` 创建 → `ADD COLUMN` 报 duplicate column，**migrate 第一步即中止** |
| ⛔ 冲突 | `1696388600237-revert-note-edit` | 若被执行会 `DROP COLUMN note.updatedAt`（能执行，但删掉 Sharkey 编辑时间数据；且顺序上在失败点之后根本到不了） |
| ✅ 新增表 | `1736686850345-createNoteDraft` | 本地无 `note_draft`（Sharkey 的「定时嘟文」用的是另一张 `note_schedule` 表），可建 |
| ✅ 新增表 | `1761569941833-add-channel-muting` | 本地无 `channel_muting`，`note.renoteChannelId` 也不存在，可建 |
| ✅ meta 列 | `1739006797620`、`1746330901644`、`1746422049376`、`1746949539915`、`1748310233000`、`1753863104203`、`1755574887486`、`1760607435831`、`1780488454126`、`1782581064131` | 这些列本 fork 的实体里都没有；已核对本地 migration 历史也无同名列（特别核对了 `meta.proxyRemoteFiles`：本地 `1626509500668-fix-remote-file-proxy` 的 up() 里把它 DROP 了，所以不冲突） |
| ✅ 新功能列 | `1755168347001`（`note.pageCount`）、`1757823175259`（`ad.isSensitive`）、`1766652173085`（`avatar_decoration.category`）、`1758677617888`（`note_draft.scheduledAt`）、`1791109435844`（`user_profile.followApproval*`）、`1783913268595`（`announcement.autoArchiveAt`） | 本地均无，可加 |
| ✅ 清理/修正 | `1752509043847-migration-cleanup` | 逐项核对过：`IDX_724…`（fork 的 composite index 建了）、`user_profile_followersVisibility_enum`（本地仍是旧名，可 rename）、`flash.visibility`（fork 已 SET NOT NULL，重复设置无副作用）、`system_webhook`/`abuse_report_notification_recipient` 的默认值、`note_draft` 的类型调整——全部成立 |
| ✅ 清理/修正 | `1753868431598-remove_note_constraints` | 要 DROP 的 `FK_52ccc…`（renoteId）、`FK_17cb…`（replyId）都由 `1000000000000-Init` 创建、fork 没动过，存在 |
| ✅ 清理/修正 | `1756062689648-NonCascadingPageEyeCatching` | `FK_a9ca79ad…` 存在（fork 的 `1774696127765-KeepPageWhenDeletingThumbnail` 也改过它，语义相同，DROP+ADD 可重入） |
| ✅ 清理/修正 | `1767169026317-birthday-index` | `IDX_de22cd2b445eee31ae51cdbe99` 存在（`1700902349231-add-bday-index` 建的） → 可 DROP 后建新表达式索引 |
| ✅ 清理/修正 | `1750729939704-FixAvatarUrl` | fork 的 `1770023088000` 已经把 `avatarUrl` 改成 `varchar(1024)`，重复 ALTER 是 no-op |
| ✅ 清理/修正 | `1760790899857`、`1784899839024`、`1754019326356`、`1790477603333` | 都是幂等 DDL（DROP DEFAULT / SET DEFAULT / 注释） |
| ✅ 索引 | `1780059833698-NoteIdIndexForPinAndFavorite` | 用 `CREATE INDEX IF NOT EXISTS`（可选 CONCURRENTLY），不冲突 |

### 2.1 补丁方式（二选一）

```sql
-- 方式 A：不修改 Misskey 源码，在迁移前把两条记录「补登」为已执行
-- 注意：必须在跑 migrate 之前、且只能在确认下面两列确实已存在时执行
INSERT INTO migrations ("timestamp", "name") VALUES
  (1695901659683, 'NoteUpdatedAt1695901659683'),
  (1696388600237, 'RevertNoteEdit1696388600237');
```

方式 B：在 Misskey 部署目录的 `packages/backend/migration/` 里删掉这两个 `.js` 文件（效果相同；但升级 Misskey 时要每次重新删，不推荐长期）。

> 保留 `note.updatedAt` 是安全的：Misskey 的 `Note` 实体不映射该列，列本身 nullable，不会影响 Misskey 的 INSERT/SELECT。**不要**让 `revert-note-edit` 真的执行——它会删掉 Sharkey 的编辑时间戳，且对切回 Sharkey 是额外损失。

### 2.2 事务模式

Misskey 的 `packages/backend/ormconfig.js`：

```js
migrationsTransactionMode: isConcurrentIndexMigrationEnabled ? 'each' : 'all'
```

默认（`all`）= 29 条 migration 在**同一个事务**里跑完，期间所有被 ALTER 的表（包括 `note`）的锁一直持有到提交。对大站点这是不可接受的。
**必须**用 `MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY=1 pnpm migrate` 切成 `each`。副作用：`1780059833698` 会用 `CREATE INDEX CONCURRENTLY`（其 migration 类已正确设置 `transaction = false`），而 `1767169026317-birthday-index` 仍然是非并发建索引（见 §7）。

---

## 3. 逐条核对中的注意事项

- 本地 `1696332072038-clean.js` 被 Sharkey 改过（去掉了 `user_list_membership` 的索引/FK 重建语句），但 fork 的 `1747938628395-add-missing-indexes.js` 用 `DROP INDEX IF EXISTS` + `CREATE INDEX` 补回了同名的 3 个索引。**最终索引一致**；残留差异只有 FK 约束名（旧名 `FK_d844…`/`FK_6054…` vs Misskey 的 `FK_021015…`/`FK_cddcaf…`），对运行无影响。
- 共同 migration 中有 6 个内容被 Sharkey 改过：`1557761316509-AddSomeUrls`、`1605585339718-instance-pinned-pages`、`1678427401214-remove-unused`（默认 URL 改成 Sharkey 品牌）、`1696373953614-meta-cache-settings`（默认缓存 800 vs 300）、`1696332072038-clean`（见上）、`1745378064470-composite-note-index`（改用 `migration/js/migration-config.js` 读 env，SQL 相同）。**这 6 个都已执行，不会重跑；品牌/默认值差异只影响「新建行」的默认值，站点已有 `meta` 行不会被改。**
- fork 独有 migration 里没有「对共享表 ADD NOT NULL 且无 DEFAULT」的情况（唯一一条 `flash.visibility SET NOT NULL` 与 Misskey 期望一致）。因此切过去后 Misskey 的 INSERT 不会被残留约束打断。
- TypeORM 0.3.27 → 1.1.2：迁移表结构、pending 逻辑均一致；类名时间戳解析依赖类名末尾 13 位数字，Misskey 的 migration 全部满足。fork 里 `1746813431123756-user-distinct-null.js` 的类名是 16 位（`Indexusernulldistinct1746813431756`），但它是「已执行」记录，不参与 pending 计算，无影响。

---

## 4. 应用层硬阻塞 ①：密码哈希（最重要）

| | 本 fork | Misskey 2026.10.1 |
|---|---|---|
| 写 hash | `argon2.hash()`（`UserAuthService.hashPassword`） | `bcrypt.hash()`（`SignupService` 等，bcryptjs） |
| 校验 | `$argon2` → argon2.verify；`$2` → bcrypt.compare，**成功后把 bcrypt rehash 成 argon2** | 只有 `bcrypt.compare` |
| 依赖 | `argon2@0.44.0` | 无 argon2 依赖 |
| 历史 | 2023-09-22 `upd: swap bcrypt to argon2`，此后几乎全部活跃用户 hash 已被 rehash 成 argon2 | 从未支持 argon2 |

**后果**：切换后，`user_profile.password` 以 `$argon2` 开头的用户**无法登录**（bcryptjs 对非 `$2` 串会失败）。只有从未在 2023-09 后登录过的 bcrypt 用户能直接登录——正好是最不活跃的那批。

**上线前必须确认的数据量**：

```sql
SELECT
  count(*)                                              AS profiles,
  count(*) FILTER (WHERE password LIKE '$argon2%')      AS argon2,
  count(*) FILTER (WHERE password LIKE '$2%')           AS bcrypt,
  count(*) FILTER (WHERE password IS NULL)              AS no_password
FROM user_profile;
```

**三种处理方式**：

1. **给 Misskey 打一个兼容 shim（推荐）**：约 1 个文件、6 个调用点的改动——按 hash 前缀分派 argon2/bcrypt，argon2 校验成功后 rehash 成 bcrypt（回写 `user_profile.password`）。用真实 Misskey + 补丁跑 1–2 个发布周期，等活跃用户都登录过一次后即可回到 vanilla。代价：需要维护一个小 patch（可以做成单独 npm package/`patch-package`）。
2. **切换前在 Sharkey 侧先回退**：把 fork 的 `hashPassword` 临时改回 bcrypt、保留 argon2 校验 + 登录成功 rehash 成 bcrypt，跑一段时间再切。长尾用户仍会卡住。
3. **强制重置密码**：Misskey 的 `reset-password` 流程能用（需要用户有邮箱）或管理员 `admin/reset-password` 逐个设置。大站点不可行，只能作为兜底。

> 这一条不解决，其它都白做。它也是「Sharkey→Misskey 没有官方迁移路径」的最直接原因之一。

---

## 5. 数据模型对比（实体层逐列核对）

对比方法：解析两边 `packages/backend/src/models/*.ts` 的 `@Column/@PrimaryColumn/...` 属性名（Misskey 无 `name:` 列名重映射，已核实），逐文件做差集。

**Misskey 需要、本地实体没有的列**（全部由 §2 的 29 条可执行 migration 补齐）：

| 实体 | 缺的列 | 由哪条迁移补 |
|---|---|---|
| `Meta` | `clientOptions`、`sensitiveMediaDetection*`(4)、`urlPreviewAllowRedirect`、`urlPreviewSensitiveList`、`ugcVisibilityForVisitor`、`googleAnalyticsMeasurementId`、`singleUserMode`、`proxyRemoteFiles`、`signToActivityPubGet`、`allowExternalApRedirect`、`enableRemoteNotesCleaning`、`remoteNotesCleaning*`(2)、`showRoleBadgesOfRemoteUsers` | `1746949539915`、`1748310233000`、`1746330901644`、`1746422049376`、`1739006797620`、`1753863104203`、`1755574887486`、`1760607435831`、`1780488454126`、`1782581064131` |
| `Note` | `pageCount`、`renoteChannelId` | `1755168347001`、`1761569941833` |
| `Ad` | `isSensitive` | `1757823175259` |
| `Announcement` | `autoArchiveAt` | `1783913268595` |
| `AvatarDecoration` | `category` | `1766652173085` |
| `UserProfile` | `followApprovalLocalSeconds`、`followApprovalRemoteSeconds` | `1791109435844` |
| 新实体 | `MiNoteDraft`、`MiChannelMuting` | `1736686850345`、`1761569941833` |

**本地有、Misskey 不需要的列**（全部 nullable 或带 DB 默认值，Misskey 的 INSERT 不受影响）：

| 实体 | 多出的列（示例） |
|---|---|
| `User` | `lastFetchedFeaturedAt`、`background*`(3)、`isSilenced`、`noindex`、`speakAsCat`、`deletedAt`、`approved`、`signupReason`、`enableRss`、`mandatoryCW`、`rejectQuotes`、`allowUnsignedFetch`、`attributionDomains` |
| `Instance` | `isBlocked`、`isAllowListed`、`isBubbled`、`isSilenced`、`isMediaSilenced`、`rejectReports`、`rejectQuotes`、`mandatoryCW` |
| `Meta` | `about`、`sidebarLogoUrl`、`approvalRequiredForSignup`、`enableFC`/`fcSiteKey`/`fcSecretKey`、`enableBotTrending`、`translationTimeout`、`deepl*`、`libreTranslate*`、`donationUrl`、`enableAchievements`、`robotsTxt`、`defaultLike`、`bubbleInstances`、`trustedLinkUrlPatterns`、`allowUnsignedFetch`、`enableProxyAccount` |
| `Note` | `updatedAt`、`processErrors`、`mandatoryCW` |
| `UserProfile` | `listenbrainz`、`defaultSensitive`、`oneClickUnsubscribeToken`、`defaultCW`、`defaultCWPriority` |
| 实体 | `LatestNote`、`NoteEdit`、`NoteSchedule`、`SkApContext`、`SkApFetchLog`、`SkApInboxLog`（整张表都是 fork 独有） |

**本地表里被 fork 改过类型/改名、需要留意的**（均确认不会让 Misskey 报错）：

| 列 | 本地状态 | Misskey 期望 | 影响 |
|---|---|---|---|
| `user.isIndexable` | 已改名 `noindex` | 不再使用该列 | 无（Misskey 不读） |
| `instance.isNSFW` | 已 DROP（`1751236746539-replace-instance-isNSFW`） | Misskey 2026 也没有该列 | 无 |
| `activity_log`/`activity_context` | fork 改名为 `ap_inbox_log`/`ap_context` | Misskey 无这套表 | 孤儿表 |
| `note.cw` | `text`（fork 放大） | `varchar(512)` 语义、校验 512 | 读正常；Misskey 写受自身校验限制 |
| `drive_file.comment` | `text`（fork 放大） | Misskey 实体长度更小 | 读正常 |
| `user_profile.description` | `text`（fork `userDescriptionText`） | Misskey 实体更短 | 读正常 |
| `user.avatarUrl`/`bannerUrl` | `varchar(1024)`（fork 已放大） | Misskey 的 `FixAvatarUrl` 也改成 1024 | 幂等 |
| `user_profile_followingVisibility_enum` | fork rename 成驼峰 | Misskey 的 cleanup 只 rename `followersVisibility` 那个枚举 | 无冲突（两个不同名类型） |

额外约束（fork 加在共享表上的）：`user` 的 `NULLS NOT DISTINCT` 唯一索引（要求 PG≥15，本来站点就在用）、`registry` 的唯一约束（`1750591589187`）、`user_profile` 的普通 `birthday` 索引（`IDX_58699…`）。这些会继续约束 Misskey 的写入——`registry` 那条在 Misskey 的 read-then-insert 并发下理论上有唯一键冲突风险（低概率，Sharkey 加它本来就是因为这个），其余无影响。

---

## 6. 语义/数据会「静默丢失」的部分（迁移后不报错，但行为变了）

这是切 Misskey 比切 schema 更麻烦的地方：这些都不是 DDL 问题，Misskey 不会崩，但功能/数据不见了。

| Sharkey 功能/数据 | Misskey 2026.10.1 的对应物 | 结果 |
|---|---|---|
| **用户级 silence**（`user.isSilenced`、`admin/silence-user`） | Misskey 早在 `1673522856499-RoleIroiro`（2023-01）就把 `user.isSilenced` DROP 了并并入角色体系，2026.10.1 代码里已无用户级 silence；只剩 `suspend` 和实例级 `meta.silencedHosts` | 被 silence 的用户在 Misskey 里**恢复成普通用户**（「恩赦」）；需要先 `SELECT count(*) FROM "user" WHERE "isSilenced"` 并决定映射（暂停/角色/放弃）。注意：本地 DB 的 `isSilenced` 列是 Sharkey 后来重新加的，切过去后成为无人读的孤儿列 |
| **实例级 moderation flags**（`instance.isBlocked/isSilenced/isMediaSilenced/isAllowListed`） | `meta.blockedHosts` / `silencedHosts` / `mediaSilencedHosts` 数组 | 需要写脚本把 instance 行转换成 meta 数组，否则联邦封锁/降权全部失效 |
| **quote 拒收**（`user.rejectQuotes`、`instance.rejectQuotes`） | 无 | 策略丢失（可能被引用/转发） |
| **强制 CW**（`instance.mandatoryCW`、`note.mandatoryCW`、`meta` 相关列） | 无 | 强制 CW 的展示没了；`note.cw` 本身还在，但「实例级强制」语义消失 |
| **公告 forRoles / confetti**（`announcement.forRoles`） | Misskey 忽略该列，按「所有人可见」处理 | ⚠️ **信息暴露风险**：原本只发给特定角色的公告会变成全站可见 |
| **编辑历史**（`note_edit` 表、`note.updatedAt`） | Misskey 不支持 note editing | 编辑过的帖子保留最后文本；历史版本/编辑标记消失（表还在，可留档） |
| **定时嘟文**（`note_schedule`） | Misskey 2026 有 `note_draft.scheduledAt` | 切过去后**不会自动发布**；需要转换脚本或切换前清空/手动发布 |
| **Following Feed 缓存**（`latest_note`） | 无 | 缓存表孤儿，重建时间线时 Misskey 自己会重新填自己的 |
| **AP 日志**（`ap_inbox_log`/`ap_context`/`ap_fetch_log`） | 无 | 管理后台的联邦日志消失（表还在） |
| **背景图**（`user.background*`） | 无 | 用户背景不再展示 |
| **RSS / speakAsCat / listenbrainz / achievements / bot trending / DeepL/LibreTranslate / 默认 reaction（defaultLike）/ bubbleInstances / 外部链接警告 / sidebar logo / 自定义 robots.txt / 报名审批（approval signup）** | 无对应 | 功能面缩水；配置型项的列/表保留但不再被读取 |
| **role policies 里的 Sharkey 私有 policy** | Misskey 不认识 | 读角色无碍；后台编辑角色保存时可能被清洗掉 |
| **`meta` 里的 Sharkey 品牌/配置**（repositoryUrl 等） | Misskey 用自己的 | 后台要手动改 |

反过来，Misskey 侧「新迁移带来、但 Sharkey 从未有过」的功能会以空数据开始（`note_draft`、`channel_muting`、sensitive media detection 等），这属于正常升级行为。

---

## 7. 大站点运维评估

### 7.1 先量化表规模

```sql
-- 粗略行数 + 磁盘占用（不做全表 count）
SELECT relname,
       n_live_tup,
       pg_size_pretty(pg_total_relation_size(relid)) AS total
FROM pg_stat_user_tables
ORDER BY pg_total_relation_size(relid) DESC
LIMIT 25;
```

Misskey 装好后也可以用管理员 API `admin/get-table-stats` 看每张表 count/size。

### 7.2 29 条可执行迁移中真正与规模相关的

| migration | 操作 | 影响 | 建议 |
|---|---|---|---|
| `1767169026317-birthday-index` | `DROP INDEX IDX_de22…`（SUBSTR 索引）+ `CREATE INDEX (get_birthday_date(birthday))` | **普通 CREATE INDEX**，全表扫描 `user_profile`，阻塞写入直到建完；`user_profile` 在 Misskey 里包含远端用户，可能是千万级；plpgsql 函数无法内联，逐行调用较慢 | 维护窗口内跑；或临时把该迁移改成 `transaction = false` + `CREATE INDEX CONCURRENTLY`（Misskey 自己就有这种写法可抄）；或手工提前建好函数+索引后跳过该迁移 |
| `1780059833698-NoteIdIndexForPinAndFavorite` | 2 个 `CREATE INDEX` | `note_favorite`/`user_note_pining` 可能很大 | 用 `MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY=1`，它自带并发分支 |
| `1753868431598-remove_note_constraints` | DROP 2 个 FK（`note.replyId`/`renoteId`） | 需要 `note` 的 ACCESS EXCLUSIVE 锁；在有长查询时可能排队很久 | 维护窗口；`lock_timeout` 设短一点，失败重试比排长队安全 |
| `1755168347001-PageCountInNote` | `ALTER TABLE note ADD pageCount smallint NOT NULL DEFAULT 0` + 递归 CTE 回填 `note` | 加列在 PG11+ 是快速默认值（不重写表），但需要短锁；回填只 UPDATE「被 page 引用」的 note，`page` 表通常很小 | 维护窗口；若 `page` 内容巨大，先估算 |
| `1752509043847-migration-cleanup` | 若干 ALTER，其中 `flash.visibility SET NOT NULL` | `flash` 表大时会全表校验并持锁；本 fork 早已设过 NOT NULL，PG 会跳过（仍是短暂锁） | 维护窗口 |
| `1750729939704-FixAvatarUrl` | `user.avatarUrl TYPE varchar(1024)` | 本 fork 已经是 1024，实际 no-op（PG 对同类 varchar 等长/加长不做重写） | 无需特殊处理 |
| 其余 24 条 | `meta`/`announcement`/`ad`/`avatar_decoration`/新建表 等小表 DDL | 秒级 | — |

> 结论：**DDL 本身不多，也不是最贵的**。最贵的是备份/恢复演练和「模块化停机验证」，以及后面 §4 的密码问题。

### 7.3 建议的切换序列

1. 确认站点 DB 已经跑完 fork 自己的 420 个 migration（`pnpm migrate` 到 HEAD），否则先补齐 fork 侧。
2. `pg_dump -Fc` 全库备份 + 记录 `migrations` 表内容。
3. 把备份恢复到 staging，按目标 Misskey 版本跑一遍（`MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY=1`），记录每条耗时和锁等待。
4. 在 staging 上做 §4 的补丁（stub 2 条 + argon2 shim），启动 Misskey，冒烟：
   - 登录（argon2 用户！）、时间线/通知、搜索（`fulltextSearch.provider: sqlPgroonga` 可继续用 fork 建好的 `IDX_stpv_pgroonga_note_text`）、媒体代理、联邦收发、管理后台（moderation 列表、角色、公告）。
5. 正式窗口：进入维护模式 → 备份 → 停 Sharkey → stub 两条记录 → 跑 migrate → 启动 Misskey → 验证 → 开放。
6. Redis：建议直接清空（session/缓存/队列都会失效；旧 BullMQ 任务用新代码解释可能报错），Misskey 自己会重建。注意清空后所有用户需要重新登录——正好撞上 argon2 问题，所以 §4 必须先解决。
7. 回滚预案：保留 Sharkey 代码 + 迁移前 `pg_dump`。Misskey 的 migration 里有些（如 `createNoteDraft`、`remove_note_constraints`）即使 `revert` 也不完全对等，**回滚一律走备份恢复**，不要依赖 `migration:revert`。

---

## 8. 工作量与风险

| 项 | 估计 | 说明 |
|---|---|---|
| DB 迁移补丁（stub 2 条 + 参数/锁策略） | 0.5 人日 | 主要是核对与演练 |
| argon2 兼容 shim（Misskey 侧） | 0.5–2 人日 | 6 个 bcrypt 调用点；含测试与 rehash 验证 |
| moderation/数据映射脚本 | 1–3 人日 | silence→角色/暂停决策、instance flags→meta 数组、scheduled notes→note_draft（可选） |
| staging 演练 + 冒烟 + 计时 | 1–2 人日 | 取决于 DB 大小 |
| 切换窗口 | 1–4 小时 | 备份 + migrate + 验证；大表索引是变量 |
| 后续观察期 | 1–2 周 | 登录失败率、联邦投递错误、搜索、媒体 |

**风险排序**：

1. **密码长尾**（高）：不解决 = 大部分用户无法登录；shim 解决后仍有「从不登录」的用户。
2. **语义静默丢失**（中高）：silence/封锁/公告可见性这类东西不会报错，只会「悄悄变成另一种行为」；公告 forRoles 有信息暴露面。
3. **迁移不可逆**（中）：回滚只能靠备份。
4. **锁/窗口超时**（中）：`note`/`user_profile` 上的 ACCESS EXCLUSIVE 与索引构建。
5. **后续 Misskey 升级**（低）：一旦迁完就是标准 Misskey schema，之后正常升级；但 argon2 shim 是 fork 补丁，要跟着版本维护（或用 `patch-package`）。

---

## 9. 路线建议

- **如果目标是「保留内容 + 回到有维护的上游」**：in-place 迁移是唯一现实路径（Misskey 没有导入本地嘟文/用户的官方工具；fresh install 只能靠 ActivityPub 重新联邦，本地内容会丢）。按上面序列做，风险可控，但要接受 Sharkey 独有功能面缩小。
- **如果不接受密码 shim 的长期维护**：可以只把它当作一次性过渡——上线后 2–4 周内让活跃用户完成一次登录（argon2→bcrypt rehash），然后监控 `password LIKE '$argon2%'` 的残留量，对剩余用户走邮件重置。
- **如果更倾向「留在 fork 但解决维护问题」**：本仓库已经在做 `docs/rewrite-assessment/` 系列评估（01 是 AP 层重写成本）。注意本 fork 与 Misskey 已经分叉 ~1.5 年（102 条 fork migration），继续留在 fork 的升级成本会随 Misskey 演进持续累积；若目标是长期可维护，尽早决定「迁 Misskey」还是「fork 自维护」比继续拖更划算。
- **不推荐**：直接在 Sharkey DB 上跑 Misskey 而不做 §2/§4 的两项处理（会卡在第一条 migration 或登录上）。

---

## 附录 A · 31 条 Misskey 独有 migration 清单

```
1695901659683-note-updated-at                                ⛔ 冲突（note.updatedAt 已存在）
1696388600237-revert-note-edit                               ⛔ 冲突（会删 note.updatedAt）
1736686850345-createNoteDraft                                ✅ 新建 note_draft
1739006797620-GoogleAnalytics                                ✅ meta 列
1746330901644-visibleUserGeneratedContentsForNonLoggedInVisitors ✅ meta 列
1746422049376-singleUserMode                                 ✅ meta 列
1746949539915-migrateSomeConfigFileSettingsToMeta            ✅ meta 列（proxyRemoteFiles 等）
1748310233000-addUrlPreviewAllowRedirect                     ✅ meta 列
1750729939704-FixAvatarUrl                                   ✅ 幂等（已 1024）
1752502434151-no-action-on-draft-relation                    ✅ note_draft FK 调整
1752509043847-migration-cleanup                              ✅ 索引/枚举/默认值/note_draft 类型
1753863104203-remoteNotesCleaning                            ✅ meta 列
1753868431598-remove_note_constraints                        ✅ DROP note FK（注意锁）
1754019326356-tweakDefaultFederationSettings                 ✅ 默认值
1755168347001-PageCountInNote                                ✅ note 列 + 回填
1755574887486-entrancePageStyle                              ✅ meta 列
1756062689648-NonCascadingPageEyeCatching                    ✅ page FK
1757823175259-sensitive-ad                                   ✅ ad 列
1758677617888-scheduled-post                                 ✅ note_draft 列
1760607435831-RoleBadgesRemoteUsers                          ✅ meta 列
1760790899857-unnecessary-null-default                       ✅ 幂等
1761569941833-add-channel-muting                             ✅ 新表 + note 列
1766652173085-add-category-to-avatar-decorations             ✅ 列
1767169026317-birthday-index                                 ✅ 大表索引（关注锁/耗时）
1780059833698-NoteIdIndexForPinAndFavorite                   ✅ 可并发
1780488454126-sensitiveMediaDetectionExternalService         ✅ meta 列
1782581064131-urlPreviewSensitiveList                        ✅ meta 列
1783913268595-AutoArchiveAnnouncements                       ✅ announcement 列
1784899839024-HashtagTableDefaults                           ✅ 默认值
1790477603333-UserProfilePasswordComment                     ✅ 注释
1791109435844-FollowApprovalByAccountAge                     ✅ user_profile 列
```

## 附录 B · 102 条 fork 独有 migration（按功能分组）

**Note edit（4）**：`1682753227899-NoteEdit`、`1697970083000-alterNoteEdit`、`1697970083001-oldDateNoteEdit`、`1750353421706-more-note_edit-columns`

**定时嘟文（1）**：`1699437894737-scheduleNote`

**AP/activity 日志与 unsigned fetch（9）**：`1731565470048-add-activity-log`、`1731909785724-activity-log-timing`、`1731910422761-rename-activity-log-indexes`、`1731935047347-nullable-activity-log-duration`、`1733756280460-rename_activity_log_to_ap_inbox_log`、`1738293576355-create_ap_fetch_log`、`1740162088574-add_unsignedFetch`、`1758129782800-add-user-lastFetchedFeaturedAt`、`1758136690898-fix-user-lastFetchedFeaturedAt-type`

**注册审批 / 待审用户（2）**：`1697580470000-approvalSignup`、`1752377661219-UserPending-ip`

**实例 moderation / 联邦策略（16）**：`1697624010000-isSilenced`、`1701809447000-NSFW-Instance`、`1728177700920-add-reject-reports`、`1739671777344-add_user_rejectQuotes`、`1739671847942-add_instance_rejectQuotes`、`1748104955717-index_IDX_instance_host_key`、`1748105111513-add_instance_block_columns`、`1748128176881-add_instance_foreign_keys`、`1748137683887-add_instance_foreign_keys_to_following`、`1748191631151-analyze_instance-user-note-following`、`1748990662839-fix-IDX_instance_host_key`、`1748992017688-create-IDX_instance_host_filters`、`1749267016885-remove-IDX_instance_host_filters`、`1750217001651-enable-instance-HOT-updates`、`1751078046239-add-instance-mandatoryCW`、`1751236746539-replace-instance-isNSFW`

**用户资料/偏好（16）**：`1691264431000-add-lb-to-user`、`1696386694000-speakAsCat`、`1699376974000-isIndexable`、`1699819257000-defaultLike`、`1700228972000-update-indexable`、`1733748798177-add_user_enableRss`、`1733754069260-alter_user_hideOnlineStatus_default_true`、`1738043621143-add_user_mandatoryCW`、`1747944466178-alter-meta-defaultLike-not-null`、`1748096357260-AddAttributionDomains`、`1750541176036-userDescriptionText`、`1751077195277-add-note-mandatoryCW`、`1752607599852-split-descriptions`、`1774625336796-add-user-deletedAt`、`1738446745738-add_user_profile_default_cw`、`1738468079662-add_user_profile_default_cw_priority`

**公告/通知（4）**：`1751912435779-announcement-confetti`、`1752352800438-announcement-forRoles`、`1752383008447-UserProfile-oneClickUnsubscribeToken`、`1754754816000-metaRulesLength`

**成就 / 游戏 / 趋势（3）**：`1695937489995-enableAchievements`、`1697603945000-BotTrending`、`1701647674000-BubbleInstances`

**翻译 / 外部服务（6）**：`1706232992000-deeplx`、`1741215877000-libetranslate`、`1747023091463-add_meta_translationTimeout`、`1730505338000-friendlyCaptcha`、`1746029830779-add_meta-enableProxyAccount`、`1711008460816-external-website-warn`

**品牌 / meta（5）**：`1704744370000-add-donation-url`、`1708342829000-SharkeyRepositoryUrl`、`1709462550083-MoreRepoUrl`、`1727027985575-SidebarLogo`、`1738346484187-robotsTxt`

**媒体 / drive / 敏感内容（8）**：`1680969937000-larger-image-comment`、`1696548899000-background`、`1727998351591-stpv-after-increase_character_limits copy`、`1728348353115-soft-limit-drive-comment`、`1729414690009-defaultSensitive`、`1747935197708-add_entity_comments`、`1770023088000-FixProfileImageUrls`、`1727998351561-increase_character_limits`

**性能 / 索引 / 统计（11）**：`1739451520729-index_note_attachedFileTypes`、`1747938628395-add-missing-indexes`、`1748990452958-replace_note-userHost_index`、`1748991828473-create-IDX_note_for_timelines`、`1748992128683-create-statistics`、`1749097536193-fix-IDX_note_for_timeline`、`1749229288946-create-IDX_note_url`、`1746813431123756-user-distinct-null`、`1750591589187-registry-unique-constraints`、`1750541176035-stpv-drop-user-desc-idx copy`、`1750541176037-stpv-re-user-desc-idx`

**SQL 修正 / 字段类型（6）**：`1747934911491-rename_followingVisibility`、`1747937504140-fix-system_webhook-updatedAt-default`、`1747937670341-fix-abuse_report_notification_recipient-updatedAt-default`、`1747937796573-fix-flash-visibility-nullable`、`1747938136399-fix-abuse_report_notification_recipient-defaults`、`1747938263980-fix-meta-urlPreviewUserAgent-default`（6）

**Note 杂项（2）**：`1739671352784-add_note_processErrors`、`1749523586531-add-note_thread_muting-isPostMute`

**PGroonga（2）**：`1727538349222-stpvCreatePgroonga`、`1727538349223-stpvAddPgroonga`

**其它（7）**：`1753574755478-change-chat_message-text-type`、`1750478202328-create-shared-access-token`、`1750525552482-remove-shared-access-token`、`1750525832125-add-access_token-rank`、`1774696127765-KeepPageWhenDeletingThumbnail`、`1727659258948-add_latest_note`、`1728420772835-track-latest-note-type`

## 附录 C · 上线前检查 SQL

```sql
-- 1. 迁移表状态
SELECT count(*) FROM migrations;

-- 2. 密码 hash 分布（决定 argon2 方案）
SELECT
  count(*) AS profiles,
  count(*) FILTER (WHERE password LIKE '$argon2%') AS argon2,
  count(*) FILTER (WHERE password LIKE '$2%')      AS bcrypt
FROM user_profile;

-- 3. 用户级 silence（Misskey 已无对应能力）
SELECT count(*) FROM "user" WHERE "isSilenced" = true;

-- 4. 实例级 moderation（需转 meta 数组）
SELECT host, "isBlocked", "isSilenced", "isMediaSilenced", "isAllowListed"
FROM instance
WHERE "isBlocked" OR "isSilenced" OR "isMediaSilenced" OR "isAllowListed";

-- 5. 定时嘟文 / 编辑历史（切过去后不会自动迁移）
SELECT count(*) AS scheduled, min("scheduledAt"), max("scheduledAt") FROM note_schedule;
SELECT count(*) AS edits FROM note_edit;

-- 6. 角色公告（信息暴露风险）
SELECT count(*) FROM announcement WHERE "forRoles" IS NOT NULL AND array_length("forRoles", 1) > 0;

-- 7. 大表规模
SELECT relname, n_live_tup, pg_size_pretty(pg_total_relation_size(relid))
FROM pg_stat_user_tables
ORDER BY pg_total_relation_size(relid) DESC LIMIT 25;
```

## 附录 D · 未验证项 / 口径限制

- 未运行任何 migration、未启动 Misskey/Sharkey、未连接站点 DB；所有「可执行」判断来自逐条静态比对（SQL 文本 + 本地 migration 历史 + 实体定义），**建议最终以 staging 演练为准**。
- Misskey 2026.10.1 的 TypeORM 1.1.2 只核对了包文件与 `MigrationExecutor` 源码（unpkg），未核对 `PostgresQueryRunner` 的全部行为细节。
- PG 版本、`pgroonga` 扩展版本、`user_profile`/`note` 实际行数、站点是否已跑完 fork 的 420 条 migration，均需实测。
- Misskey 2026.11 目前只有 beta；未来版本的 migration 变化未纳入。
