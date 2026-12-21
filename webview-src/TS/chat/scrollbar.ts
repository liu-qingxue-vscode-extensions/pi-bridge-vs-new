/**
 * scrollbar.ts - 聊天区自定义滚动条(整页进度条)
 *
 * [为什么不用原生滚动条]
 *   · 原生滑块会被 #messages 顶部 mask / 输入区渐变遮罩盖住, 看不清在哪
 *   · 点击轨道只会朝方向翻页, 不能直接跳到点击位置
 *   · 操作时没有明显高亮(尤其轨道左边界)
 *   ⇒ 隐藏原生滚动条, 自己画一条: 常显、可点击跳转、可拖动、操作时高亮左边界
 */
import { messagesEl } from "./dom.js";

const bar = document.getElementById("chat-scrollbar");
const thumb = document.getElementById("chat-scrollbar-thumb");
const MIN_THUMB = 24;
const NEAR_BOTTOM = 40;

let dragging = false;
let dragOffset = 0;
let raf = 0;
let lastThumbKey = "";

function maxScroll(): number {
    return Math.max(0, messagesEl.scrollHeight - messagesEl.clientHeight);
}

function thumbHeight(trackH: number): number {
    const total = messagesEl.scrollHeight;
    if (total <= 0) return MIN_THUMB;
    const h = (messagesEl.clientHeight / total) * trackH;
    return Math.min(trackH, Math.max(MIN_THUMB, h));
}

/** 按 scrollTop / scrollHeight 同步滑块位置与高度 */
export function syncScrollbar(): void {
    if (!bar || !thumb) return;
    const max = maxScroll();
    if (max <= 1) {
        bar.style.display = "none";
        return;
    }
    const trackH = bar.clientHeight;
    const th = thumbHeight(trackH);
    const top = (messagesEl.scrollTop / max) * (trackH - th);
    const topPx = Math.max(0, Math.min(trackH - th, top));
    const key = `${trackH}:${th}:${topPx}`;
    if (bar.style.display === "none") bar.style.display = "";
    if (key === lastThumbKey) return;
    lastThumbKey = key;
    thumb.style.height = `${th}px`;
    thumb.style.top = `${topPx}px`;
}

function scheduleSync(): void {
    if (raf) return;
    raf = requestAnimationFrame(() => {
        raf = 0;
        syncScrollbar();
    });
}

function applyThumbTop(top: number): void {
    if (!bar || !thumb) return;
    const trackH = bar.clientHeight;
    const th = thumb.clientHeight || thumbHeight(trackH);
    const usable = Math.max(1, trackH - th);
    const clamped = Math.max(0, Math.min(usable, top));
    const max = maxScroll();
    messagesEl.scrollTop = (clamped / usable) * max;
    syncScrollbar();
}

export function setupScrollbar(): void {
    if (!bar || !thumb) return;

    messagesEl.addEventListener("scroll", scheduleSync, { passive: true });
    window.addEventListener("resize", scheduleSync);
    // 内容变化(流式 / 重放 / 折叠展开) → 下一帧同步滑块
    const mo = new MutationObserver(scheduleSync);
    mo.observe(messagesEl, { childList: true, subtree: true, characterData: true });
    // 图片加载等会改变高度的事件(load 不冒泡, 用捕获)
    messagesEl.addEventListener("load", scheduleSync, true);

    const isThumb = (t: EventTarget | null): boolean =>
        t instanceof Node && (t === thumb || thumb.contains(t));

    bar.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        const rect = bar.getBoundingClientRect();
        const trackH = rect.height;
        const th = thumb.getBoundingClientRect().height;
        const usable = Math.max(1, trackH - th);
        const onThumb = isThumb(e.target);
        // 点击轨道: 让滑块中心跳到点击处(直接跳转, 不是翻页); 点滑块则保持抓取偏移
        const desiredTop = onThumb
            ? thumb.getBoundingClientRect().top - rect.top
            : e.clientY - rect.top - th / 2;
        dragOffset = onThumb ? e.clientY - (rect.top + desiredTop) : th / 2;
        bar.dataset.active = "true";
        dragging = true;
        bar.setPointerCapture(e.pointerId);
        applyThumbTop(desiredTop);
        e.preventDefault();
    });

    bar.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        const rect = bar.getBoundingClientRect();
        const top = e.clientY - rect.top - dragOffset;
        applyThumbTop(top);
    });

    const endDrag = (e: PointerEvent): void => {
        if (!dragging) return;
        dragging = false;
        bar.dataset.active = "false";
        if (bar.hasPointerCapture(e.pointerId)) bar.releasePointerCapture(e.pointerId);
        syncScrollbar();
    };
    bar.addEventListener("pointerup", endDrag);
    bar.addEventListener("pointercancel", endDrag);

    // 滚轮滚动时若本来就贴着底部则保持跟随(原逻辑在 bubbles.ts 维护 autoScroll)
    messagesEl.addEventListener(
        "wheel",
        () => {
            const nearBottom = maxScroll() - messagesEl.scrollTop < NEAR_BOTTOM;
            if (nearBottom) scheduleSync();
        },
        { passive: true },
    );

    syncScrollbar();
}
