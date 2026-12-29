/**
 * noticeboard.ts - 通知面板(顶栏下拉 · B8) 对外入口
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
 *
 * 实现拆分：
 *   · noticeboard/items.ts   单条通知 DOM
 *   · noticeboard/panel.ts   渲染 / 标签 / 高度 / 展开 / 锁定
 *   · noticeboard/gestures.ts 底部把手 resize + 顶栏拖拽手势
 *   · noticeboard/rules.ts   纯规则（已转为单测）
 */
import {
    statusBarEl,
    noticeToolbar,
    noticeTabs,
    noticePanel,
    noticeCollapse,
    noticeClear,
    statusPin,
    extStatusSlots,
} from "./dom.js";
import { ui } from "./state.js";
import { registerPanel } from "./panels.js";
import { post } from "../post.js";
import { onStatusChange } from "./ext-status.js";
import { renderStatusBoard, scrollStatusToKey } from "./status-board.js";
import {
    applyActivePanelHeight,
    getActiveNoticeTab,
    openNoticeTab,
    renderNotices,
    resetNotices,
    setExpanded,
    setNoticeTab,
    setNoticePanelHeights,
    syncBadge,
    syncPinButton,
} from "./noticeboard/panel.js";
import { setupDragGesture, setupResizeGesture } from "./noticeboard/gestures.js";
import { setupProgressBoard } from "./progress-board.js";
import { shouldCloseOnOutsideClick, shouldToggleOnTriggerClick } from "./noticeboard/rules.js";

export {
    appendNotice,
    clearNotices,
    removeNotice,
    renderNotices,
    resetNotices,
    setNoticePanelHeights,
    setNoticeTab,
    openNoticeTab,
    setExpanded,
} from "./noticeboard/panel.js";

/** 绑定交互(入口调用一次 ) */
export function setupNoticeBoard(): void {
    // 注册进面板协调器(B25)
    registerPanel("notices", () => setExpanded(false));
    // ① 整栏点击 → 展开/收起（锁定展开时不收起）
    statusBarEl.addEventListener("click", () => {
        if (!shouldToggleOnTriggerClick(ui.panelExpanded, ui.noticePinned)) return;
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
    setupResizeGesture();

    // 标签栏：点标签切换（仅切换标签，不收起面板）
    noticeTabs.addEventListener("click", (e) => {
        const t = e.target as HTMLElement | null;
        const tab = t?.closest<HTMLElement>(".notice-tab");
        if (!tab) return;
        e.stopPropagation();
        setNoticeTab(tab.dataset.tab ?? "notices");
    });
    setNoticeTab(getActiveNoticeTab());
    setupProgressBoard({ onJumped: () => setExpanded(false) });

    // 输入区状态项点击 → 打开状态标签页并滚动到对应项
    extStatusSlots.addEventListener("click", (e) => {
        const t = e.target instanceof Element ? e.target : null;
        const slot = t?.closest<HTMLElement>(".ext-status-slot.has-status");
        const key = slot?.dataset.key;
        if (!key) return;
        e.stopPropagation();
        openNoticeTab("status");
        scrollStatusToKey(key);
    });
    // 键盘可达（状态槽位是 role=button）
    extStatusSlots.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        const t = e.target instanceof HTMLElement ? e.target : null;
        const slot = t?.closest<HTMLElement>(".ext-status-slot.has-status");
        const key = slot?.dataset.key;
        if (!key) return;
        e.preventDefault();
        e.stopPropagation();
        openNoticeTab("status");
        scrollStatusToKey(key);
    });

    // 扩展状态变化时，若正在看状态标签页则实时重画
    onStatusChange(() => {
        if (getActiveNoticeTab() === "status") renderStatusBoard();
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
        if (!t) return;
        if (
            shouldCloseOnOutsideClick({
                expanded: ui.panelExpanded,
                pinned: ui.noticePinned,
                insidePanel: noticePanel.contains(t),
                insideToolbar: noticeToolbar.contains(t),
                insideStatusBar: statusBarEl.contains(t),
            })
        ) {
            setExpanded(false);
        }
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
