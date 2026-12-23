# AGENTS.md

Sharkey Stelpolva Edition 是基于 Sharkey/Misskey 的联邦社交平台 fork（分支 `stelpolva`）。
后端为 NestJS + Fastify + TypeORM + PostgreSQL + Redis/BullMQ；前端为 Vue 3 + Vite + TypeScript；
`misskey-js` 是前后端共享的 API 客户端与类型包。改动优先小而准，方便以后合并上游/Sharkey。

## 项目地图

- `packages/backend`：API、数据库实体与迁移、队列、ActivityPub、流式接口
- `packages/frontend`：Vue 前端；本站专属页面在 `packages/frontend/src/pages/stpv/`
- `packages/frontend-embed` / `packages/frontend-shared` / `packages/sw`：嵌入页、共享代码、Service Worker
- `packages/misskey-js`：API 类型与客户端；`packages/misskey-js/generator` 生成 OpenAPI 类型
- `packages/megalodon`、`packages/misskey-reversi`、`packages/misskey-bubble-game`：独立 workspace 包
- `packages/shared`：共享 tsconfig 与 eslint 配置
- `locales/`、`sharkey-locales/`、`stpv-locales/`：文案源文件与 `locales` 构建脚本

详细踩坑和固定做法按需阅读（不要一次全部塞进上下文）：

- [`docs/agents/development.md`](docs/agents/development.md)：devenv/Node 环境、首次启动、构建与重启、Dockerfile
- [`docs/agents/testing.md`](docs/agents/testing.md)：全仓 typecheck、tsconfig 角色、测试命令、CI workflow
- [`docs/agents/backend.md`](docs/agents/backend.md)：迁移、实体/Service 注册、缓存、API、后台任务与排查
- [`docs/agents/frontend.md`](docs/agents/frontend.md)：i18n、全局/局部组件、前端页面习惯

## 硬性约定

- **提交信息用英文 Conventional Commits 并在前面加 emoji**，例如 `🐛 fix: ...`、`✨ feat: ...`、`🔧 chore: ...`。
- **全仓 typecheck 已清零，改完代码可以放心跑完整检查**；不要用 `vue-tsc` 作为仓库验证入口（统一用 `tsrs` + `vize`）。
- **不要修改 `packages/frontend/tsconfig.json`**；它会被 `packages/frontend/scripts/vue.ts` 在构建时临时替换。需要改前端 tsconfig 时改 `tsconfig.vue.json` 等具体配置。
- **本站定制统一使用 `stpv` 前缀**（不是字面量 `stpv-`）：标识符/类型/偏好/缓存/i18n 用 `stpvFooBar` / `StpvFooBar`；API 路径用 `stpv/...`；队列任务类型/slug 用 `stpv-...`；SQL 索引用 `IDX_stpv_...`（仓库里的 `IDX_stpvpatch_*` 是历史名字，不要照抄）。
- 本站定制前端页面在 `packages/frontend/src/pages/stpv/`，接口在
  `packages/backend/src/server/api/endpoints/stpv/`，新文案放 `stpv-locales/`，新接口要在
  `packages/backend/src/server/api/endpoint-list.ts` 注册。
- **`notes/make-private` 是继承自 Firefish 的单条帖子接口**：保持参数/行为/路径兼容，不要改它；
  新的批量操作走 `stpv/bulk-notes/*`。
- **危险操作的确认短语是前端固定英文原串**（`make private` / `delete`，不走 i18n）；后端不接收该短语，
  服务端仍需自己做权限、限流、数量校验。周边提示文案正常走 i18n。
- 不要 `rg`/`grep` `/nix/store`；`.pi/` 已在 `.gitignore` 中，不要提交。
- 每完成一个功能，如果出现新的通用惯例或踩坑，补进对应的 `docs/agents/*.md` 或本文件；优先更新已有条目，保持简短、用文件路径指针而不是复制大段代码。

## 常用命令（在 `devenv shell` 中运行）

`devenv` 提供 Node 22（`.node-version` 为 22.15.0）和 PG/Redis；系统默认 Node 版本不同，
不要在系统 Node 下跑 migrate/test/backend（会出现原生模块 ABI 错误）。

```bash
# 终端 1：常驻服务（不要设超时、不要 kill 掉）
devenv up --no-tui
# 终端 2：进入环境后
devenv shell

# 首次搭建或干净环境
pnpm install --frozen-lockfile
pnpm build
pnpm migrate
pnpm start

# 改完代码后的类型检查
pnpm exec tsrs -p tsconfig.json --noEmit
pnpm -r --no-bail --filter '!misskey-js-type-generator' typecheck
pnpm --filter frontend typecheck:vue
```

干净 checkout 里 workspace 包的类型指向未提交的 `built/`，跑 typecheck 前先构建：
`pnpm --filter frontend build:pre && pnpm --filter megalodon build`。`pnpm start` 没有 watch；
改后端要重建并重启，改前端要构建前端 + `build-assets.mjs` 并重启后端（详见 `docs/agents/development.md`）。
`pnpm dev` 的 watch 在截至 2026-12-23 仍不可靠，排障请用 `pnpm build` + `pnpm start`。
