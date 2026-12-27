/**
 * protocol/rules.ts - 前端协议里的纯规则（可单测，不碰 DOM / 宿主）
 *
 * 这些函数来自之前迭代中留下的行为约定（注释/注解）：
 *   · 配置变化时：无快照跳过 / 流式中延后 / 否则请求最新快照
 *   · 只有影响 DOM 结构的 styleVars 变化才触发整页重画
 *   · cmdSummary 缓存最多 800 条，防无限增长
 *   · 只有新用户气泡出现时才需要补分叉按钮
 *   · 快照渐进重放的旧收尾回调不能碰新快照
 *   · insertToInput 在已有输入后用换行追加
 */

export type ReplayDecision = "skip" | "defer" | "request";

/** 配置变化时是否重画：没有快照不处理；流式中延后；空闲向宿主请求最新快照 */
export function decideReplay(hasSnapshot: boolean, agentBusy: boolean): ReplayDecision {
    if (!hasSnapshot) return "skip";
    if (agentBusy) return "defer";
    return "request";
}

/** 纯 CSS / 实时状态类 styleVars：变化不需要整页重画 */
export const LIVE_STYLE_KEYS = [
    "--pi-status-items",
    "--pi-status-blacklist",
    "--pi-status-priority",
    "--pi-status-item-w",
    "--pi-hover-expand",
] as const;

/** 抽取出参与「是否需要整页重画」判断的 styleVars 键（排除实时项，排序稳定） */
export function replayStyleKey(vars: Record<string, string>): string {
    const live = new Set<string>(LIVE_STYLE_KEYS);
    return JSON.stringify(
        Object.entries(vars)
            .filter(([k]) => !live.has(k))
            .sort(([a], [b]) => a.localeCompare(b)),
    );
}

/**
 * 记录一条命令摘要到缓存：
 * 空 callId / 空命令忽略；超过 max 条后下一次写入先清空（防无限增长）
 */
export function rememberCmdSummary(
    cache: Map<string, string[]>,
    callId: string,
    commands: string[] | undefined,
    max = 800,
): boolean {
    if (!callId || !commands || commands.length === 0) return false;
    if (cache.size > max) cache.clear();
    cache.set(callId, commands);
    return true;
}

/** 只有新用户气泡出现时才需要给上一组 AI 补分叉刀（避免每个流式 delta 全量扫 DOM） */
export function isUserStartBubble(patch: { kind: string; role?: string }): boolean {
    return patch.kind === "startBubble" && patch.role === "user";
}

/** 快照渐进重放：只有仍是最新序号的收尾回调才能修改 DOM */
export function shouldFinalizeSnapshot(seq: number, latestSeq: number): boolean {
    return seq === latestSeq;
}

/** 往输入框插入文本：已有内容时用换行追加 */
export function appendInputText(current: string, added: string): string {
    return current ? current + "\n" + added : added;
}
