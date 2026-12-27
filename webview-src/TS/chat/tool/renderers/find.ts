/**
 * find - 路径 + pattern 摘要 + 两列路径列表（与 ls 相同，仅摘要追加 PATTERN）
 */
import type { ToolRenderer } from "../types.js";
import { textOf } from "../file-render.js";
import { setFilePathMeta } from "../path-display.js";
import { renderGenericResultParts } from "../result-render.js";
import { parseFindOutput } from "../ls-parse.js";
import { renderPathListBody } from "../path-list-body.js";

function findPathOf(args: unknown): string {
    if (args && typeof args === "object") {
        const p = (args as { path?: unknown }).path;
        if (typeof p === "string" && p.trim()) return p;
    }
    return ".";
}

function findPatternOf(args: unknown): string {
    if (args && typeof args === "object") {
        const p = (args as { pattern?: unknown }).pattern;
        if (typeof p === "string") return p;
    }
    return "";
}

export const findRenderer: ToolRenderer = {
    name: "find",
    pendingArgsLabel: "正在查找文件…",
    renderArgs(ctx, args) {
        const pattern = findPatternOf(args);
        setFilePathMeta(ctx.bubble, findPathOf(args), pattern || undefined, " | ");
        ctx.refold();
    },
    renderResult(ctx, parts, isError, streaming) {
        if (isError) {
            renderGenericResultParts(ctx.bubble, parts, true, streaming, "find");
            return;
        }
        renderPathListBody(ctx, parseFindOutput(textOf(parts)));
    },
};
