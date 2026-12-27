/**
 * snapshot-render/rules.ts - 长快照渐进加载纯规则
 */
export const TAIL_FIRST_THRESHOLD = 40;
export const TAIL_CHUNK = 16;
export const HEAD_CHUNK = 40;

/** 找出"已压缩区段 → 未压缩区段"分界线应当插在哪个气泡之前(没有 = -1) */
export function findCompactedSplitIndex(bubbles: { compacted?: boolean }[]): number {
    for (let i = 1; i < bubbles.length; i++) {
        if (bubbles[i - 1].compacted === true && bubbles[i].compacted !== true) return i;
    }
    return -1;
}

export interface SnapshotPlan {
    progressive: boolean;
    tailFrom: number;
    headRanges: { from: number; to: number }[];
}

/**
 * 短快照（<= 40 条）同步一次画完；
 * 长快照先渲染尾部 16 条，再从尾部向头部每批 40 条前插。
 */
export function planSnapshotLoad(total: number): SnapshotPlan {
    if (total <= TAIL_FIRST_THRESHOLD) {
        return { progressive: false, tailFrom: 0, headRanges: [] };
    }
    const tailFrom = Math.max(0, total - TAIL_CHUNK);
    const headRanges: { from: number; to: number }[] = [];
    for (let end = tailFrom; end > 0; end -= HEAD_CHUNK) {
        headRanges.push({ from: Math.max(0, end - HEAD_CHUNK), to: end });
    }
    return { progressive: true, tailFrom, headRanges };
}

/**
 * 前插头部内容后的滚动位置：
 *   · 用户原本在底部（follow=true）→ 钉在底部
 *   · 用户已往上翻 → 保持正在看的那段内容不跳（加高度差）
 */
export function nextScrollAfterPrepend(
    follow: boolean,
    prevTop: number,
    newHeight: number,
    prevHeight: number,
    clientHeight: number,
): number {
    return follow ? newHeight - clientHeight : prevTop + (newHeight - prevHeight);
}
