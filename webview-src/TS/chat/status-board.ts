/**
 * status-board.ts - 状态标签页（三块排序 + 锁 + 拖拽）
 *
 * 分组：
 *   1. locked   已加锁（pi-bridge.status.priority 里的 statusKey，决定输入区左到右优先级）
 *   2. pending  未配置（勾选启用但不在优先级里）
 *   3. disabled 未启用（黑名单，永远排最后）
 *
 * 交互：
 *   · 锁按钮：pending → 加到 locked 末尾；locked → 移出 priority 回 pending
 *   · 拖拽：locked 内部重排；pending 拖进 locked 自动上锁并按落点插入
 *   · 复选框：切换黑名单（仍保留 priority，重新启用会回到对应分组）
 */
import { statusBoard, statusBoardEmpty, statusBoardList } from "./dom.js";
import { post } from "../post.js";
import { appendAnsiInline, stripAnsi } from "./ansi.js";
import { getStatusBlacklist, getStatusItems, getStatusPriority, isStatusBlacklisted } from "./ext-status.js";
import {
    insertAtSlot,
    lockedOrderChanged,
    mergeLockedPriority,
    slotFromMids,
    splitStatusGroups,
    type StatusGroup as Group,
    type StatusItemView as StatusItem,
} from "./status-board/rules.js";

const LOCKED_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;
const UNLOCKED_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.4-1.9"/></svg>`;

/** 当前拖拽状态 */
let dragKey: string | null = null;
let dragFrom: Group | null = null;
let dragRow: HTMLElement | null = null;
let dropSlot = -1;
let lockedGroupEl: HTMLElement | null = null;

function currentLockedKeys(): string[] {
    return splitStatusGroups(getStatusItems(), getStatusPriority(), getStatusBlacklist()).locked.map((x) => x.key);
}

/** 提交可见 locked 顺序；保留未展示的 priority 项（黑名单/尚未注册的 key） */
function commitLocked(newLocked: string[]): void {
    const next = mergeLockedPriority(newLocked, getStatusPriority(), currentLockedKeys());
    post({ kind: "setStatusPriority", keys: next });
}

function clearDropMarks(): void {
    statusBoardList
        .querySelectorAll(".drop-before, .drop-end, .drop-active")
        .forEach((el) => el.classList.remove("drop-before", "drop-end", "drop-active"));
}

function cleanupDrag(): void {
    clearDropMarks();
    if (dragRow) dragRow.classList.remove("dragging");
    statusBoardList.classList.remove("status-board-dragging");
    dragKey = null;
    dragFrom = null;
    dragRow = null;
    dropSlot = -1;
}

function lockedRowsExceptDrag(): HTMLElement[] {
    if (!lockedGroupEl) return [];
    return [...lockedGroupEl.querySelectorAll<HTMLElement>(".status-board-item")].filter(
        (r) => r !== dragRow,
    );
}

function slotFromY(rows: HTMLElement[], clientY: number): number {
    const mids = rows.map((r) => {
        const b = r.getBoundingClientRect();
        return b.top + b.height / 2;
    });
    return slotFromMids(mids, clientY);
}

function paintDrop(rows: HTMLElement[], slot: number): void {
    clearDropMarks();
    if (!lockedGroupEl) return;
    if (slot >= rows.length) lockedGroupEl.classList.add("drop-end");
    else rows[slot]?.classList.add("drop-before");
    if (!rows.length) lockedGroupEl.classList.add("drop-active");
}

function wireDropTarget(group: HTMLElement): void {
    group.addEventListener("dragover", (e) => {
        if (!dragKey || !dragFrom) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        const rows = lockedRowsExceptDrag();
        const slot = slotFromY(rows, e.clientY);
        if (slot === dropSlot) return;
        dropSlot = slot;
        paintDrop(rows, slot);
    });
    group.addEventListener("drop", (e) => {
        if (!dragKey || !dragFrom) return;
        e.preventDefault();
        e.stopPropagation();
        const rows = lockedRowsExceptDrag();
        const slot = dropSlot >= 0 ? dropSlot : slotFromY(rows, e.clientY);
        const key = dragKey;
        const next = insertAtSlot(rows.map((r) => r.dataset.key ?? "").filter(Boolean), slot, key);
        const before = currentLockedKeys();
        cleanupDrag();
        if (lockedOrderChanged(before, next)) commitLocked(next);
    });
}

function makeLockButton(item: StatusItem, group: Group): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.className = `status-board-lock${group === "locked" ? " locked" : ""}`;
    btn.type = "button";
    btn.innerHTML = group === "locked" ? LOCKED_SVG : UNLOCKED_SVG;
    btn.title = group === "locked" ? "点击解锁（移出优先级顺序）" : "点击锁定（加入优先级顺序）";
    btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const locked = currentLockedKeys();
        if (group === "locked") commitLocked(locked.filter((k) => k !== item.key));
        else commitLocked([...locked, item.key]);
    });
    return btn;
}

function buildRow(item: StatusItem, group: Group): HTMLElement {
    const row = document.createElement("div");
    row.className = "status-board-item";
    row.dataset.key = item.key;
    row.dataset.group = group;

    const key = document.createElement("span");
    key.className = "sb-item-key";
    key.textContent = `${item.key}: `;

    const text = document.createElement("span");
    text.className = "sb-item-text";
    const raw = item.text ?? "";
    const plain = stripAnsi(raw).replace(/\s+/g, " ").trim();
    if (plain) {
        appendAnsiInline(text, raw);
        row.title = `${item.key}: ${plain}`;
    } else {
        const placeholder = item.present ? "（空）" : "（未上报）";
        text.textContent = placeholder;
        text.classList.add("empty");
        row.title = `${item.key}: ${placeholder}`;
    }

    const check = document.createElement("input");
    check.type = "checkbox";
    check.className = "status-board-check";
    check.checked = !isStatusBlacklisted(item.key);
    check.title = "勾选：进入输入区状态栏；取消：加入黑名单（状态板仍显示）";
    check.addEventListener("change", () => {
        post({ kind: "setStatusBlacklisted", key: item.key, blacklisted: !check.checked });
    });

    row.append(key, text);
    if (group !== "disabled") {
        row.appendChild(makeLockButton(item, group));
        row.draggable = true;
        row.addEventListener("dragstart", (e) => {
            const target = e.target instanceof Element ? e.target : null;
            if (target?.closest("button, input")) {
                e.preventDefault();
                return;
            }
            dragKey = item.key;
            dragFrom = group;
            dragRow = row;
            dropSlot = -1;
            row.classList.add("dragging");
            statusBoardList.classList.add("status-board-dragging");
            if (e.dataTransfer) {
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", item.key);
            }
        });
        row.addEventListener("dragend", cleanupDrag);
    }
    row.appendChild(check);
    return row;
}

/** 渲染状态标签页（完整状态：全部已注册 key，含黑名单/被条数截断/已清空项） */
export function renderStatusBoard(): void {
    cleanupDrag();
    const items = getStatusItems();
    const groups = splitStatusGroups(items, getStatusPriority(), getStatusBlacklist());
    const total = groups.locked.length + groups.pending.length + groups.disabled.length;
    statusBoardList.textContent = "";
    statusBoardEmpty.hidden = total > 0;
    lockedGroupEl = null;
    if (total === 0) return;

    const appendGroup = (group: Group, rows: StatusItem[]): HTMLElement => {
        const g = document.createElement("div");
        g.className = `status-board-group${rows.length === 0 ? " empty" : ""}`;
        g.dataset.group = group;
        for (const item of rows) g.appendChild(buildRow(item, group));
        statusBoardList.appendChild(g);
        return g;
    };

    // 第一块始终建容器：即使暂时为空，拖拽时也能作为落点（CSS 只在拖拽时显示）
    lockedGroupEl = appendGroup("locked", groups.locked);
    wireDropTarget(lockedGroupEl);
    if (groups.pending.length) appendGroup("pending", groups.pending);
    if (groups.disabled.length) appendGroup("disabled", groups.disabled);
}


/** 滚动状态栏列表到指定 key（面板展开动画后用 rAF/定时器兜底校正），并短暂高亮定位 */
export function scrollStatusToKey(key: string): void {
    const sel = `.status-board-item[data-key="${CSS.escape(key)}"]`;
    const apply = (): void => {
        const row = statusBoardList.querySelector<HTMLElement>(sel);
        if (!row) return;
        row.scrollIntoView({ block: "nearest" });
        const top = row.getBoundingClientRect().top - statusBoard.getBoundingClientRect().top;
        statusBoard.scrollTop = Math.max(0, statusBoard.scrollTop + top - 8);
        row.classList.add("status-board-target");
    };
    apply();
    requestAnimationFrame(() => {
        apply();
        requestAnimationFrame(apply);
    });
    setTimeout(apply, 260);
    setTimeout(() => {
        const row = statusBoardList.querySelector<HTMLElement>(sel);
        row?.classList.remove("status-board-target");
    }, 1400);
}
