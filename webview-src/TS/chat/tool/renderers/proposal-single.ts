/**
 * proposal-single - vs_propose_single 单提案渲染
 *
 * 主体直接复用 write / edit 渲染器：
 *   · 新建文件（create）→ write 渲染器画完整文件内容
 *   · 修改文件（edit）→ edit 渲染器画 details.patch 的 diff
 * 工具返回的文字统一小号灰斜体（.proposal-note），排在正文/diff 之后。
 */
import type { ToolRenderer, ToolRenderContext } from "../types.js";
import { writeRenderer } from "./write.js";
import { editRenderer } from "./edit.js";
import { ensureResultHost, refold } from "../dom-helpers.js";
import { scrollToBottom } from "../../bubbles.js";
import { textOf } from "../file-render.js";
import {
    proposalModeFromArgs,
    toEditRendererArgs,
    toWriteRendererArgs,
    type ProposalToolMode,
} from "../proposal-rules.js";
import { applyProposalOutcomeToBubble } from "../../proposal-outcome.js";

interface SingleState {
    mode: ProposalToolMode | null;
    note: string | null;
}

const states = new WeakMap<HTMLElement, SingleState>();

function stateOf(bubble: HTMLElement): SingleState {
    let state = states.get(bubble);
    if (!state) {
        state = { mode: null, note: null };
        states.set(bubble, state);
    }
    return state;
}

function markProposal(bubble: HTMLElement, details: unknown): void {
    if (!details || typeof details !== "object") return;
    const id = Object.getOwnPropertyDescriptor(details, "proposalId")?.value;
    if (typeof id !== "string" || !id) return;
    bubble.dataset.proposalKind = "single";
    bubble.dataset.proposalId = id;
    applyProposalOutcomeToBubble(bubble);
}

function appendNote(ctx: ToolRenderContext, text: string): void {
    const host = ensureResultHost(ctx.bubble);
    host.classList.remove("error");
    const body = host.querySelector(".result-body") as HTMLElement | null;
    if (!body) return;
    body.querySelectorAll(".proposal-note").forEach((el) => el.remove());
    const note = document.createElement("div");
    note.className = "part-text proposal-note";
    note.textContent = text;
    body.appendChild(note);
    refold(ctx.bubble);
    scrollToBottom();
}

export const proposeSingleRenderer: ToolRenderer = {
    name: "vs_propose_single",
    pendingArgsLabel: "正在生成提案…",
    prepare(ctx, data) {
        markProposal(ctx.bubble, data.details);
    },
    renderArgs(ctx, args) {
        const state = stateOf(ctx.bubble);
        const mode = proposalModeFromArgs(args);
        state.mode = mode;
        if (mode === "create") {
            const writeArgs = toWriteRendererArgs(args);
            if (writeArgs) {
                writeRenderer.renderArgs?.(ctx, writeArgs);
                return;
            }
        }
        if (mode === "edit") {
            const editArgs = toEditRendererArgs(args);
            if (editArgs) {
                editRenderer.renderArgs?.(ctx, editArgs);
                return;
            }
        }
        ctx.showRaw(ctx.rawArgs(args), "提案参数不完整，以下为原始内容：");
    },
    renderResult(ctx, parts, isError, streaming) {
        if (isError) {
            editRenderer.renderResult?.(ctx, parts, true, streaming);
            return;
        }
        const text = textOf(parts);
        if (!text.trim()) return;
        stateOf(ctx.bubble).note = text;
        appendNote(ctx, text);
    },
    renderDetails(ctx, details) {
        markProposal(ctx.bubble, details);
        const state = stateOf(ctx.bubble);
        if (state.mode === "edit") {
            editRenderer.renderDetails?.(ctx, details);
        }
        // edit 的 diff 会清空 result-body，必须把返回文字重新补到末尾
        if (state.note) appendNote(ctx, state.note);
    },
};
