/**
 * wrapper - 通用包装工具透渲染（vs_pause / vs_proposal_wrap 等共用）
 *
 * 把 args { tool, args } 里的被包装工具按它自己的渲染器渲染（args / result / details），
 * 顶栏显示为 `<外层工具>[ <被包装工具> ]`（如 vs_pause[ vs_propose_single ]）。
 * 外层自己结尾追加的那句输出单独保留，排在内部结果之后。
 */
import type { ToolRenderer, ToolRenderContext } from "../types.js";
import { getDefaultToolRenderer, getToolRenderer } from "../registry.js";
import { ensureResultHost, refold } from "../dom-helpers.js";
import { scrollToBottom } from "../../bubbles.js";
import { defaultRenderer } from "./default.js";

interface WrapperState {
    innerTool: string | null;
    innerArgs: unknown;
    innerDetails: unknown;
    wrapperText: string | null;
}

const states = new WeakMap<HTMLElement, WrapperState>();

function extractArgs(args: unknown): { innerTool: string | null; innerArgs: unknown } {
    if (!args || typeof args !== "object") return { innerTool: null, innerArgs: undefined };
    const a = args as { tool?: unknown; args?: unknown };
    const t = typeof a.tool === "string" ? a.tool.trim() : "";
    return { innerTool: t || null, innerArgs: a.args === undefined ? {} : a.args };
}

function extractDetails(details: unknown): { wrappedTool: string | null; innerDetails: unknown; wrapperText: string | null } {
    if (!details || typeof details !== "object") {
        return { wrappedTool: null, innerDetails: undefined, wrapperText: null };
    }
    const d = details as { wrappedTool?: unknown; innerDetails?: unknown; wrapperText?: unknown };
    return {
        wrappedTool: typeof d.wrappedTool === "string" && d.wrappedTool.trim() ? d.wrappedTool.trim() : null,
        innerDetails: d.innerDetails === null ? undefined : d.innerDetails,
        wrapperText: typeof d.wrapperText === "string" && d.wrapperText ? d.wrapperText : null,
    };
}

function stateOf(ctx: ToolRenderContext): WrapperState {
    let state = states.get(ctx.bubble);
    if (!state) {
        state = { innerTool: null, innerArgs: {}, innerDetails: undefined, wrapperText: null };
        states.set(ctx.bubble, state);
    }
    return state;
}

function innerContext(ctx: ToolRenderContext, state: WrapperState, innerTool: string): ToolRenderContext {
    return {
        ...ctx,
        tool: innerTool,
        rawArgs: (fallback) => JSON.stringify(fallback ?? state.innerArgs ?? null),
    };
}

function isTextPart(p: unknown): p is { type: "text"; text: string } {
    return !!p && typeof p === "object" && (p as { type?: unknown }).type === "text" && typeof (p as { text?: unknown }).text === "string";
}

/** 外层自己的输出追加在结果区末尾（普通文本，不走内部工具的格式） */
function appendWrapperNote(bubble: HTMLElement, text: string): void {
    const host = ensureResultHost(bubble);
    const body = host.querySelector(".result-body") as HTMLElement | null;
    if (!body) return;
    const note = document.createElement("div");
    note.className = "part-text wrapper-note";
    note.textContent = text;
    body.appendChild(note);
    refold(bubble);
    scrollToBottom();
}

export function createWrapperRenderer(name: string): ToolRenderer {
    return {
    name,
    prepare(ctx, data) {
        const parsed = extractArgs(data.args);
        const details = extractDetails(data.details);
        const innerTool = parsed.innerTool ?? details.wrappedTool;
        const state: WrapperState = {
            innerTool,
            innerArgs: parsed.innerArgs,
            innerDetails: details.innerDetails,
            wrapperText: details.wrapperText,
        };
        states.set(ctx.bubble, state);
        if (innerTool) {
            ctx.bubble.dataset.renderTool = innerTool;
            ctx.setTitle(`${ctx.tool}[ ${innerTool} ]`);
        }
    },
    renderArgs(ctx, args) {
        let state = stateOf(ctx);
        if (!state.innerTool) {
            const parsed = extractArgs(args);
            if (!parsed.innerTool) {
                defaultRenderer.renderArgs?.(ctx, args);
                return;
            }
            state = { ...state, innerTool: parsed.innerTool, innerArgs: parsed.innerArgs };
            states.set(ctx.bubble, state);
            ctx.bubble.dataset.renderTool = parsed.innerTool;
            ctx.setTitle(`${ctx.tool}[ ${parsed.innerTool} ]`);
        }
        const innerTool = state.innerTool;
        if (!innerTool) return;
        const inner = getToolRenderer(innerTool);
        const render = inner.renderArgs ?? getDefaultToolRenderer().renderArgs;
        if (render) render(innerContext(ctx, state, innerTool), state.innerArgs);
    },
    renderResult(ctx, parts, isError, streaming) {
        const state = stateOf(ctx);
        if (!state.innerTool) {
            defaultRenderer.renderResult?.(ctx, parts, isError, streaming);
            return;
        }
        const inner = getToolRenderer(state.innerTool);
        const copy = Array.isArray(parts) ? [...parts] : [];
        let wrapperText = state.wrapperText;

        // 从 content parts 中剥离外层追加的那句输出
        if (wrapperText) {
            const last = copy.at(-1);
            if (isTextPart(last)) {
                if (last.text === wrapperText) copy.pop();
                else if (last.text.endsWith(wrapperText)) {
                    copy[copy.length - 1] = { ...last, text: last.text.slice(0, -wrapperText.length) };
                }
            }
        } else if (!isError && copy.length > 1) {
            // 旧历史没有 details.wrapperText：识别外层固定追加的句子
            const last = copy.at(-1);
            if (isTextPart(last) && last.text.includes(`已通过 ${ctx.tool} 包装执行`)) {
                copy.pop();
                wrapperText = last.text;
            }
        }

        const innerCtx = innerContext(ctx, state, state.innerTool);
        const render = inner.renderResult ?? getDefaultToolRenderer().renderResult;
        if (copy.length > 0 || !wrapperText) {
            if (render) render(innerCtx, copy, isError, streaming);
        } else {
            const host = ensureResultHost(ctx.bubble);
            const body = host.querySelector(".result-body") as HTMLElement | null;
            if (body) body.innerHTML = "";
        }
        if (wrapperText) appendWrapperNote(ctx.bubble, wrapperText);
    },
    renderDetails(ctx, details) {
        const state = stateOf(ctx);
        const innerTool = state.innerTool;
        if (!innerTool) return;
        const inner = getToolRenderer(innerTool);
        const detailsValue = state.innerDetails ?? extractDetails(details).innerDetails;
        if (detailsValue === undefined || detailsValue === null) return;
        const render = inner.renderDetails ?? getDefaultToolRenderer().renderDetails;
        if (render) render(innerContext(ctx, state, innerTool), detailsValue);
    },
    };
}
