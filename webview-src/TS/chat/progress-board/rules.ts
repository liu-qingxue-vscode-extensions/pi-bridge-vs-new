/** 进度板纯规则（文本截断 / 滚动落点计算） */
export function summarizeProgressText(raw: string, max = 80): string {
    const t = raw.replace(/\s+/g, " ").trim();
    if (!t) return "（空消息）";
    if (t.length <= max) return t;
    return `${t.slice(0, Math.max(0, max - 1))}…`;
}

/** 气泡在滚动内容中的位置 → 目标 scrollTop（顶部留 pad 像素） */
export function progressScrollTarget(bubbleTopInContent: number, visibleOffset: number, pad = 12): number {
    return Math.max(0, bubbleTopInContent - visibleOffset - pad);
}

/** 进度板右上角总轮次显示 */
export function formatProgressCount(count: number): string {
    const n = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
    return `共 ${n} 轮`;
}
