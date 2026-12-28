/** panel-list-nav-rules - 面板列表键盘导航纯规则（可单测） */
export type ListNavKey = "ArrowDown" | "ArrowUp";

/**
 * 上下键移动选中的下标：
 *   - 初始未选中（current=null）→ 第一次按上或下都落到第 1 项（下标 0）
 *   - 之后 ArrowDown 向下（末尾停住），ArrowUp 向上（开头停住）
 */
export function nextNavIndex(count: number, current: number | null, key: ListNavKey): number | null {
    if (count <= 0) return null;
    if (current === null || current < 0 || current >= count) return 0;
    return key === "ArrowDown" ? Math.min(count - 1, current + 1) : Math.max(0, current - 1);
}
