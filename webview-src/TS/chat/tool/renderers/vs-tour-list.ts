/**
 * vs_tour_list - 空列表显示弱化小字；有内容显示可点击「剧本面板」小块
 */
import type { ToolRenderer, ToolRenderContext } from "../types.js";
import { ensureResultHost, refold } from "../dom-helpers.js";
import { renderGenericResultParts } from "../result-render.js";
import { textOf } from "../file-render.js";
import { scrollToBottom } from "../../bubbles.js";
import { post } from "../../../post.js";
import { isTourListEmpty } from "../tour-create-parse.js";

function renderListResult(ctx: ToolRenderContext, rawText: string): void {
    const host = ensureResultHost(ctx.bubble);
    host.classList.remove("error");
    const body = host.querySelector(".result-body") as HTMLElement;
    body.innerHTML = "";

    if (isTourListEmpty(rawText)) {
        const note = document.createElement("div");
        note.className = "part-text wrapper-note";
        note.textContent = rawText.trim();
        body.appendChild(note);
    } else {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "tour-panel-chip";
        btn.textContent = "剧本面板";
        btn.title = "打开剧本面板";
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            post({ kind: "openTours" });
        });
        body.appendChild(btn);
    }
    refold(ctx.bubble);
    scrollToBottom();
}

export const vsTourListRenderer: ToolRenderer = {
    name: "vs_tour_list",
    pendingArgsLabel: "正在查看剧本…",
    renderArgs(ctx) {
        const call = ctx.bubble.querySelector<HTMLElement>(".tool-call");
        if (call) call.hidden = true;
        ctx.refold();
    },
    renderResult(ctx, parts, isError, streaming) {
        if (isError) {
            renderGenericResultParts(ctx.bubble, parts, true, streaming, "vs_tour_list");
            return;
        }
        renderListResult(ctx, textOf(parts));
    },
};
