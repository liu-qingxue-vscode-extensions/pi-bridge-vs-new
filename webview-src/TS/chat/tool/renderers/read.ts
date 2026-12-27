/**
 * read - 路径 + 行范围摘要 + 文件内容（Markdown / 代码 / 纯文本）
 */
import type { ToolRenderer } from "../types.js";
import { formatReadRange } from "../../../display-optimizer.js";
import { renderFileBody, textOf } from "../file-render.js";
import { setFilePathMeta } from "../path-display.js";

export const readRenderer: ToolRenderer = {
    name: "read",
    pendingArgsLabel: "正在读取…",
    renderArgs(ctx, args) {
        const path = (args as { path?: unknown } | null)?.path;
        if (typeof path !== "string") {
            ctx.showRaw(ctx.rawArgs(args), "参数缺少 path，以下为原始内容：");
            return;
        }
        setFilePathMeta(ctx.bubble, path, formatReadRange(args));
        ctx.refold();
    },
    renderResult(ctx, parts, isError) {
        renderFileBody(ctx.bubble, textOf(parts), !!isError);
    },
};
