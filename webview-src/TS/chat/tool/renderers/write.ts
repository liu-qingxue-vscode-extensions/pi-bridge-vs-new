/**
 * write - 路径摘要 + 参数里的完整内容先画出来；接受/拒绝错误时用结果显示
 */
import type { ToolRenderer } from "../types.js";
import { renderFileBody, textOf } from "../file-render.js";
import { setFilePathMeta } from "../path-display.js";

export const writeRenderer: ToolRenderer = {
    name: "write",
    pendingArgsLabel: "正在写入…",
    renderArgs(ctx, args) {
        const path = (args as { path?: unknown } | null)?.path;
        if (typeof path !== "string") {
            ctx.showRaw(ctx.rawArgs(args), "参数缺少 path，以下为原始内容：");
            return;
        }
        setFilePathMeta(ctx.bubble, path);
        const content = (args as { content?: unknown } | null)?.content;
        if (typeof content === "string") renderFileBody(ctx.bubble, content, false);
        else ctx.showRaw(ctx.rawArgs(args), "write 参数缺少 content，以下为原始内容：");
        ctx.refold();
    },
    renderResult(ctx, parts, isError) {
        if (!isError) return; // 已经用参数里的内容画过了
        renderFileBody(ctx.bubble, textOf(parts), true);
    },
};
