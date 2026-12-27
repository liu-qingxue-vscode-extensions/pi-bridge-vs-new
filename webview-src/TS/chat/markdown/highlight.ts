/**
 * markdown/highlight.ts - 代码高亮调度（只处理已闭合块，不碰流式尾块）
 */
import { messagesEl } from "../dom.js";
import { applyTheme, highlightBlock } from "../highlight.js";
import type { BackMsg } from "../../back-type.js";

type Theme = BackMsg<"theme">["payload"];

/**
 * 扫描还没高亮的代码块 异步补上
 *
 * [关键:不碰尾块]
 *   尾块在流式时每次都被重渲染 高亮它 = 每来一个字就重新着色 → 抖 + 卡
 *   → 只处理"已经闭合"的块(即不在 .md-tail 里的 )
 *
 * [去重]同步打 data-hl-done
 *   (mermaid 那次踩过:标记写在异步里 → 并发重复渲染 )
 */
let hlBusy = false;

async function runHighlight(): Promise<void> {
    const blocks = [
        ...messagesEl.querySelectorAll<HTMLElement>(".code-block:not([data-hl-done])"),
    ].filter((b) => !b.classList.contains("md-tail") && !b.closest(".md-tail"));
    if (blocks.length === 0) return;
    // 同步标记 防并发重复
    for (const b of blocks) b.dataset.hlDone = "1";
    if (hlBusy) return; // 有另一个在跑 它会带上这些新的
    hlBusy = true;
    try {
        for (const b of blocks) {
            // mermaid 块不高亮 它要渲染成图
            if (b.classList.contains("code-mermaid")) continue;
            await highlightBlock(b);
        }
    } finally {
        hlBusy = false;
    }
}

/**
 * 宿主推来 VS Code 主题(B29 )→ 转交给 highlight
 *   主题一变 → 已渲染的代码块要[重新高亮]
 */
export function setHighlightTheme(payload: Theme): void {
    applyTheme(payload);
    // 清掉所有 data-hl-done 让它们重来一次
    for (const b of messagesEl.querySelectorAll<HTMLElement>(".code-block[data-hl-done]")) {
        delete b.dataset.hlDone;
    }
    scheduleHighlight();
}

let highlightScheduled = false;

/** 渲染流程调这个 异步排队 不阻塞流式（rAF 合并，避免每个 delta 扫 DOM） */
export function scheduleHighlight(): void {
    if (highlightScheduled) return;
    highlightScheduled = true;
    requestAnimationFrame(() => {
        highlightScheduled = false;
        void runHighlight();
    });
}
