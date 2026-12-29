/**
 * progress-board - 下拉板「进度」标签页：每一轮用户发起的消息列表
 *
 * 条目来自当前消息区里的用户气泡（.bubble-wrap.user）；点击滚动到对应用户气泡。
 * 面板是否随点击自动收起由配置 pi-bridge.progressBoard.closeOnJump 控制。
 */
import {
    messagesEl,
    topArea,
    progressBoard,
    progressBoardList,
    progressBoardEmpty,
    progressCloseCheck,
    progressRoundCount,
} from "./dom.js";
import { ui } from "./state.js";
import { formatProgressCount, progressScrollTarget, summarizeProgressText } from "./progress-board/rules.js";
import { post } from "../post.js";

let onJumped: () => void = () => {};

function scrollToUserBubble(wrap: HTMLElement, closePanel: boolean): void {
    if (closePanel) onJumped();
    const apply = (): void => {
        const msgRect = messagesEl.getBoundingClientRect();
        const wrapRect = wrap.getBoundingClientRect();
        const topAreaBottom = topArea.getBoundingClientRect().bottom;
        const visibleTopAbs = closePanel
            ? msgRect.top
            : Math.max(msgRect.top, Math.min(topAreaBottom, msgRect.bottom));
        const visibleOffset = Math.max(0, visibleTopAbs - msgRect.top);
        const bubbleTopInContent = messagesEl.scrollTop + (wrapRect.top - msgRect.top);
        messagesEl.scrollTo({
            top: progressScrollTarget(bubbleTopInContent, visibleOffset),
            behavior: "smooth",
        });
    };
    if (closePanel) requestAnimationFrame(apply);
    else apply();
}

/** 重画进度列表（扫描当前用户气泡） */
export function renderProgressBoard(): void {
    progressBoardList.textContent = "";
    const wraps = Array.from(messagesEl.querySelectorAll<HTMLElement>(".bubble-wrap.user"));
    progressBoardEmpty.hidden = wraps.length > 0;
    progressRoundCount.textContent = formatProgressCount(wraps.length);
    wraps.forEach((wrap, index) => {
        const bubble = wrap.querySelector<HTMLElement>(".bubble.user");
        const raw = (bubble?.textContent ?? "").replace(/\s+/g, " ").trim();
        const item = document.createElement("button");
        item.type = "button";
        item.className = "progress-item";
        item.dataset.index = String(index);
        item.title = raw || "（空消息）";

        const idx = document.createElement("span");
        idx.className = "progress-index";
        idx.textContent = `#${index + 1}`;
        const text = document.createElement("span");
        text.className = "progress-text";
        text.textContent = summarizeProgressText(raw);

        item.append(idx, text);
        item.addEventListener("click", (e) => {
            e.stopPropagation();
            const closePanel = ui.progressCloseOnJump;
            scrollToUserBubble(wrap, closePanel);
        });
        progressBoardList.appendChild(item);
    });
}

/** 同步「点击后收起」复选框到当前 ui 配置 */
export function syncProgressCloseCheckbox(): void {
    progressCloseCheck.checked = ui.progressCloseOnJump;
}

/** 绑定进度板（仅在进度标签激活时随消息区变更刷新） */
export function setupProgressBoard(options: { onJumped?: () => void } = {}): void {
    onJumped = options.onJumped ?? (() => {});
    syncProgressCloseCheckbox();
    progressCloseCheck.addEventListener("change", () => {
        const next = progressCloseCheck.checked;
        ui.progressCloseOnJump = next;
        post({ kind: "setProgressCloseOnJump", value: next });
    });
    let raf = 0;
    const schedule = (): void => {
        if (progressBoard.hidden || raf) return;
        raf = requestAnimationFrame(() => {
            raf = 0;
            if (!progressBoard.hidden) renderProgressBoard();
        });
    };
    const observer = new MutationObserver(schedule);
    observer.observe(messagesEl, { childList: true });
}
