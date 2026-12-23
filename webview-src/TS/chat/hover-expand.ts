/**
 * hover-expand.ts - 统一的“悬停展开 / 延迟收起”逻辑
 *
 * 覆盖 4 类可折叠块：
 *   thinking(思考过程) / tool(工具块) / compaction(压缩摘要) / tokenSummary(Token 总结)
 *
 * 行为：
 *   · 悬停需停留 OPEN_DELAY_MS 才展开（鼠标只是掠过不会触发）
 *   · 移开后延迟 CLOSE_DELAY_MS 才收起；期间移回则取消
 *   · 选中块内文字时不收起
 *   · 只写 wrapper 的 data-hover-open（临时展开），不改变点击产生的 data-open
 *   · 块内元素通过 pi-hover-expand 事件同步自身折叠状态（如工具块 refold）
 *
 * 由设置 pi-bridge.style.hoverExpand 决定哪些类型启用（默认仅 tokenSummary）。
 */
import { messagesEl } from "./dom.js";

export type HoverExpandKind = "thinking" | "tool" | "compaction" | "tokenSummary";

/** 悬停多久才展开 / 移开多久才收起（毫秒） */
const OPEN_DELAY_MS = 320;
const CLOSE_DELAY_MS = 450;

interface HoverState {
    openTimer: ReturnType<typeof setTimeout> | null;
    closeTimer: ReturnType<typeof setTimeout> | null;
    hoverOpen: boolean;
}

const enabled = new Set<HoverExpandKind>(["tokenSummary"]);
const states = new WeakMap<HTMLElement, HoverState>();
let initialized = false;

function kindOf(wrap: HTMLElement): HoverExpandKind | null {
    if (wrap.classList.contains("thinking")) return "thinking";
    if (wrap.classList.contains("tool")) return "tool";
    if (wrap.classList.contains("compaction")) return "compaction";
    if (wrap.classList.contains("usage")) return "tokenSummary";
    return null;
}

function wrapperOf(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof Element)) return null;
    return target.closest<HTMLElement>(
        ".bubble-wrap.thinking, .bubble-wrap.tool, .bubble-wrap.compaction, .bubble-wrap.usage",
    );
}

function stateOf(wrap: HTMLElement): HoverState {
    let st = states.get(wrap);
    if (!st) {
        st = { openTimer: null, closeTimer: null, hoverOpen: false };
        states.set(wrap, st);
    }
    return st;
}

function dispatchHover(wrap: HTMLElement, open: boolean): void {
    if (open) wrap.dataset.hoverOpen = "true";
    else delete wrap.dataset.hoverOpen;
    wrap.dispatchEvent(new CustomEvent("pi-hover-expand", { detail: { open } }));
}

function setHoverOpen(wrap: HTMLElement, st: HoverState, open: boolean): void {
    if (st.hoverOpen === open) return;
    st.hoverOpen = open;
    dispatchHover(wrap, open);
}

function hasSelectionInside(wrap: HTMLElement): boolean {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return false;
    const anchor = sel.anchorNode;
    const focus = sel.focusNode;
    return !!anchor && !!focus && wrap.contains(anchor) && wrap.contains(focus);
}

function clearTimer(timer: ReturnType<typeof setTimeout> | null): null {
    if (timer !== null) clearTimeout(timer);
    return null;
}

/** 设置允许悬停展开的类型（styleVars 更新时调用） */
export function setHoverExpandTargets(kinds: readonly string[]): void {
    enabled.clear();
    for (const k of kinds) {
        if (k === "thinking" || k === "tool" || k === "compaction" || k === "tokenSummary") {
            enabled.add(k);
        }
    }
    // 被取消的类型：立即收起当前悬停展开态并清掉定时器
    for (const wrap of messagesEl.querySelectorAll<HTMLElement>(".bubble-wrap[data-hover-open]")) {
        const kind = kindOf(wrap);
        if (kind && enabled.has(kind)) continue;
        const st = states.get(wrap);
        if (st) {
            st.openTimer = clearTimer(st.openTimer);
            st.closeTimer = clearTimer(st.closeTimer);
            st.hoverOpen = false;
        }
        dispatchHover(wrap, false);
    }
}

/** 某类型当前是否允许悬停展开 */
export function isHoverExpandEnabled(kind: HoverExpandKind): boolean {
    return enabled.has(kind);
}

export function setupHoverExpand(): void {
    if (initialized) return;
    initialized = true;

    messagesEl.addEventListener("mouseover", (e) => {
        const wrap = wrapperOf(e.target);
        if (!wrap) return;
        const kind = kindOf(wrap);
        if (!kind || !enabled.has(kind)) return;
        const st = stateOf(wrap);
        st.closeTimer = clearTimer(st.closeTimer);
        if (st.hoverOpen || st.openTimer !== null) return;
        st.openTimer = setTimeout(() => {
            st.openTimer = null;
            if (!wrap.isConnected || !enabled.has(kind) || !wrap.matches(":hover")) return;
            setHoverOpen(wrap, st, true);
        }, OPEN_DELAY_MS);
    });

    messagesEl.addEventListener("mouseout", (e) => {
        const wrap = wrapperOf(e.target);
        if (!wrap) return;
        const to = e.relatedTarget;
        if (to instanceof Node && wrap.contains(to)) return; // 还在块内移动
        const st = states.get(wrap);
        if (!st) return;
        // 还没展开就离开 → 直接取消（短暂掠过不展开）
        st.openTimer = clearTimer(st.openTimer);
        if (!st.hoverOpen || st.closeTimer !== null) return;
        const kind = kindOf(wrap);
        st.closeTimer = setTimeout(() => {
            st.closeTimer = null;
            if (!wrap.isConnected) return;
            if (!kind || !enabled.has(kind)) {
                setHoverOpen(wrap, st, false);
                return;
            }
            if (wrap.matches(":hover")) return; // 又移回来了
            if (hasSelectionInside(wrap)) return; // 正在块内选文字，不收起
            setHoverOpen(wrap, st, false);
        }, CLOSE_DELAY_MS);
    });
}
