/**
 * default - 未注册工具的裸渲染兜底：通用键值对参数 + 通用文本/图片结果
 */
import type { ToolRenderer, ToolRenderContext } from "../types.js";
import { refold } from "../dom-helpers.js";
import { renderGenericResultParts } from "../result-render.js";
import { renderDiffDetails } from "../diff-render.js";

function renderGenericArgs(ctx: ToolRenderContext, args: unknown): void {
    const bubble = ctx.bubble;
    const host = bubble.querySelector(".tool-args") as HTMLElement | null;
    if (!host) return;
    host.innerHTML = "";
    if (args === undefined || args === null) return;
    if (typeof args !== "object" || Array.isArray(args)) {
        host.textContent = JSON.stringify(args, null, 2);
        return;
    }
    const entries = Object.entries(args as Record<string, unknown>);
    if (!entries.length) {
        host.textContent = "(无参数)";
        return;
    }
    for (const [k, v] of entries) {
        const row = document.createElement("div");
        row.className = "arg-row fold-unit"; // 每个参数 = 一个折叠单元

        // B38:不再做每行的折叠箭头 折叠统一交给顶栏(用户定的)
        const key = document.createElement("span");
        key.className = "arg-key";
        key.textContent = k;

        const val = document.createElement("span");
        val.className = "arg-val";
        val.textContent = typeof v === "string" ? v : JSON.stringify(v, null, 2);

        row.append(key, val);
        host.appendChild(row);
    }
    refold(bubble);
}

export const defaultRenderer: ToolRenderer = {
    name: "default",
    pendingArgsLabel: "正在生成参数…",
    renderArgs: renderGenericArgs,
    renderResult(ctx, parts, isError, streaming) {
        renderGenericResultParts(ctx.bubble, parts, !!isError, !!streaming, ctx.tool);
    },
    renderDetails(ctx, details) {
        renderDiffDetails(ctx.bubble, details);
    },
};
