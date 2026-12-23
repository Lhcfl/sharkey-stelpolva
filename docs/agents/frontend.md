# 前端固定做法

## i18n 与 locales

三个目录的关系：

- `locales/` 是 workspace 包（`package.json` 名称 `locales`），也是 Misskey 的基础 yml 所在；`pnpm --filter locales build` 运行 `locales/build.js` + `locales/generateDTS.js`。
- `sharkey-locales/` 是 Sharkey 的覆盖层；`stpv-locales/{zh-CN,en-US,zh-WY}.yml` 是本站 Stelpolva 的覆盖层（根目录，不是独立 workspace 包）。
- 构建时 `locales/index.js` 合并 `locales/*.yml`、`sharkey-locales/*.yml`、`stpv-locales/*.yml`（后者覆盖前者），生成 `locales/index.js`、`locales/version.js`；`locales/generateDTS.js` 合并 `locales/ja-JP.yml`、`sharkey-locales/en-US.yml`、`stpv-locales/zh-CN.yml` 生成 `locales/index.d.ts`（已提交的生成产物）。改文案只改 yml，然后 `pnpm --filter locales build`，不要手改生成文件。

前端从 `@/i18n.js` 导入 `i18n`（实际是 `packages/frontend-shared/js/i18n.ts` 的 `I18n<Locale>` 实现在 `packages/frontend-shared/js/config.ts` 创建的单例）：

- `i18n.ts`：无参数文案/嵌套文案的字符串；用法 `i18n.ts.someKey` 或 `i18n.ts.group.someKey`。
- `i18n.tsx`：带 `{param}` 占位符的文案在构建时变成函数；用法 `i18n.tsx.group.someKey({ param: value })`。`tsx` 不是 React，只是 I18n 类暴露的第二个命名空间。
- `i18n.t(...)` 已标记 deprecated，优先直接用 `ts` / `tsx`；新文案键按 `stpv` 前缀规则，已有旧 key（如 `makePrivate`）保持不动。
- 前端页面/JS 不拼接需要翻译的模板字符串，也不让后端返回拼好的自然语言：后端返回数据/错误码，前端用 i18n 拼。
- 危险操作确认短语固定英文原串（如 `make private` / `delete`）不走 i18n，仅作前端门禁；细节见 `docs/agents/backend.md`。

## 组件：全局注册 vs 显式 import

不要用组件名前缀判断是否全局注册。全局组件清单以 `packages/frontend/src/components/index.ts` 为准（由 `packages/frontend/src/boot/common.ts` 注册）：
`Mfm`、`PageWithHeader`、`PageWithAnimBg`、`MkPageHeader`、`MkStickyContainer`、`MkA`、`MkAcct`、`MkAvatar`、`MkEmoji`、`MkCustomEmoji`、`MkCondensedLine`、`MkUserName`、`MkEllipsis`、`MkTime`、`MkUrl`、`I18n`、`RouterView`、`NestedRouterView`、`StackingRouterView`、`MkLoading`、`MkError`、`MkAd`、`MkLazy`、`MkResult`、`MkSystemIcon`、`SearchMarker`、`SearchLabel`、`SearchKeyword`、`SearchIcon` 等（以文件为准）。

其余组件都要显式 `import`：

```ts
import MkInput from '@/components/MkInput.vue';
import MkSelect from '@/components/MkSelect.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkButton from '@/components/MkButton.vue';
import MkNotes from '@/components/MkNotes.vue';
import FormSection from '@/components/form/section.vue';
import FormSplit from '@/components/form/split.vue';
```

- 页面优先 `PageWithHeader` + `<div class="_spacer" style="--MI_SPACER-w: ...;">`，不要手写 `MkStickyContainer`/`MkPageHeader`/`MkSpacer` 组合。
- 优先标准组件和全局布局类（`_gaps_m`、`_gaps_s` 等）；不要手写主题 CSS 变量，组件类会适配主题。`MkInfo` 内直接放内容，不再包 `<p>`。
- 本站定制页面放在 `packages/frontend/src/pages/stpv/`；需要登录的页面在路由中注册（见 `packages/frontend/src/router.definition.ts`）。
- 前端异步保持简单：轻量 count 请求直接 watch 调用赋值，不要无必要地加 debounce、`AbortController`、requestId 竞态控制。
- 注释一律英文。
- 前端类型检查配置见 `docs/agents/testing.md`（不要改 `packages/frontend/tsconfig.json`）。
