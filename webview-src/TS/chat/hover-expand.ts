/**
 * hover-expand.ts - 统一的“悬停展开 / 延迟收起”逻辑
 *
 * 覆盖 4 类可折叠块：
 *   thinking(思考过程) / tool(工具块) / compaction(压缩摘要) / tokenSummary(Token 总结)
 *
 * 行为：
 *   · 悬停需停留 OPEN_DELAY_MS 才展开（鼠标只是掠过不会触发）
 *   · 移开后立即收起（不做关闭延迟；选区内文字保护除外）
 *   · 点击可手动展开/收起：点击收起时清掉悬停展开并压制到鼠标离开，避免被悬停再次顶开
 *   · 只写 wrapper 的 data-hover-open（临时展开），不改变点击产生的 data-open
 *   · 块内元素通过 pi-hover-expand 事件同步自身折叠状态（如工具块 refold）
 *
 * 由设置 pi-bridge.style.hoverExpand 决定哪些类型启用（默认仅 tokenSummary）。
 */
import { messagesEl } from "./dom.js";

export type HoverExpandKind = "thinking" | "tool" | "compaction" | "tokenSummary";

/** 悬停多久才展开（毫秒）；移开立即收起 */
const OPEN_DELAY_MS = 320;

interface HoverState {
    openTimer: ReturnType<typeof setTimeout> | null;
    hoverOpen: boolean;
    /** 用户刚点击收起：鼠标还停在块内时不再被悬停顶开，离开后复位 */
    suppressUntilLeave: boolean;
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
        st = { openTimer: null, hoverOpen: false, suppressUntilLeave: false };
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

function wrapperOfBubble(bubble: HTMLElement): HTMLElement | null {
    return bubble.closest<HTMLElement>(
        ".bubble-wrap.thinking, .bubble-wrap.tool, .bubble-wrap.compaction, .bubble-wrap.usage",
    );
}

/**
 * 各类可折叠块统一的点击切换入口。
 *   视觉上已展开（悬停展开或手动展开）→ 点击收起，并压制悬停直到鼠标离开；
 *   视觉上收起 → 点击手动展开（取消悬停定时器）。
 */
export function toggleBlockOpen(bubble: HTMLElement): boolean {
    const wrap = wrapperOfBubble(bubble);
    const st = wrap ? stateOf(wrap) : null;
    const hoverOpen = st?.hoverOpen === true;
    const open = bubble.dataset.open === "true" || hoverOpen;
    const next = !open;
    if (st && wrap) {
        st.openTimer = clearTimer(st.openTimer);
        if (st.hoverOpen) {
            st.hoverOpen = false;
            dispatchHover(wrap, false);
        }
        st.suppressUntilLeave = !next;
    }
    bubble.dataset.open = next ? "true" : "false";
    return next;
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
            st.hoverOpen = false;
            st.suppressUntilLeave = false;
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

    // 右键悬停展开的块（准备操作其右键菜单）→ 固定为手动展开，
    // 否则鼠标移向菜单时 mouseout 会立即收起正在操作的内容。
    messagesEl.addEventListener(
        "contextmenu",
        (e) => {
            const wrap = wrapperOf(e.target);
            if (!wrap) return;
            const st = states.get(wrap);
            if (!st?.hoverOpen) return;
            const bubble = wrap.querySelector<HTMLElement>(".bubble");
            if (!bubble) return;
            st.openTimer = clearTimer(st.openTimer);
            st.suppressUntilLeave = false;
            st.hoverOpen = false;
            dispatchHover(wrap, false);
            bubble.dataset.open = "true";
        },
        true,
    );

    messagesEl.addEventListener("mouseover", (e) => {
        const wrap = wrapperOf(e.target);
        if (!wrap) return;
        const kind = kindOf(wrap);
        if (!kind || !enabled.has(kind)) return;
        const st = stateOf(wrap);
        if (st.hoverOpen || st.openTimer !== null || st.suppressUntilLeave) return;
        const bubble = wrap.querySelector<HTMLElement>(".bubble");
        if (bubble?.dataset.open === "true") return; // 手动已展开，不需要悬停展开
        st.openTimer = setTimeout(() => {
            st.openTimer = null;
            if (!wrap.isConnected || !enabled.has(kind) || !wrap.matches(":hover")) return;
            const inner = wrap.querySelector<HTMLElement>(".bubble");
            if (inner?.dataset.open === "true") return;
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
        st.suppressUntilLeave = false;
        if (!st.hoverOpen) return;
        if (hasSelectionInside(wrap)) return; // 正在块内选文字，不收起
        // 移开立即收起（无关闭延迟）
        setHoverOpen(wrap, st, false);
    });
}
