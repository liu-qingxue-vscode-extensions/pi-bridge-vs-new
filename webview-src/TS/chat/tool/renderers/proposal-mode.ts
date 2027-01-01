/**
 * proposal-mode - vs_proposal_start / vs_proposal_end 渲染
 *
 * 只展示返回文字：小号、灰色、斜体（.proposal-note）；不展示空参数区。
 * 出错时仍走通用错误样式（fillToolBubble 会退回默认渲染器）。
 */
import type { ToolRenderer, ToolRenderContext } from "../types.js";
import { ensureResultHost, refold } from "../dom-helpers.js";
import { renderGenericResultParts } from "../result-render.js";
import { textOf } from "../file-render.js";
import { scrollToBottom } from "../../bubbles.js";
import { applyProposalOutcomeToBubble } from "../../proposal-outcome.js";

function renderModeResult(
    ctx: ToolRenderContext,
    parts: unknown[],
    isError: boolean,
    streaming: boolean,
    tool: string,
): void {
    if (isError) {
        renderGenericResultParts(ctx.bubble, parts, true, streaming, tool);
        return;
    }
    const host = ensureResultHost(ctx.bubble);
    host.classList.remove("error");
    const body = host.querySelector(".result-body") as HTMLElement | null;
    if (!body) return;
    body.textContent = "";
    const text = textOf(parts);
    if (text.trim()) {
        const note = document.createElement("div");
        note.className = "part-text proposal-note";
        note.textContent = text;
        body.appendChild(note);
    } else if (!streaming) {
        body.textContent = "(无输出)";
    }
    refold(ctx.bubble);
    scrollToBottom();
}

function markTake(bubble: HTMLElement, details: unknown): void {
    if (!details || typeof details !== "object") return;
    const id = Object.getOwnPropertyDescriptor(details, "takeId")?.value;
    if (typeof id !== "string" || !id) return;
    bubble.dataset.proposalKind = "take";
    bubble.dataset.proposalId = id;
    applyProposalOutcomeToBubble(bubble);
}

export function createProposalModeRenderer(name: string, pendingArgsLabel: string): ToolRenderer {
    return {
        name,
        pendingArgsLabel,
        prepare(ctx, data) {
            if (name === "vs_proposal_end") markTake(ctx.bubble, data.details);
        },
        renderArgs(ctx) {
            const call = ctx.bubble.querySelector<HTMLElement>(".tool-call");
            if (call) call.hidden = true;
            ctx.refold();
        },
        renderResult(ctx, parts, isError, streaming) {
            renderModeResult(ctx, parts, isError, streaming, name);
        },
    };
}
