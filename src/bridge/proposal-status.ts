/**
 * proposal-status - 提案常驻状态（pi 标准 ctx.ui.setStatus 文字值）
 *
 * 状态项 key 固定为 "proposal"，永远活着：初始/结束都显示“无”，
 * 小提案待审核、大提案监控中、大提案审核中分别显示对应状态文字。
 * 颜色只放在文字 ANSI 色码里（前端状态栏/状态板解析 ANSI），与工具块背景色无关。
 */
export type ProposalStatusState = "idle" | "single_review" | "monitoring" | "take_review";

export const PROPOSAL_STATUS_KEY = "proposal";

export const PROPOSAL_STATUS_TEXT: Record<ProposalStatusState, string> = {
    idle: "\x1b[90m⚪ 无\x1b[0m",
    single_review: "\x1b[36m📝 小提案审核中\x1b[0m",
    monitoring: "\x1b[33m🎬 监控中\x1b[0m",
    take_review: "\x1b[34m🔍 大提案审核中\x1b[0m",
};

export const PROPOSAL_STATUS_MONITORING_TEXT = PROPOSAL_STATUS_TEXT.monitoring;

export interface StatusUiContext {
    ui?: {
        setStatus?: (key: string, text: string | undefined) => void;
    };
}

function statusUi(ctx: StatusUiContext | undefined): ((key: string, text: string | undefined) => void) | null {
    const ui = ctx ? ctx.ui : undefined;
    if (!ui || typeof ui.setStatus !== "function") return null;
    return (key, text) => ui.setStatus?.(key, text);
}

/** 写入提案状态文字（没有 UI 环境时静默跳过） */
export function applyProposalStatus(ctx: StatusUiContext | undefined, state: ProposalStatusState): void {
    const setStatus = statusUi(ctx);
    if (!setStatus) return;
    setStatus(PROPOSAL_STATUS_KEY, PROPOSAL_STATUS_TEXT[state]);
}

/** 清除状态（仅进程退出时用；正常生命周期应回到 idle） */
export function clearProposalStatus(ctx: StatusUiContext | undefined): void {
    const setStatus = statusUi(ctx);
    if (!setStatus) return;
    setStatus(PROPOSAL_STATUS_KEY, undefined);
}
