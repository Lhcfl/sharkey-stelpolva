# 开发环境与构建

## 环境与 Node 版本

- 本地开发用 `devenv`。它启动 PostgreSQL、Redis 并生成 `.config/default.yml`。
- `devenv up --no-tui` 必须放在独立终端常驻；它属于长期服务进程，不属于“单条命令不超过 15 秒”的限制，不要 kill 它（否则 PG/Redis 停止，站点直接 500）。
- 其他终端用 `devenv shell`（或 `devenv shell -- <command>`）执行项目命令。devenv 提供 Node 22（`devenv.nix` 的 `nodejs_22`，与 `.node-version` 的 22.15.0 同 ABI）。
- 系统默认 Node 是另一个大版本，而 `node_modules` 里的原生模块（`re2`、`argon2`、`canvas`、`@swc/core` 等）按 Node 22 编译/下载；在系统 Node 下跑 `pnpm migrate`、backend、测试或 CLI 会报 `ERR_DLOPEN_FAILED` / `NODE_MODULE_VERSION` 不一致。**`pnpm build`、`pnpm start`、`pnpm migrate`、测试和 typecheck 都在 `devenv shell` 里跑。**

## 首次启动

1. 终端 1：`devenv up --no-tui`（等 PG/Redis 就绪）
2. 终端 2：`devenv shell`
3. `pnpm install --frozen-lockfile`
4. `pnpm build`（必须先生成 `built/`，`pnpm migrate` 读取 `packages/backend/built/config.js`，`pnpm start` 读取后端/前端构建产物）
5. `pnpm migrate`
6. `pnpm start`

修改配置后，devenv 会生成 `.config/default.yml`；Redis 端口在 `devenv.nix` 里固定为 6379，不要改成别的。

## `build-pre`、`build:pre` 与 `build`

几个名字不是同一个脚本：

- 根目录 `pnpm build-pre`：`scripts/build-pre.js`（写 `built/meta.json`）+ `pnpm --filter locales build`。只做构建前置。
- 根目录 `pnpm build`：`pnpm build-pre && pnpm -r build && pnpm build-assets`，正规全量构建。
- 包级 `pnpm --filter frontend build:pre`：先跑根 `build-pre`，再构建 `misskey-js`、`misskey-reversi`、`misskey-bubble-game`、`sw`、`frontend-shared`。它不构建前端 Vite 产物本身。
- 包级 `pnpm --filter backend build:pre`：先跑根 `build-pre`，再构建 `megalodon`、`misskey-js`、`misskey-reversi`、`misskey-bubble-game`，最后跑根 `build-assets`。
- `pnpm build-assets`：生成前端 locales 资源、后端 `server/web` 脚本/样式/视图等；根 `pnpm build` 已包含它。
- CI 做类型检查只构建类型依赖：`pnpm --filter frontend build:pre && pnpm --filter megalodon build`。

## 构建、重启与单包重建

`pnpm start` 是 `pnpm check:connect && cd packages/backend && MK_WARNED_ABOUT_CONFIG=true node ./built/boot/entry.js`，**没有 watch**。

- 改 `stpv-locales`/locale 文案：`pnpm --filter locales build`（重新生成 `locales/index.d.ts` 等）。
- 改后端：`pnpm --filter backend build`，需要时再 `node ./scripts/build-assets.mjs`，然后**重启 `pnpm start`**。
- 改前端：`pnpm --filter frontend build`，再 `node ./scripts/build-assets.mjs`，然后**重启 `pnpm start`**（后端在启动时缓存 Vite manifest；不重启会继续返回旧页面）。
- 全量/不确定：`pnpm build` 后重启。
- 容易忘的两点：
  1. `build-assets.mjs` 忘了跑，`built/server/web/boot.js` 仍是旧版本，页面白屏并报 `LANGS_VERSION is not defined`。
  2. 只重建前端不重启后端等于没生效。
- `pnpm dev` 的流程是 clean → 全量 build → watch；截至 2026-12-23 watch 重建（尤其前端 manifest/chunk）不可靠。排障用 `pnpm build` + `pnpm start`，不要用 `pnpm dev` 判断构建是否正常。
- 改 `@misskey-dev`/workspace 公共类型（`misskey-js`、`megalodon`、`frontend-shared` 等）后，下一次 typecheck 前要重建对应包；见 `docs/agents/testing.md`。

## Dockerfile

`Dockerfile` 使用 `# syntax = docker/dockerfile:1.20` 和 `COPY --parents` 把构建产物合并成少量 COPY 层。新增/移动**运行时要用的文件或目录**（不是源码临时文件）时，要加进最终 stage 对应的 `COPY --parents` 列表，不要再写单独的 `COPY --from=build`（每条都会增加一层）。当前运行时复制的主要内容都在 `Dockerfile` 的最终 stage 中：根 `built/`、`packages/backend/built`、`migration`、`assets`、`ormconfig.js`、`scripts/check_connect.js`、`megalodon/built`、`misskey-js/built`、`misskey-reversi/built`、`misskey-bubble-game/built`、`packages/stub`、前端/嵌入页 `assets`、`fluent-emojis`、`tossface-emojis/dist` 及各包 `package.json`/运行时 `node_modules`。完整清单以 `Dockerfile` 为准；改动后用 Docker build 验证。
