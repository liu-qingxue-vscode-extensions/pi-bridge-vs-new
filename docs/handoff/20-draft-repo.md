# 草稿仓库（第一阶段）

## 定位

- 草稿仓库是**工作区本地、独立的 git 仓库**，记录每次工具调用后的工作区快照；
- 不包含主仓库历史；当前阶段只负责产出草稿提交，不实现提案开始/结束、回退、审核状态机（留给下一阶段消费）；
- `proposalDescription` 可选参数与可写工具清单也留到后续阶段。

## 目录结构

全部放在工作区内的 `.pi/pi-bridge-vs/`：

```text
<workspace>/.pi/pi-bridge-vs/
├── meta.json                 # version/workspaceRoot/createdAt/mainHead
├── tours/                    # 剧本（已从全局目录迁移到工作区）
└── drafts/
    └── repo.git/             # 独立 GIT_DIR；--work-tree=<workspace>
```

- 主仓库忽略：创建草稿仓库或写入剧本时，会把 `<workspace>/.pi/pi-bridge-vs/` 写进主仓库 `.git/info/exclude`（只写本机 exclude，不改受版本控制的 `.gitignore`；已忽略则跳过；非 git 工作区跳过）；
- 草稿仓库自身在 `repo.git/info/exclude` 中强制排除 `/.pi/pi-bridge-vs/` 和 `/.git/`，避免递归捕获；
- 草稿仓库尊重工作区 `.gitignore`，忽略的构建产物不进入快照。

## 创建流程

- 触发：聊天面板 ready、打开/切换会话、创建新会话（`sessions.setSessionDisplayedHandler` / `chat.onReady`）；
- 仅对 Git 仓库路径生效：先校验工作区位于 Git 工作树内（`git rev-parse --is-inside-work-tree`），非仓库路径直接跳过，不询问、不创建、不捕获；
- 检查 `drafts/repo.git/HEAD` 是否存在；存在则跳过；
- 不存在且未被拒绝过 → 询问“是否为当前工作区创建草稿仓库？”（创建/不创建）；
- 拒绝记录在 VS Code `globalState` 的 `pi-bridge.draftRepo.deniedWorkspaces`（按工作区绝对路径），后续自动触发不再询问；
- pi 侧斜杠命令：`/create-draft-repo`（`src/in-pi/draft-command.ts`），主动触发同样的检查/询问/创建流程；已存在不重复创建；即使之前拒绝过也会重新询问；
- 初始化：`git init --bare --initial-branch=main` → 写草稿 `info/exclude` → `git add -A` → `commit --allow-empty "draft: init"` → 原子 rename 到 `repo.git` → 写 `meta.json`；`meta.json.mainHead` 记录创建时主仓库 HEAD（空 Git 仓库/尚无提交时为 null）。

## 捕获流程

- 位置：in-pi 扩展 `pi.on("tool_result")` hook（每次工具调用结束、结果回模型前；先捕获再做等翻译闸门）；
- 工作区相对草稿 HEAD 有变化才提交：`git add -A` → `git diff --cached --quiet HEAD --`；
- 提交 message 结构：

```text
draft: <toolName>

Pi-Tool: <toolName>
Pi-Tool-Call: <toolCallId>
Pi-Tool-Error: true   # 仅工具报错时
```

- 每次捕获串行排队（`captureQueues`），避免并行工具同时写 index；
- 草稿仓库不存在时静默返回 `reason:"absent"`（非 Git 仓库路径不会创建草稿仓库，因此也不会捕获）；操作失败不抛出到工具结果，仅记录日志。

## 关键文件

- `src/bridge/workspace-data.ts`：工作区数据目录/主仓库 ignore 保护
- `src/bridge/draft/repo.ts`：草稿仓库初始化、是否存在、capture、meta
- `src/view/draft-repo-service.ts`：创建询问、拒绝记忆、命令入口
- `src/in-pi/index.ts`：tool_result hook 调用 capture
- `src/bridge/tour/storage.ts`：剧本改为工作区本地 `.pi/pi-bridge-vs/tours`
- `scripts/test/draft-repo.test.ts`：草稿仓库初始化/忽略/捕获/串行/钩子测试
