/**
 * thinking/rules.ts - 思考块默认展开状态规则
 */

/**
 * 新建思考块初始状态：
 *   · 活跃块（正在输出）默认展开
 *   · 历史块（打开对话/快照重放）一律收起，不消费配置
 */
export function initialThinkingOpen(active: boolean): boolean {
    return active;
}

/** 新思考块结束后：按「新气泡默认收起」配置判定一次（默认配置是不收起） */
export function finishedThinkingOpen(newBubbleCollapsed: boolean): boolean {
    return !newBubbleCollapsed;
}

/** 是否允许手动触发思考翻译：功能开启、思考块已完整且处于展开状态 */
export function canTranslateThinking(enabled: boolean, open: boolean, done: boolean): boolean {
    return enabled && open && done;
}

export interface ThinkingLines {
    lines: string[];
    /** 已完整行数（末尾未换行的半行不计；done 时全部计入） */
    completeCount: number;
}

/** 按换行切分思考原文：流式中最后一行可能尚未写完 */
export function splitThinkingLines(raw: string, done: boolean): ThinkingLines {
    if (!raw) return { lines: [], completeCount: 0 };
    const parts = raw.split("\n");
    if (raw.endsWith("\n")) {
        parts.pop(); // 去掉尾随换行产生的虚拟空串
        return { lines: parts, completeCount: parts.length };
    }
    if (done) return { lines: parts, completeCount: parts.length };
    return { lines: parts, completeCount: Math.max(0, parts.length - 1) };
}

/** 翻译是否正在进行中（有请求在途或有排队行）→ 重复触发应幂等忽略 */
export function isTranslateInProgress(state: { pending: boolean; queued: boolean }): boolean {
    return state.pending || state.queued;
}
