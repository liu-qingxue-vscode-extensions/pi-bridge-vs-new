/**
 * ls - 路径摘要 + 两列目录列表（隐藏灰 / 目录蓝 / 文件默认）
 */
import type { ToolRenderer } from "../types.js";
import { textOf } from "../file-render.js";
import { setFilePathMeta } from "../path-display.js";
import { renderGenericResultParts } from "../result-render.js";
import { parseLsOutput } from "../ls-parse.js";
import { renderPathListBody } from "../path-list-body.js";

function lsPathOf(args: unknown): string {
    if (args && typeof args === "object") {
        const p = (args as { path?: unknown }).path;
        if (typeof p === "string" && p.trim()) return p;
    }
    return ".";
}

export const lsRenderer: ToolRenderer = {
    name: "ls",
    pendingArgsLabel: "正在列出目录…",
    renderArgs(ctx, args) {
        setFilePathMeta(ctx.bubble, lsPathOf(args));
        ctx.refold();
    },
    renderResult(ctx, parts, isError, streaming) {
        if (isError) {
            renderGenericResultParts(ctx.bubble, parts, true, streaming, "ls");
            return;
        }
        renderPathListBody(ctx, parseLsOutput(textOf(parts)));
    },
};
