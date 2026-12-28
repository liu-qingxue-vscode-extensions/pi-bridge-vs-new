/**
 * tour-tool - vs_tour_create / vs_tour_edit 共用的剧本卡片渲染
 *
 * 用剧本面板卡片渲染结果（默认收起），末行提示用弱化样式；
 * 卡片信源只来自工具历史 args/details，剧本之后被删也能继续渲染（按钮懒置灰）。
 */
import type { ToolRenderer, ToolRenderContext } from "../types.js";
import { ensureResultHost, refold } from "../dom-helpers.js";
import { renderGenericResultParts } from "../result-render.js";
import { textOf } from "../file-render.js";
import { scrollToBottom } from "../../bubbles.js";
import { post } from "../../../post.js";
import {
    parseTourCreateData,
    splitTourCreateResult,
    tourActionCardState,
    type TourEmbedData,
    type TourEmbedStep,
} from "../tour-create-parse.js";

interface TourState {
    args: unknown;
    details: unknown;
    rawText?: string;
}

function stepTooltip(s: TourEmbedStep): string {
    const range = `${s.file}:${s.line}${s.endLine !== undefined && s.endLine !== s.line ? `-${s.endLine}` : ""}`;
    if (s.broken) return `${range}\n⚠ 已失效：${s.brokenReason ?? "代码已变更"}`;
    return `${range}\n${s.notePreview || "（无讲解）"}`;
}

function mkBtn(text: string, title: string, cls = ""): HTMLButtonElement {
    const b = document.createElement("button");
    b.className = "tr-btn " + cls;
    b.textContent = text;
    b.title = title;
    b.type = "button";
    return b;
}

function setCardStatus(card: HTMLElement, text: string, tone: "muted" | "error" | ""): void {
    const status = card.querySelector<HTMLElement>(".tr-status");
    if (!status) return;
    status.textContent = text;
    status.hidden = !text;
    status.dataset.tone = tone;
    card.classList.toggle("tour-missing", tone === "error" || tone === "muted");
}

export function handleTourActionResult(payload: {
    id: string;
    action: "play" | "delete";
    ok: boolean;
    missing?: boolean;
    cancelled?: boolean;
    error?: string;
}): void {
    if (!payload || typeof payload.id !== "string") return;
    const effect = tourActionCardState(payload);
    if (!effect) return;
    for (const card of document.querySelectorAll<HTMLElement>(".tour-embed .tr-item")) {
        if (card.dataset.tourId !== payload.id) continue;
        if (effect.disable) {
            card.querySelectorAll<HTMLButtonElement>(".tr-btn").forEach((b) => {
                b.disabled = true;
            });
        }
        setCardStatus(card, effect.status, effect.tone);
    }
}

function buildTourCard(data: TourEmbedData): HTMLElement {
    const card = document.createElement("div");
    card.className = "tr-item collapsed";
    card.dataset.tourId = data.id;

    const head = document.createElement("div");
    head.className = "tr-head";
    const main = document.createElement("div");
    main.className = "tr-main";
    const title = document.createElement("div");
    title.className = "tr-title";
    const meta = document.createElement("div");
    meta.className = "tr-meta";
    const when = data.updatedAt || data.createdAt;
    meta.textContent =
        `${data.stepCount} 帧` +
        (data.brokenCount > 0 ? ` · ${data.brokenCount} 帧失效` : "") +
        (when ? ` · ${new Date(when).toLocaleString()}` : "");
    const status = document.createElement("div");
    status.className = "tr-status";
    status.hidden = true;
    main.append(title, meta, status);

    const actions = document.createElement("div");
    actions.className = "tr-actions";
    const playBtn = mkBtn("播放", "从第一帧开始播放", "primary");
    const delBtn = mkBtn("删除", "删除这份剧本（会二次确认）", "danger");
    if (!data.id) {
        playBtn.disabled = true;
        delBtn.disabled = true;
    }
    playBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (data.id) post({ kind: "tourPlay", id: data.id });
    });
    delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (data.id) post({ kind: "tourDelete", id: data.id });
    });
    actions.append(playBtn, delBtn);
    head.append(main, actions);

    const divider = document.createElement("div");
    divider.className = "tr-divider";

    const steps = document.createElement("div");
    steps.className = "tr-steps";
    steps.hidden = true;
    for (const s of data.steps) {
        const row = document.createElement("div");
        row.className = "tr-step" + (s.broken ? " broken" : "");
        row.title = stepTooltip(s);
        const idx = document.createElement("span");
        idx.className = "tr-step-idx";
        idx.textContent = `${s.index}.`;
        const body = document.createElement("div");
        body.className = "tr-step-main";
        const file = document.createElement("div");
        file.className = "tr-step-file";
        file.textContent = `${s.file}:${s.line}${s.endLine !== undefined ? `-${s.endLine}` : ""}`;
        const note = document.createElement("div");
        note.className = "tr-step-note";
        note.textContent = s.broken
            ? `⚠ 已失效：${s.brokenReason ?? "代码已变更"}`
            : s.notePreview || "（无讲解）";
        body.append(file, note);
        row.append(idx, body);
        steps.appendChild(row);
    }

    const setCollapsed = (collapsed: boolean): void => {
        card.classList.toggle("collapsed", collapsed);
        title.textContent = `${collapsed ? "▸" : "▾"} ${data.title}`;
        steps.hidden = collapsed;
        divider.title = collapsed ? "点击展开这个剧本" : "点击收起这个剧本";
    };
    setCollapsed(true);
    head.addEventListener("click", (e) => {
        e.stopPropagation();
        setCollapsed(!card.classList.contains("collapsed"));
    });
    divider.addEventListener("click", (e) => {
        e.stopPropagation();
        setCollapsed(!card.classList.contains("collapsed"));
    });
    card.addEventListener("click", (e) => e.stopPropagation());

    card.append(head, divider, steps);
    return card;
}

function renderTourResult(ctx: ToolRenderContext, state: TourState, rawText: string): void {
    const data = parseTourCreateData(state.args, state.details);
    if (!data) {
        renderGenericResultParts(ctx.bubble, [{ type: "text", text: rawText }], false, false, "vs_tour_create");
        return;
    }
    const { hint } = splitTourCreateResult(rawText);
    const host = ensureResultHost(ctx.bubble);
    host.classList.remove("error");
    const body = host.querySelector(".result-body") as HTMLElement;
    body.innerHTML = "";

    const embed = document.createElement("div");
    embed.className = "tour-embed";
    embed.appendChild(buildTourCard(data));
    body.appendChild(embed);

    if (hint) {
        const note = document.createElement("div");
        note.className = "part-text wrapper-note";
        note.textContent = hint;
        body.appendChild(note);
    }
    refold(ctx.bubble);
    scrollToBottom();
}

function createTourState() {
    const states = new WeakMap<HTMLElement, TourState>();
    function stateOf(ctx: ToolRenderContext): TourState {
        let state = states.get(ctx.bubble);
        if (!state) {
            state = { args: undefined, details: undefined };
            states.set(ctx.bubble, state);
        }
        return state;
    }

    return { stateOf };
}

export function createTourToolRenderer(name: string, pendingArgsLabel: string): ToolRenderer {
    const { stateOf } = createTourState();
    return {
        name,
        pendingArgsLabel,
        prepare(ctx, data) {
            const state = stateOf(ctx);
            state.args = data.args;
            state.details = data.details;
        },
        renderArgs(ctx, args) {
            // 参数区不展示原始 steps/edits（卡片替代）
            stateOf(ctx).args = args;
            const call = ctx.bubble.querySelector<HTMLElement>(".tool-call");
            if (call) call.hidden = true;
            ctx.refold();
        },
        renderResult(ctx, parts, isError, streaming) {
            if (isError) {
                renderGenericResultParts(ctx.bubble, parts, true, streaming, name);
                return;
            }
            const raw = textOf(parts);
            const state = stateOf(ctx);
            state.rawText = raw;
            renderTourResult(ctx, state, raw);
        },
        renderDetails(ctx, details) {
            // 直连时 prepare 已存 details；vs_pause 包装时这里才拿到 innerDetails
            const state = stateOf(ctx);
            state.details = details;
            if (state.rawText !== undefined) renderTourResult(ctx, state, state.rawText);
        },
    };
}
