/**
 * draft-command - pi 侧主动创建草稿仓库的斜杠命令
 *
 * 与自动触发的区别：用户显式输入命令，仍先检查是否已存在，避免重复创建。
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createDraftRepo, draftRepoExists, isGitRepository, resetDraftRepo } from "../bridge/draft/repo.js";
import {
    PROPOSAL_RESET_ENTRY_CUSTOM_TYPE,
    type ProposalResetEntry,
} from "../bridge/proposal-take.js";
import { applyProposalStatus } from "../bridge/proposal-status.js";

export const CREATE_DRAFT_REPO_COMMAND = "create-draft-repo";
export const RESET_DRAFT_REPO_COMMAND = "reset-draft-repo";

export function registerDraftCommand(pi: ExtensionAPI, onReset?: () => void): void {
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

    pi.registerCommand(RESET_DRAFT_REPO_COMMAND, {
        description: "完全重置草稿仓库（会打断当前提案监控/审核，并按当前工作区重建初始快照）",
        handler: async (_args, ctx) => {
            const root = typeof ctx.cwd === "string" && ctx.cwd.trim() ? ctx.cwd : process.cwd();
            if (!(await isGitRepository(root))) {
                if (ctx.hasUI) ctx.ui.notify("当前路径不是 Git 仓库，无法重置草稿仓库", "error");
                return;
            }
            if (ctx.hasUI) {
                const ok = await ctx.ui.confirm(
                    "重置草稿仓库",
                    "会打断当前提案监控/审核，并清空草稿仓库全部历史与审核进度，按当前工作区重建初始快照。继续？",
                );
                if (!ok) {
                    ctx.ui.notify("已取消重置草稿仓库", "info");
                    return;
                }
            }
            try {
                const result = await resetDraftRepo(root);
                onReset?.();
                applyProposalStatus(ctx, "idle");
                const entry: ProposalResetEntry = {
                    version: 1,
                    at: Date.now(),
                    workspaceRoot: root,
                };
                pi.appendEntry(PROPOSAL_RESET_ENTRY_CUSTOM_TYPE, entry);
                if (ctx.hasUI) {
                    ctx.ui.notify(
                        `草稿仓库已重置（mainHead=${result.meta.mainHead ?? "none"}）`,
                        "info",
                    );
                }
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                if (ctx.hasUI) ctx.ui.notify(`重置草稿仓库失败: ${msg}`, "error");
            }
        },
    });
}
