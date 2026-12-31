/**
 * draft-command - pi 侧主动创建草稿仓库的斜杠命令
 *
 * 与自动触发的区别：用户显式输入命令，仍先检查是否已存在，避免重复创建。
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createDraftRepo, draftRepoExists, isGitRepository } from "../bridge/draft/repo.js";

export const CREATE_DRAFT_REPO_COMMAND = "create-draft-repo";

export function registerDraftCommand(pi: ExtensionAPI): void {
    pi.registerCommand(CREATE_DRAFT_REPO_COMMAND, {
        description: "为当前工作区创建草稿仓库（已存在不重复创建）",
        handler: async (_args, ctx) => {
            const root = typeof ctx.cwd === "string" && ctx.cwd.trim() ? ctx.cwd : process.cwd();
            if (!(await isGitRepository(root))) {
                if (ctx.hasUI) ctx.ui.notify("当前路径不是 Git 仓库，无法创建草稿仓库", "error");
                return;
            }
            if (draftRepoExists(root)) {
                if (ctx.hasUI) ctx.ui.notify("当前工作区的草稿仓库已存在", "info");
                return;
            }
            if (ctx.hasUI) {
                const ok = await ctx.ui.confirm(
                    "创建草稿仓库",
                    "草稿仓库用于记录每次工具调用后的工作区快照，存放在工作区 .pi/pi-bridge-vs/drafts/ 下。\n" +
                        "它是独立仓库，不复制主仓库历史；不需要时可手动删除。",
                );
                if (!ok) {
                    ctx.ui.notify("已取消创建草稿仓库", "info");
                    return;
                }
            }
            try {
                const result = await createDraftRepo(root);
                if (ctx.hasUI) {
                    ctx.ui.notify(result.created ? "草稿仓库已创建" : "当前工作区的草稿仓库已存在", "info");
                }
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                if (ctx.hasUI) ctx.ui.notify(`创建草稿仓库失败: ${msg}`, "error");
            }
        },
    });
}
