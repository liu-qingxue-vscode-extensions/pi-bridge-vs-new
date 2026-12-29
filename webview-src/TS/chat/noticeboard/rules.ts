/**
 * noticeboard/rules.ts - 通知下拉面板的纯规则（可单测，不碰 DOM）
 *
 * 来自 noticeboard.ts 里之前迭代留下的注释/行为约定：
 *   · 面板高度下限 80 / 视口底部留 60 / 按视口夹紧
 *   · 锁定展开时外部点击不收起、普通收起被拒绝；强制收起会解除锁定
 *   · 顶栏整栏点击：锁定展开时不收起
 *   · 外部点击判定：面板内/工具栏内/顶栏内都不收起
 *   · 下拉/上推手势阈值 28px
 */
export type NoticeTab = "notices" | "status" | "progress";

export const MIN_PANEL_HEIGHT = 80;
export const PANEL_BOTTOM_GAP = 60;
export const DRAG_THRESHOLD = 28;

export function normalizeNoticeTab(tab: string | undefined | null): NoticeTab {
    if (tab === "status") return "status";
    if (tab === "progress") return "progress";
    return "notices";
}

const NOTICE_TAB_ORDER: NoticeTab[] = ["notices", "status", "progress"];

/** 在通知/状态两个标签间循环（step=+1 下一个，-1 上一个） */
export function cycleNoticeTab(tab: NoticeTab, step: number): NoticeTab {
    const cur = NOTICE_TAB_ORDER.indexOf(normalizeNoticeTab(tab));
    const len = NOTICE_TAB_ORDER.length;
    return NOTICE_TAB_ORDER[(cur + step + len) % len] ?? "notices";
}

export interface NoticeHeights {
    notices: number | null;
    status: number | null;
    progress: number | null;
}

export function normalizeNoticeHeights(
    heights?: { notices?: unknown; status?: unknown; progress?: unknown } | null,
): NoticeHeights {
    const norm = (v: unknown): number | null =>
        typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : null;
    return {
        notices: norm(heights?.notices),
        status: norm(heights?.status),
        progress: norm(heights?.progress),
    };
}

export function clampPanelHeight(
    height: number,
    top: number,
    viewportHeight: number,
    min = MIN_PANEL_HEIGHT,
    bottomGap = PANEL_BOTTOM_GAP,
): number {
    const max = Math.max(min, viewportHeight - Math.max(0, top) - bottomGap);
    return Math.max(min, Math.min(max, Math.round(height)));
}

/** 计算 setExpanded 的目标：锁定展开时拒绝普通收起；force 可强收（随后解除锁定） */
export function resolveExpandedTarget(
    current: boolean,
    next: boolean | undefined,
    pinned: boolean,
    force: boolean,
): boolean {
    const target = typeof next === "boolean" ? next : !current;
    if (!target && pinned && !force) return current;
    return target;
}

/** 顶栏整栏点击：已展开且锁定 → 不收起 */
export function shouldToggleOnTriggerClick(expanded: boolean, pinned: boolean): boolean {
    return !(expanded && pinned);
}

export interface OutsideClickState {
    expanded: boolean;
    pinned: boolean;
    insidePanel: boolean;
    insideToolbar: boolean;
    insideStatusBar: boolean;
}

/** 点面板外任何地方是否应收起（标准弹层模式） */
export function shouldCloseOnOutsideClick(s: OutsideClickState): boolean {
    if (!s.expanded || s.pinned) return false;
    if (s.insidePanel || s.insideToolbar || s.insideStatusBar) return false;
    return true;
}

/** 下拉/上推手势是否越过切换阈值 */
export function passedDragThreshold(deltaY: number, threshold = DRAG_THRESHOLD): boolean {
    return deltaY >= threshold;
}
