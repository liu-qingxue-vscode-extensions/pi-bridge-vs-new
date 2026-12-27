/**
 * edit - 路径摘要 + 结果（有 details.patch 时由 diff 覆盖）
 */
import type { ToolRenderer } from "../types.js";
import { setFilePathMeta } from "../path-display.js";
import { renderGenericResultParts } from "../result-render.js";
import { renderDiffDetails } from "../diff-render.js";

export const editRenderer: ToolRenderer = {
    name: "edit",
    pendingArgsLabel: "正在生成修改…",
    renderArgs(ctx, args) {
        const path = (args as { path?: unknown } | null)?.path;
        if (typeof path !== "string") {
            ctx.showRaw(ctx.rawArgs(args), "参数缺少 path，以下为原始内容：");
            return;
        }
        setFilePathMeta(ctx.bubble, path);
        ctx.refold();
    },
    renderResult(ctx, parts, isError, streaming) {
        if (ctx.bubble.dataset.hasDiff) return;
        renderGenericResultParts(ctx.bubble, parts, !!isError, !!streaming, "edit");
    },
    renderDetails(ctx, details) {
        renderDiffDetails(ctx.bubble, details);
    },
};
