/** 空会话页纯规则：快捷键表截断 / 轮换提示过滤 / 轮换索引 */
export interface EmptyShortcutEntry {
    id: string;
    label: string;
    description: string;
    key: string;
}

export interface EmptyShortcutTable {
    rows: EmptyShortcutEntry[];
    hiddenCount: number;
}

export const MAX_EMPTY_SHORTCUT_ROWS = 12;

export function buildShortcutTable(
    entries: readonly EmptyShortcutEntry[],
    max = MAX_EMPTY_SHORTCUT_ROWS,
): EmptyShortcutTable {
    const limit = Math.max(0, Math.floor(max));
    const rows = entries.slice(0, limit);
    return { rows, hiddenCount: Math.max(0, entries.length - rows.length) };
}

export interface TipLike {
    id: string;
    title: string;
}

/** 轮换提示过滤：排除快捷键配置，避免和已展示的快捷键映射表重复 */
export function filterRotatingTips<T extends TipLike>(
    tips: readonly T[],
    shortcutIds: readonly string[],
): T[] {
    const blocked = new Set(shortcutIds);
    return tips.filter((t) => {
        const id = t.id.toLowerCase();
        if (id.includes("shortcut")) return false;
        if (blocked.has(t.id)) return false;
        return true;
    });
}

export function nextTipIndex(current: number, length: number): number {
    if (!Number.isFinite(length) || length <= 0) return 0;
    const n = Math.floor(length);
    const cur = Number.isFinite(current) ? Math.max(0, Math.floor(current)) : 0;
    return (cur + 1) % n;
}
