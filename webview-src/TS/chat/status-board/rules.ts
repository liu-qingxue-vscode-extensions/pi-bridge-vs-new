/**
 * status-board/rules.ts - 状态标签页纯规则（分组/锁定顺序/落点）
 */
export type StatusGroup = "locked" | "pending" | "disabled";
export interface StatusItemView {
    key: string;
    text: string | null;
    present: boolean;
}

/**
 * 三块分组：
 *   · locked / disabled 由配置（priority / blacklist）常驻驱动——即使当前 pi 未上报该 key 也显示
 *   · pending 才是动态的（只来自当前已注册、已启用、未配置优先级的 status）
 */
export function splitStatusGroups(
    registered: { key: string; text: string | null }[],
    priority: string[],
    blacklist: string[],
): Record<StatusGroup, StatusItemView[]> {
    const byKey = new Map(registered.map((it) => [it.key, it]));
    const blacklistSet = new Set(blacklist);
    const prioritySet = new Set(priority);

    const toItem = (key: string): StatusItemView => {
        const hit = byKey.get(key);
        return hit ? { key, text: hit.text, present: true } : { key, text: null, present: false };
    };

    const locked: StatusItemView[] = [];
    const seenLocked = new Set<string>();
    for (const key of priority) {
        if (seenLocked.has(key) || blacklistSet.has(key)) continue;
        seenLocked.add(key);
        locked.push(toItem(key));
    }

    const pending: StatusItemView[] = [];
    for (const it of registered) {
        if (blacklistSet.has(it.key) || prioritySet.has(it.key)) continue;
        pending.push({ key: it.key, text: it.text, present: true });
    }

    const disabled: StatusItemView[] = [];
    const seenDisabled = new Set<string>();
    for (const key of blacklist) {
        if (seenDisabled.has(key)) continue;
        seenDisabled.add(key);
        disabled.push(toItem(key));
    }
    // 防御：已注册但在黑名单集合中却没进配置数组的（正常不会出现）
    for (const it of registered) {
        if (blacklistSet.has(it.key) && !seenDisabled.has(it.key)) {
            seenDisabled.add(it.key);
            disabled.push({ key: it.key, text: it.text, present: true });
        }
    }
    return { locked, pending, disabled };
}

/**
 * 提交可见 locked 顺序时保留未展示的 priority 项（黑名单/尚未注册的 key）；
 * 去重并按 [新可见顺序..., 保留项...] 组合。
 */
export function mergeLockedPriority(newLocked: string[], allPriority: string[], visibleLocked: string[]): string[] {
    const visibleSet = new Set(visibleLocked);
    const preserved = allPriority.filter((k) => !visibleSet.has(k));
    const next: string[] = [];
    const seen = new Set<string>();
    for (const k of [...newLocked, ...preserved]) {
        if (seen.has(k)) continue;
        seen.add(k);
        next.push(k);
    }
    return next;
}

/** 在行中点序列里找落点索引（第一个 mid > clientY 的就在它前面；否则末尾） */
export function slotFromMids(mids: number[], clientY: number): number {
    const found = mids.findIndex((m) => clientY < m);
    return found < 0 ? mids.length : found;
}

/** 可见 locked 顺序是否变化 */
export function lockedOrderChanged(before: string[], next: string[]): boolean {
    return before.length !== next.length || before.some((k, i) => k !== next[i]);
}

/** 按落点插入 key（索引夹在 0..length） */
export function insertAtSlot(ids: string[], slot: number, key: string): string[] {
    const next = [...ids];
    next.splice(Math.max(0, Math.min(slot, next.length)), 0, key);
    return next;
}
