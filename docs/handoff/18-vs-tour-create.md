# vs_tour_create / vs_tour_edit 渲染器

- `renderers/tour-tool.ts` 提供共用渲染器工厂；`vs-tour-create.ts` / `vs-tour-edit.ts` 分别注册 `vs_tour_create` / `vs_tour_edit`，都用剧本面板同款卡片（`.tr-item`）渲染结果，默认收起（`collapsed`），点击标题/分割线展开帧列表；参数区隐藏，不展示原始 steps JSON。
- 返回文本拆分（`tour-create-parse.ts`）：
  - 第一行元信息（标题/帧数/id/时间）不展示——卡片头部已经包含；
  - 剩余末句提示（如 play=true 时「已请求 VS Code 播放该剧本。」）以 `.wrapper-note` 小号灰色斜体显示。
- 卡片数据优先取 `details` 的 outline steps；旧历史/`vs_pause` 包装路径可用 `args.steps` 兜底（note 预览规则与剧本面板一致：空白折叠，60 字截断加 `…`）。
- `in-pi/tour-tools.ts` 的 `vs_tour_create` / `vs_tour_edit` details 都扩展为 `tourOutline(tour)`（包含 steps 预览）。
- 纯规则测试：`scripts/test/tour-create-parse.test.ts`。

## 播放 / 删除按钮（懒置灰）

- 卡片头部带「播放」「删除」按钮（同剧本面板），点击经 `tourPlay` / `tourDelete` 发到 `ChatHost`，宿主复用 `ToursActions`（删除仍弹模态确认，播放走 `TourPlayer`）。
- 卡片渲染只依赖工具历史里的 args/details（独立信源），即使剧本文件后来被删除，历史卡片仍能正常显示。
- 懒判定：初始按钮可用；点击播放/删除后宿主返回 `tourActionResult`，若 `missing` 则卡片内显示“未找到剧本”并禁用两个按钮（同时宿主弹 VS Code 警告）；删除成功显示“已删除”并禁用按钮；取消删除不改状态。
- 结果回执类型：`pub-type/backend-chat-msg/index.d.ts` 的 `tourActionResult`；状态映射纯规则 `tourActionCardState` 已补单测。

## play 参数（0.0.54 起）

- `vs_tour_create` / `vs_tour_edit` 新增可选 `play?: boolean`（默认 false）：为 true 时工具成功后追加 `vs-tour-play` 自定义条目，宿主立即播放该剧本。
- 已删除 `vs_tour_play` 工具；播放动作由 create/edit 的 play 参数、剧本面板与聊天卡片按钮触发。
