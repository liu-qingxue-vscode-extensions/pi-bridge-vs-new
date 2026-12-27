/**
 * cost-pop.ts - 顶部总花费的增量飘点（伤害数字风格，带 + 号）
 *
 * 触发：sessionUsage live=true 且累计花费比上次高 → 取差值在 #sb-cost 处浮起淡出。
 * 独立 fixed 图层，避免被 #status-bar 的 overflow:hidden / 顶栏高度裁掉。
 */
import { sbCost } from "./dom.js";
import { fmtCostDelta } from "./format.js";

const MAX_POPS = 16;
let layer: HTMLElement | null = null;

function ensureLayer(): HTMLElement {
    if (layer && layer.isConnected) return layer;
    layer = document.createElement("div");
    layer.id = "cost-pop-layer";
    layer.setAttribute("aria-hidden", "true");
    document.body.appendChild(layer);
    return layer;
}

/** 在顶部总花费处飘出一个 +¥ 增量；delta<=0 或不可见时静默忽略 */
export function popCostDelta(delta: number): void {
    const text = fmtCostDelta(delta);
    if (!text) return;
    if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        return;
    }
    const rect = sbCost.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    const root = ensureLayer();
    while (root.childElementCount >= MAX_POPS) root.firstElementChild?.remove();

    const el = document.createElement("span");
    el.className = "cost-pop";
    el.textContent = text;
    // 随机水平漂移/上升高度/轻微倾斜，连续多次花费时不完全叠在一条线上
    const dx = (Math.random() * 2 - 1) * 8;
    const rise = 10 + Math.random() * 7;
    const rot = (Math.random() * 2 - 1) * 3;
    el.style.left = `${rect.left + rect.width / 2}px`;
    el.style.top = `${rect.bottom - 3}px`;
    // calc() 里只做加减，乘出来的中间值先算好，兼容旧 Chromium
    el.style.setProperty("--cost-pop-dx-mid", `${(dx * 0.3).toFixed(1)}px`);
    el.style.setProperty("--cost-pop-dx-end", `${dx.toFixed(1)}px`);
    el.style.setProperty("--cost-pop-rise-mid", "2px");
    el.style.setProperty("--cost-pop-rise-end", `${rise.toFixed(1)}px`);
    el.style.setProperty("--cost-pop-rot-mid", `${(rot * 0.4).toFixed(1)}deg`);
    el.style.setProperty("--cost-pop-rot-end", `${rot.toFixed(1)}deg`);
    el.addEventListener("animationend", () => el.remove(), { once: true });
    root.appendChild(el);
}
