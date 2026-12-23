# 类型检查、测试与 CI

## 全仓类型检查

工具链是 `tsrs`（Rust 实现的 TypeScript 7 编译器，兼容 tsc）+ `vize`（处理 `.vue` 的 content mapper）。不要用 `vue-tsc` 作为仓库验证入口。

全仓错误已经清零，改完代码后直接运行：

```bash
pnpm exec tsrs -p tsconfig.json --noEmit
pnpm -r --no-bail --filter '!misskey-js-type-generator' typecheck
```

两条命令分工：

- 根 `tsconfig.json` 只覆盖仓库根目录的 `*.ts/*.js/*.mjs/*.cjs`（主要是脚本），第一条命令检查它们。
- 递归 `typecheck` 运行每个 workspace 包的 `typecheck` 脚本，覆盖各包自己的 tsconfig（后端 `scripts/backend/frontend/test/test-federation/test-server`，前端 `vue/test/scripts/storybook` 等）。`misskey-js-type-generator` 被排除，因为它的 `typecheck:autogen` 检查依赖 `packages/misskey-js/generator/built/autogen` 生成产物；它的 generator 源码可单独用 `pnpm --filter misskey-js-type-generator typecheck:generator` 检查。
- 前端单跑 Vue 检查：`pnpm --filter frontend typecheck:vue`。

**前置构建：** workspace 包的 `types` 指向未提交的 `built/`。新 clone / CI / 删除 `built` 后先跑：

```bash
pnpm --filter frontend build:pre
pnpm --filter megalodon build
```

本地已有 `built/` 时可直接 typecheck；改完 `misskey-js`、`megalodon`、`frontend-shared` 等包的公开类型后，先重建对应包（或上面的两个命令）再检查依赖方。

## tsconfig 角色

- `packages/frontend/tsconfig.json`：WebStorm 用的 solution-style references；`packages/frontend/scripts/vue.ts` 在运行 Vite 命令时会把它备份并临时替换成 `tsconfig.vue.json`，结束后还原。**不要编辑它**；要改 Vue 检查规则就改 `tsconfig.vue.json` / `tsconfig.scripts.json` / `tsconfig.vue.storybook.json`。
- `packages/frontend/tsconfig.vue.json`：Vue 应用实际类型检查配置（继承 `packages/shared/tsconfig.web.jsonc`，Bundler 解析 + vize）。
- `packages/frontend/tsconfig.scripts.json`：前端脚本/lib 配置。
- `packages/frontend/.storybook/tsconfig.json`：Storybook 配置/生成脚本的 Node 配置。
- `packages/frontend/test/tsconfig.json`：继承 `tsconfig.vue.json` 以保持 Bundler 解析，并显式加入 `node`、`vite/client`、`vitest` 类型；不要覆盖基础 `types`。
- `packages/backend/test/tsconfig.json`：`rootDir: "../"` 才能把 `src` 包含进来，显式加 `jest`/`node`。
- `packages/misskey-js/{test,test-d}/tsconfig.json`：分别检查 Jest 测试和 `tsd` 类型测试；`packages/megalodon/src/test/tsconfig.json` 检查其测试。

## 测试体系

| 范围 | 框架 / 入口 | 测试位置 | 命令 |
|---|---|---|---|
| 后端 | Jest（`packages/backend/jest.config.unit.ts`、`jest.js`） | `packages/backend/test/unit/**/*.ts`、`packages/backend/src/**/*.test.ts` | `pnpm --filter backend test` |
| 后端 e2e | Jest（`jest.config.e2e.ts`） | `packages/backend/test/e2e/**/*.ts` | `pnpm --filter backend test:e2e` |
| 前端 | Vitest（`packages/frontend/scripts/vue.ts`，配置在 `packages/frontend/vite.config.ts` 的 `test`，环境 happy-dom） | `packages/frontend/test/**/*.test.ts` | `pnpm --filter frontend test` |
| misskey-js | Jest + `tsd`（`packages/misskey-js/test`、`test-d`） | 包内 `test/`、`test-d/` | `pnpm --filter misskey-js test` |
| megalodon | Jest | `packages/megalodon/src/test` | `pnpm --filter megalodon test` |

根 `pnpm test` 是 `pnpm -r test`（只跑有 `test` 脚本的包，不等于 typecheck 或 lint）。后端 Jest 的全局 setup 会 import `packages/backend/built/boot/prepEnv.js`，所以要先构建后端；需要数据库/Redis 的测试要先启动 `devenv up --no-tui` 并准备测试配置（`NODE_ENV=test` 会读 `.config/test.yml`，可参考 `.config/test-example.yml` 或 CI 用的 `.config/ci.yml`）。e2e 需要先 `pnpm --filter backend build` 再跑 `test:e2e`（脚本内部会 build:test）。前端测试不依赖后端服务。

## GitHub Actions

- `.github/workflows/check.yml`（显示名 `check`）：push / PR 到 `stelpolva` 以及 `workflow_dispatch` 时跑类型检查。步骤：checkout（含 submodules）→ `pnpm/action-setup` → `actions/setup-node`（使用 `.node-version` 和 pnpm cache）→ `pnpm install --frozen-lockfile` → 构建类型依赖（`pnpm --filter frontend build:pre` + `pnpm --filter megalodon build`）→ 执行上面的根 tsrs + 递归 typecheck。设置 `CYPRESS_INSTALL_BINARY=0` 避免下载 Cypress 二进制。
- `.github/workflows/build.yml`（显示名 `build`）：push 到 `stelpolva` 或手动触发时构建并推送 Docker 镜像到 GHCR。

**GitHub Actions 版本必须查 GitHub 最新 release / `action.yml`，不要凭记忆写。** 当前使用大版本标签：`actions/checkout@v7`、`pnpm/action-setup@v6`、`actions/setup-node@v7`；Docker workflow 用 `docker/setup-buildx-action@v4`、`docker/login-action@v4`、`docker/build-push-action@v7`。
