# 前端展示优化器（路径 + read 范围）

- 文件：`webview-src/TS/display-optimizer.ts`（纯函数，前端只读展示；不改原始数据/路径/发送参数）。
- 路径规则 `optimizeDisplayPath(path, cwd)`：
  - 绝对路径在 cwd 下 → 相对 cwd 的路径（`src/a.ts`；cwd 自身为 `.`）
  - 相对路径按 cwd 解析后套用同一规则；解析到 cwd 外 → 绝对路径（如 `../other` → `/home/.../other`）
  - 不在 cwd 下 → 规范化绝对路径；`~` 开头原样保留；cwd 未知时保留相对路径
  - 支持 Windows 盘符与 `\` 归一化成 `/`
- read 摘要行：`renderPathLine` 对 read 在路径后追加 ` · 第 64-81 行`：
  - offset(64)+limit(18) → `第 64-81 行`；limit=1 → `第 64 行`
  - 只有 offset → `第 64 行起`；只有 limit → `前 18 行`；都没给不追加
  - 参数可为数字或数字字符串（与 pi 原生 render-utils 一致）
- 应用位置：聊天工具块 read/write/edit 的 `.tool-meta` 路径行（`bubble.dataset.path` 仍保存原始路径供语言识别/结果渲染）；聊天流提案面板的 `.pp-file` 路径。
- 测试：`scripts/test/display-optimizer.test.ts`（路径规则/相对路径/cwd 未知/`~`/Windows 边界 + read 范围文案）。
