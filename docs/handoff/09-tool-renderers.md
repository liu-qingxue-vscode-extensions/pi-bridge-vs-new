# 工具渲染器注册表框架

- 目录：`webview-src/TS/chat/tool/`
  - `core.ts`：气泡骨架（外框/head/meta/tool-body）、`createToolBubble`、`showToolArgsPending`、`appendToolArgsRaw`、`fillToolBubble`、`getToolData`
  - `types.ts`：`ToolRenderer` + `ToolRenderContext`
  - `registry.ts`：`registerToolRenderer` / `getToolRenderer`（find 不到走 default）
  - `renderers/default.ts`：未注册工具的裸渲染兜底（键值对参数 + 通用文本/图片结果 + details.patch diff）
  - `renderers/read.ts` / `write.ts` / `edit.ts` / `bash.ts`：各工具独立渲染器
  - `renderers/index.ts`：内置渲染器注册表
  - 公共能力（可复用，不按工具堆 switch）：`dom-helpers.ts`（meta/refold/结果宿主/状态/命令摘要/兜底）、`file-render.ts`（代码/MD/纯文本）、`result-render.ts`（通用 parts）、`diff-render.ts`、`path-display.ts`
- 统一入口仍是 `fillToolBubble(bubble, patch)`（实时流与 snapshot 共用）；按 `bubble.dataset.tool` 查注册表，某阶段 renderer 未实现则该阶段自动回落到 defaultRenderer。
- 新增工具渲染器：在 `renderers/` 写一个导出 `ToolRenderer` 的文件（可只实现 `pendingArgsLabel/renderArgs/renderResult/renderDetails` 中的需要项），在 `renderers/index.ts` 加一行 `registerToolRenderer(...)`。未注册工具自动走默认裸渲染。
- 行为保持：read 路径+范围、write 参数内容先画、edit details.patch diff（有 hasDiff 后结果不覆盖）、bash 命令行+输出+`>>>>>` 分隔、通用键值对/图片/未知 part 兜底都与重构前一致。
- 原 `webview-src/TS/chat/tool.ts` 已删除，引用改为 `./tool/index.js`。
