/**
 * vs_tour_delete - 顶部参数名字 + 红色分割线，下方结果提示弱化样式
 */
import type { ToolRenderer, ToolRenderContext } from "../types.js";
import { ensureResultHost, refold } from "../dom-helpers.js";
import { renderGenericResultParts } from "../result-render.js";
import { textOf } from "../file-render.js";
import { scrollToBottom } from "../../bubbles.js";
import { tourDeleteName } from "../tour-create-parse.js";

const states = new WeakMap<HTMLElement, { args: unknown }>();

function stateOf(ctx: ToolRenderContext): { args: unknown } {
    let state = states.get(ctx.bubble);
    if (!state) {
        state = { args: undefined };
        states.set(ctx.bubble, state);
    }
    return state;
}

function renderDeleteResult(ctx: ToolRenderContext, rawText: string): void {
    const name = tourDeleteName(stateOf(ctx).args, rawText);
    const host = ensureResultHost(ctx.bubble);
    host.classList.remove("error");
    const body = host.querySelector(".result-body") as HTMLElement;
    body.innerHTML = "";

    if (name) {
        const heading = document.createElement("div");
        heading.className = "tour-delete-name";
        heading.textContent = name;
        body.appendChild(heading);
    }
    if (rawText.trim()) {
        const note = document.createElement("div");
        note.className = "part-text wrapper-note";
        note.textContent = rawText.trim();
        body.appendChild(note);
    }
    refold(ctx.bubble);
    scrollToBottom();
}

export const vsTourDeleteRenderer: ToolRenderer = {
    name: "vs_tour_delete",
    pendingArgsLabel: "正在删除剧本…",
    renderArgs(ctx, args) {
        stateOf(ctx).args = args;
        const call = ctx.bubble.querySelector<HTMLElement>(".tool-call");
        if (call) call.hidden = true;
        ctx.refold();
    },
    renderResult(ctx, parts, isError, streaming) {
        if (isError) {
            renderGenericResultParts(ctx.bubble, parts, true, streaming, "vs_tour_delete");
            return;
        }
        renderDeleteResult(ctx, textOf(parts));
    },
};
