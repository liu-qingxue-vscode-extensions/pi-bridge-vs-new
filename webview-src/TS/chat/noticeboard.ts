/**
 * noticeboard.ts - 通知面板(顶栏下拉 · B8)
 *
 * [数据来源]extension_ui_request.notify + stderr(都不进会话文件 )
 *   权威数据在插件端(ChatState.notices 环形缓冲)→ 这里只是[镜像]
 *   重开视图时会从 snapshot 恢复
 *
 * [交互]三种展开/收起:点击顶栏 / 按住下拉 / 快捷键(宿主转发)
 *
 * [和 notices.ts 的区别]
 *   notices.ts     = 消息流里的提示气泡(重连 / 异常)
 *   noticeboard.ts = 顶栏下拉的通知面板 ← 本文件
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
    noticeCollapse,
    noticeClear,
    noticeResize,
    statusPin,
    statusBarEl,
    extStatusMore,
    statusBoard,
} from "./dom.js";
import { ui } from "./state.js";
import { activatePanel, deactivatePanel, registerPanel } from "./panels.js";
import { post } from "../post.js";
import { appendAnsiInline, stripAnsi } from "./ansi.js";
import { onStatusChange } from "./ext-status.js";
import { renderStatusBoard } from "./status-board.js";
import { UiNotice } from "../../../pub-type/backend-chat-msg/index.js"
const NOTICE_ICON: Record<string, string> = {
    info: "ⓘ",
    success: "",
    warn: "⚠",
    error: "✖",
};

/** 建一条通知 DOM(图标 + 文本 + ⧉ 复制 + ✕ 关闭) */
function createNoticeItem(n: UiNotice): HTMLElement {
    const el = document.createElement("div");
    el.className = "notice-item";
    el.dataset.level = n.level;
    el.dataset.id = String(n.id);

    const icon = document.createElement("span");
    icon.className = "ni-icon";
    icon.textContent = NOTICE_ICON[n.level] ?? "ⓘ";

    // 时间戳(时分秒)- 知道“这件事什么时候发生的”
    const time = document.createElement("span");
    time.className = "ni-time";
    time.textContent = formatTime(n.time);
    time.title = new Date(n.time).toLocaleString();

    const text = document.createElement("span");
    text.className = "ni-text";
    text.textContent = n.text;
    // 点击本体 → [留接口](用户要求:暂不绑行为 )
    text.addEventListener("click", () => {
        /* TODO: 将来的通知点击动作(如跳到出错工具 / 打开设置页)*/
    });

    const copyBtn = document.createElement("button");
    copyBtn.className = "ni-btn";
    copyBtn.textContent = "⧉";
    copyBtn.title = "复制";
    copyBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        // webview 里 navigator.clipboard 是可用的(实测 )
        void navigator.clipboard.writeText(n.text);
    });

    const closeBtn = document.createElement("button");
    closeBtn.className = "ni-btn";
    closeBtn.textContent = "✕";
    closeBtn.title = "关闭";
    closeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        // 发给插件端(唯一一条 前端 → 插件 的通知指令 )
        post({ kind: "noticeRemove", id: n.id });
    });

    el.append(icon, time, text, copyBtn, closeBtn);
    return el;
}

/** 时间戳:HH:MM:SS(列表里空间小,只给到秒 ) */
function formatTime(ts?: number): string {
    if (!ts) return "";
    const d = new Date(ts);
    const p = (x: number): string => String(x).padStart(2, "0");
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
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

/** 当前激活的标签（通知 / 状态） */
let activeNoticeTab: "notices" | "status" = "notices";

/** 通知/状态下拉板高度范围与持久化 */
const MIN_PANEL_HEIGHT = 80;
let resizeDrag: { y: number; height: number; tab: "notices" | "status"; lastHeight: number } | null = null;

function maxPanelHeight(): number {
    const top = topArea.getBoundingClientRect().top;
    return Math.max(MIN_PANEL_HEIGHT, window.innerHeight - Math.max(0, top) - 60);
}

function clampPanelHeight(h: number): number {
    return Math.max(MIN_PANEL_HEIGHT, Math.min(maxPanelHeight(), Math.round(h)));
}

function setPanelHeightVar(h: number | null): void {
    if (typeof h === "number" && Number.isFinite(h) && h > 0) {
        noticePanel.style.setProperty("--pi-active-panel-height", `${clampPanelHeight(h)}px`);
    } else {
        noticePanel.style.removeProperty("--pi-active-panel-height");
    }
}

function applyActivePanelHeight(): void {
    setPanelHeightVar(ui.noticeHeights[activeNoticeTab]);
}

/** 宿主推来两个标签各自记住的高度 */
export function setNoticePanelHeights(heights: { notices: number | null; status: number | null }): void {
    const norm = (v: unknown): number | null =>
        typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : null;
    ui.noticeHeights = {
        notices: norm(heights?.notices),
        status: norm(heights?.status),
    };
    applyActivePanelHeight();
}

/** 同步状态页「锁定」按钮外观 */
function syncPinButton(): void {
    statusPin.setAttribute("aria-pressed", ui.noticePinned ? "true" : "false");
    const label = statusPin.querySelector("#status-pin-label");
    if (label) label.textContent = ui.noticePinned ? "已锁定" : "锁定";
    statusPin.title = ui.noticePinned
        ? "已锁定展开（点下方 ⌃ 收起）"
        : "锁定展开：外部点击不收起，需点下方 ⌃ 收起";
}

/** 切换标签内容（不改展开/收起状态） */
export function setNoticeTab(tab: string): void {
    activeNoticeTab = tab === "status" ? "status" : "notices";
    for (const btn of noticeTabs.querySelectorAll<HTMLElement>(".notice-tab")) {
        const active = btn.dataset.tab === activeNoticeTab;
        btn.setAttribute("aria-selected", active ? "true" : "false");
        btn.dataset.active = active ? "true" : "false";
    }
    const isNotices = activeNoticeTab === "notices";
    noticeList.hidden = !isNotices;
    noticeEmpty.hidden = !isNotices || ui.notices.length > 0;
    statusBoard.hidden = isNotices;
    noticeClear.hidden = !isNotices;
    statusPin.hidden = isNotices;
    applyActivePanelHeight();
    if (!isNotices) renderStatusBoard();
}

/** 打开面板并切到指定标签（输入区状态栏「更多」入口） */
export function openNoticeTab(tab: string): void {
    setNoticeTab(tab);
    if (!ui.panelExpanded) setExpanded(true);
}

/**
 * 设置展开 / 收起(next 可强制指定)
 * force=true 只给「底部 ⌃ 收起」用：锁定状态下也能关闭（并解除锁定）
 */
export function setExpanded(next?: boolean, force = false): void {
    const target = typeof next === "boolean" ? next : !ui.panelExpanded;
    if (!target && ui.noticePinned && !force) return;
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
        syncBadge();
    } else {
        if (force && ui.noticePinned) {
            ui.noticePinned = false;
            syncPinButton();
        }
        deactivatePanel("notices");
    }
}

/** 绑定交互(入口调用一次 ) */
export function setupNoticeBoard(): void {
    // 注册进面板协调器(B25)
    registerPanel("notices", () => setExpanded(false));
    // ① 整栏点击 → 展开/收起（锁定展开时不收起）
    statusBarEl.addEventListener("click", () => {
        if (ui.panelExpanded && ui.noticePinned) return;
        setExpanded();
    });

    // ① 面板底部热区 → 收起（强制：锁定状态下也主动收起并解除锁定）
    noticeCollapse.addEventListener("click", () => setExpanded(false, true));

    // 状态页按钮行：锁定展开（只阻止自动收起；底部 ⌃ 仍可主动收起）
    statusPin.addEventListener("click", (e) => {
        e.stopPropagation();
        ui.noticePinned = !ui.noticePinned;
        syncPinButton();
    });

    // 拖动底部把手调整当前标签的高度；松手后让宿主记住
    noticeResize.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || !ui.panelExpanded) return;
        e.preventDefault();
        e.stopPropagation();
        const height = noticePanel.getBoundingClientRect().height;
        resizeDrag = { y: e.clientY, height, tab: activeNoticeTab, lastHeight: height };
        noticePanel.classList.add("resizing");
        noticeResize.setPointerCapture(e.pointerId);
    });
    noticeResize.addEventListener("pointermove", (e) => {
        if (!resizeDrag) return;
        const next = clampPanelHeight(resizeDrag.height + (e.clientY - resizeDrag.y));
        resizeDrag.lastHeight = next;
        setPanelHeightVar(next);
    });
    const endResize = (e: PointerEvent): void => {
        if (!resizeDrag) return;
        const drag = resizeDrag;
        resizeDrag = null;
        noticePanel.classList.remove("resizing");
        if (noticeResize.hasPointerCapture(e.pointerId)) noticeResize.releasePointerCapture(e.pointerId);
        const height = clampPanelHeight(drag.lastHeight);
        ui.noticeHeights[drag.tab] = height;
        post({ kind: "saveNoticePanelHeight", tab: drag.tab, height });
    };
    noticeResize.addEventListener("pointerup", endResize);
    noticeResize.addEventListener("pointercancel", endResize);

    // 标签栏：点标签切换（仅切换标签，不收起面板）
    noticeTabs.addEventListener("click", (e) => {
        const t = e.target as HTMLElement | null;
        const tab = t?.closest<HTMLElement>(".notice-tab");
        if (!tab) return;
        e.stopPropagation();
        setNoticeTab(tab.dataset.tab ?? "notices");
    });
    setNoticeTab(activeNoticeTab);

    // 输入区状态栏「更多」→ 打开状态标签页；已在状态页时再次点击收起
    extStatusMore.addEventListener("click", (e) => {
        e.stopPropagation();
        if (ui.panelExpanded && activeNoticeTab === "status") {
            if (!ui.noticePinned) setExpanded(false, true);
        } else {
            openNoticeTab("status");
        }
    });

    // 扩展状态变化时，若正在看状态标签页则实时重画
    onStatusChange(() => {
        if (activeNoticeTab === "status") renderStatusBoard();
    });

    /**
     * 点[面板外面]任何地方 → 收起 (与服务面板一致 )
     *
     * [标准弹层模式]
     *   document 上监听 → 判断位置:
     *     · 面板内     → 不动 (里面的按钮要能正常用 )
     *     · 触发栏/铃  → 不动 (否则“刚展开就被收起”)
     *     · 其余任何地方 → 收起
     */
    document.addEventListener("click", (e) => {
        const t = e.target as Node | null;
        if (!ui.panelExpanded || !t) return;
        if (ui.noticePinned) return; // 已锁定展开：外部点击不收起
        if (noticePanel.contains(t)) return; // 面板内：点内部不再收起
        if (noticeToolbar.contains(t)) return; // 工具栏/标签/清空按钮不触发外部收起
        if (statusBarEl.contains(t)) return; // 顶栏(触发区)
        setExpanded(false);
    });

    // 清空全部(本地清不划算 → 直接让插件端清权威数据,再回推 noticesCleared )
    noticeClear.addEventListener("click", (e) => {
        e.stopPropagation();
        post({ kind: "noticeClearAll" });
    });

    // ☰ 设置入口[已搬到按钮行](B24 )- 这里不再有 ⚙
    //   (对应用户报的“找不到 DOM 元素 #notice-settings”
    //     因为 HTML 里的 ⚙ 被搬走了 而这里还在引它 )
    //   保留这段注释而不是默默删掉:忘记删引用是很容易犯的错

    // ② 鼠标按住下拉 / 上推 → 跟手拖动 + 阈值吸附
    setupDragGesture();

    // 窗口高度变了：已记住的高度重新按视口夹紧
    window.addEventListener("resize", applyActivePanelHeight);

    syncPinButton();
    applyActivePanelHeight();
    syncBadge();
}

function setupDragGesture(): void {
    let dragStartY = 0;
    let dragging = false;
    const THRESHOLD = 28; // 拖过多少像素就切换状态

    statusBarEl.addEventListener("pointerdown", (e) => {
        // 只在收起时允许"下拉展开"(展开时下拉无用 )
        if (ui.panelExpanded) return;
        dragging = true;
        dragStartY = e.clientY;
        statusBarEl.setPointerCapture(e.pointerId);
    });

    noticeCollapse.addEventListener("pointerdown", (e) => {
        dragging = true;
        dragStartY = e.clientY;
        noticeCollapse.setPointerCapture(e.pointerId);
    });

    statusBarEl.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        if (e.clientY - dragStartY >= THRESHOLD) {
            dragging = false;
            setExpanded(true);
        }
    });

    noticeCollapse.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        if (e.clientY - dragStartY >= THRESHOLD) {
            dragging = false;
            if (!ui.noticePinned) setExpanded(false, true);
        }
    });

    const stop = (): void => {
        dragging = false;
    };
    statusBarEl.addEventListener("pointerup", stop);
    noticeCollapse.addEventListener("pointerup", stop);
    statusBarEl.addEventListener("pointercancel", stop);
    noticeCollapse.addEventListener("pointercancel", stop);
}
