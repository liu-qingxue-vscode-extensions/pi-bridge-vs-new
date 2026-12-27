# 自由按钮容器拆分（第四阶段）

- `webview-src/TS/chat/cmdrail.ts`（597 行）拆成目录：
  - `cmdrail/rules.ts`：纯规则（显示名 / codicon/图片源判定 / 图标来源 / 文字首字兜底 / 弹层定位 / 落点计算）
  - `cmdrail/drag.ts`：拖拽重排（中点快照、容器级落点、幽灵图、drop 后吃掉 click）
  - `cmdrail/render.ts`：渲染、弹层、点击/右键交互、popover 关闭时机
  - `cmdrail.ts`：对外入口（保留 setRailCommands / setupCmdRail）
- 原注释/行为约定转成 `scripts/test/cmdrail-rules.test.ts`：
  - codicon 名格式（小写字母数字减号）与图片源识别
  - 显示名：label 优先 → 命令（不带斜杠）→ (未命名)
  - iconData 优先于图片源主路径
  - 文字兜底：中文取首字；英文/符号全量并 3+ `sm`、5+ `tiny`
  - 弹层定位：右侧放不下翻左并 flip，垂直居中夹在视口 4px 内
  - 拖拽落点：中点分割；末尾用最后一个按钮 + `before=false`
- 外部调用方仍从 `./cmdrail.js` 导入；测试 241 项（240 通过，1 项本地模型不可达跳过）。
