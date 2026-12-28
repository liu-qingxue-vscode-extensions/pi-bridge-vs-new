# vs_tour_list / vs_tour_delete 渲染 + 面板默认收起

- `vs_tour_delete`（`renderers/vs-tour-delete.ts`）：
  - 参数区隐藏，顶部渲染 `args.tour` 名字（缺失时从结果文本「已删除剧本「...」」提取），名字用红色删除线横切（line-through）；
  - 下方结果提示「已删除剧本...」用 `.wrapper-note`（小号灰色斜体）。
- `vs_tour_list`（`renderers/vs-tour-list.ts`）：
  - 空列表（文本 `还没有任何剧本。`）→ `.wrapper-note` 小字灰色斜体；
  - 有内容 → 渲染一个「剧本面板」小块按钮，点击 `post({kind:"openTours"})` 打开剧本面板。
- `webview-src/tours.ts`：默认收起所有剧本（`expanded` 集合记录已展开项；刷新后保留已展开项、新剧本默认收起）。
- 纯规则 `tourDeleteName` / `isTourListEmpty` 已补单测。
