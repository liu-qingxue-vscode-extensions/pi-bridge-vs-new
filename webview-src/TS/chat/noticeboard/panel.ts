/**
 * noticeboard/panel.ts - 通知/状态下拉面板的渲染、标签、高度、展开状态与锁定
 */
import {
    topArea,
    noticeToolbar,
    noticeActions,
    noticeTabs,
    noticePanel,
    noticeList,
    noticeEmpty,
    noticeCount,
    noticeBell,
    noticeBadge,
    noticeClear,
    statusPin,
    statusBoard,
    progressBoard,
    progressCloseOnJump,
    progressRoundCount,
} from "../dom.js";
import { ui } from "../state.js";
import { activatePanel, deactivatePanel } from "../panels.js";
import { renderStatusBoard } from "../status-board.js";
import { renderProgressBoard, syncProgressCloseCheckbox } from "../progress-board.js";
import { createNoticeItem } from "./items.js";
import { clampPanelHeight, normalizeNoticeHeights, normalizeNoticeTab, resolveExpandedTarget } from "./rules.js";
import type { NoticeTab } from "./rules.js";
import type { UiNotice } from "../../../../pub-type/backend-chat-msg/index.js";

/** 当前激活的标签（通知 / 状态 / 进度） */
let activeNoticeTab: NoticeTab = "notices";

export function getActiveNoticeTab(): NoticeTab {
    return activeNoticeTab;
}

/** 通知列表滚到最底（新通知到达/面板展开时调用；等一帧让列表高度生效） */
function scrollNoticeListToBottom(): void {
    if (activeNoticeTab !== "notices") return;
    const apply = (): void => {
        noticeList.scrollTop = noticeList.scrollHeight;
    };
    apply();
    requestAnimationFrame(() => {
        apply();
        requestAnimationFrame(apply);
    });
}

/** 刷新头部徽标(未读 / 总数)
 *  徽标在[顶栏]里(收起时也可见 )→ 用 has-unread 类变色提示 */
function syncBadge(): void {
    const hasUnread = ui.noticeUnread > 0;
    noticeBell.textContent = hasUnread ? "🔔" : "🔕";
    noticeBadge.classList.toggle("has-unread", hasUnread);
    noticeCount.textContent = String(ui.notices.length);
    noticeEmpty.hidden = activeNoticeTab !== "notices" || ui.notices.length > 0;
    noticeBadge.title = ui.notices.length ? `通知(${ui.notices.length} 条)` : "通知";
}

/** 全量重绘(重放快照时用) */
export function renderNotices(): void {
    noticeList.innerHTML = "";
    for (const n of ui.notices) noticeList.appendChild(createNoticeItem(n));
    syncBadge();
}

/** 追加一条(增量 避免全量重绘) */
export function appendNotice(n: UiNotice): void {
    ui.notices.push(n);
    noticeList.appendChild(createNoticeItem(n));
    if (!ui.panelExpanded) {
        ui.noticeUnread++;
        // 通知自动下拉(配置开启时 ):来了就展开,未读归零
        if (ui.noticeAutoOpen) setExpanded(true);
    } else if (activeNoticeTab === "notices") {
        // 面板已经展开时，新通知同样保持底部可见
        scrollNoticeListToBottom();
    }
    syncBadge();
}

/** 从列表移除一条 */
export function removeNotice(id: number): void {
    ui.notices = ui.notices.filter((n) => n.id !== id);
    noticeList.querySelector('.notice-item[data-id="' + id + '"]')?.remove();
    syncBadge();
}

/** 用快照里的通知全量替换(webview 重建时 ) */
export function resetNotices(list: UiNotice[]): void {
    ui.notices = Array.isArray(list) ? list.slice() : [];
    ui.noticeUnread = 0;
    renderNotices();
    setExpanded(false); // 重建/重开视图后默认收起
}

/** 清空本地镜像(插件端已清空时 ) */
export function clearNotices(): void {
    ui.notices = [];
    renderNotices();
}

export function clampHeightForViewport(h: number): number {
    const top = topArea.getBoundingClientRect().top;
    return clampPanelHeight(h, top, window.innerHeight);
}

export function setPanelHeightVar(h: number | null): void {
    if (typeof h === "number" && Number.isFinite(h) && h > 0) {
        noticePanel.style.setProperty("--pi-active-panel-height", `${clampHeightForViewport(h)}px`);
    } else {
        noticePanel.style.removeProperty("--pi-active-panel-height");
    }
}

export function applyActivePanelHeight(): void {
    setPanelHeightVar(ui.noticeHeights[activeNoticeTab]);
}

/** 宿主推来两个标签各自记住的高度 */
export function setNoticePanelHeights(heights: { notices: number | null; status: number | null; progress: number | null }): void {
    ui.noticeHeights = normalizeNoticeHeights(heights);
    applyActivePanelHeight();
}

/** 同步状态页「锁定」按钮外观 */
export function syncPinButton(): void {
    statusPin.setAttribute("aria-pressed", ui.noticePinned ? "true" : "false");
    const label = statusPin.querySelector("#status-pin-label");
    if (label) label.textContent = ui.noticePinned ? "已锁定" : "锁定";
    statusPin.title = ui.noticePinned
        ? "已锁定展开（点下方 ⌃ 收起）"
        : "锁定展开：外部点击不收起，需点下方 ⌃ 收起";
}

/** 切换标签内容（不改展开/收起状态） */
export function setNoticeTab(tab: string): void {
    activeNoticeTab = normalizeNoticeTab(tab);
    for (const btn of noticeTabs.querySelectorAll<HTMLElement>(".notice-tab")) {
        const active = btn.dataset.tab === activeNoticeTab;
        btn.setAttribute("aria-selected", active ? "true" : "false");
        btn.dataset.active = active ? "true" : "false";
    }
    const isNotices = activeNoticeTab === "notices";
    const isStatus = activeNoticeTab === "status";
    const isProgress = activeNoticeTab === "progress";
    noticeList.hidden = !isNotices;
    noticeEmpty.hidden = !isNotices || ui.notices.length > 0;
    statusBoard.hidden = !isStatus;
    progressBoard.hidden = !isProgress;
    noticeClear.hidden = !isNotices;
    statusPin.hidden = isNotices;
    progressCloseOnJump.hidden = !isProgress;
    progressRoundCount.hidden = !isProgress;
    applyActivePanelHeight();
    if (isStatus) renderStatusBoard();
    if (isProgress) {
        syncProgressCloseCheckbox();
        renderProgressBoard();
    }
}

/** 打开面板并切到指定标签（输入区状态项点击入口） */
export function openNoticeTab(tab: string): void {
    setNoticeTab(tab);
    if (!ui.panelExpanded) setExpanded(true);
}

/**
 * 设置展开 / 收起(next 可强制指定)
 * force=true 只给「底部 ⌃ 收起」用：锁定状态下也能关闭（并解除锁定）
 */
export function setExpanded(next?: boolean, force = false): void {
    const requested = typeof next === "boolean" ? next : !ui.panelExpanded;
    if (!requested && ui.noticePinned && !force) return;
    const target = resolveExpandedTarget(ui.panelExpanded, next, ui.noticePinned, force);
    ui.panelExpanded = target;
    topArea.classList.toggle("expanded", ui.panelExpanded);
    noticeToolbar.classList.toggle("collapsed", !ui.panelExpanded);
    noticeActions.classList.toggle("collapsed", !ui.panelExpanded);
    noticePanel.classList.toggle("collapsed", !ui.panelExpanded);
    if (ui.panelExpanded) {
        applyActivePanelHeight();
        // 互斥(B25)
        activatePanel("notices");
        ui.noticeUnread = 0; // 展开就视为看过 (不落盘 → 无需记录已读)
        scrollNoticeListToBottom(); // 弹下来时顺便下拉到最底部
        if (activeNoticeTab === "progress") renderProgressBoard();
        syncBadge();
    } else {
        if (force && ui.noticePinned) {
            ui.noticePinned = false;
            syncPinButton();
        }
        deactivatePanel("notices");
    }
}

// 展开动画结束后再校正一次底部位置（高度过渡期间 scrollHeight/clientHeight 还在变化）
noticePanel.addEventListener("transitionend", (e) => {
    if (e.propertyName === "height" && ui.panelExpanded && activeNoticeTab === "notices") {
        noticeList.scrollTop = noticeList.scrollHeight;
    }
});

export { syncBadge };
