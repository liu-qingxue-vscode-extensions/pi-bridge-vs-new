/**
 * inserting.ts - 「待插话」队列条(B20)
 *
 * 挂在输入框上方（#queue-bar），不进消息流。
 * 队列状态由宿主维护并推送 queueState：
 *   · 用户插话：每条一个独立项目渲染（插几次就几个项目）
 *   · 命令：所有命令合并进一个项目，内部一格一格竖线切开
 *   · 右键：切换该条方式（steer/follow_up）或清空整个队列
 */
import { queueBarEl } from "./dom.js";
import { post } from "../post.js";
import { showContextMenu, type MenuItem } from "./context-menu.js";
import type { InsertMode, QueueItemView } from "../back-type.js";

function modeLabel(mode: InsertMode): string {
    return mode === "follow_up" ? "待跟话" : "待插话";
}

/**
 * 右键菜单：
 *   · 右键落在具体命令格子上 → 该条目的方式切换 + 清空队列；
 *   · 右键落在项目空白/标签区域 → 透传到项目级，只给清空队列。
 */
function openQueueModeMenu(e: MouseEvent, item: QueueItemView | null): void {
    const items: MenuItem[] = [];
    if (item) {
        const modes: { mode: InsertMode; label: string }[] = [
            { mode: "steer", label: "steer（立即插话 · 快）" },
            { mode: "follow_up", label: "follow_up（排队跟话 · 慢）" },
        ];
        for (const m of modes) {
            items.push({
                label: `${item.mode === m.mode ? "✓ " : "　"}${m.label}`,
                onClick: () => post({ kind: "switchQueueMode", id: item.id, mode: m.mode }),
            });
        }
    }
    items.push({ label: "清空队列", danger: true, onClick: () => post({ kind: "clearQueue" }) });
    showContextMenu(e, items);
}

/** 用户插话：每条独立一个项目 */
function buildUserItem(item: QueueItemView): HTMLElement {
    const el = document.createElement("div");
    el.className = "queue-item queue-user";
    el.dataset.mode = item.mode;
    const txt = document.createElement("span");
    txt.className = "queue-text";
    txt.textContent = item.text;
    const mark = document.createElement("span");
    mark.className = "queue-mark";
    mark.textContent = modeLabel(item.mode);
    mark.title = item.mode === "follow_up" ? "任务彻底结束后再插入" : "当前轮次结束后立即插入";
    el.append(txt, mark);
    el.title = `${item.text}\n右键切换插话方式 / 清空队列`;
    el.addEventListener("contextmenu", (e) => openQueueModeMenu(e, item));
    return el;
}

/** 命令：所有命令合并成一个项目，内部一格一格切开 */
function buildCommandGroup(items: QueueItemView[]): HTMLElement {
    const el = document.createElement("div");
    el.className = "queue-item queue-commands";
    const mark = document.createElement("span");
    mark.className = "queue-mark";
    mark.textContent = "命令";
    mark.title = "排队中的命令";
    el.appendChild(mark);
    const cells = document.createElement("div");
    cells.className = "queue-cmd-cells";
    const cellItems = new Map<HTMLElement, QueueItemView>();
    for (const item of items) {
        const cell = document.createElement("span");
        cell.className = "queue-cmd-cell";
        cell.dataset.mode = item.mode;
        cell.textContent = item.text;
        cell.title = `${item.text}\n右键切换方式 / 清空队列`;
        cellItems.set(cell, item);
        cells.appendChild(cell);
    }
    el.appendChild(cells);
    // 命令格子内容命中 → 具体命令菜单；其余区域透传到项目级 → 清空队列
    el.addEventListener("contextmenu", (e) => {
        const target = e.target;
        const cell = target instanceof HTMLElement ? target.closest<HTMLElement>(".queue-cmd-cell") : null;
        openQueueModeMenu(e, cell ? (cellItems.get(cell) ?? null) : null);
    });
    return el;
}

/** 渲染队列（宿主 push 的 queueState 为权威） */
export function setQueue(items: QueueItemView[]): void {
    if (!queueBarEl) return;
    queueBarEl.textContent = "";
    const list = Array.isArray(items) ? items : [];
    let commandsRendered = false;
    for (const item of list) {
        if (!item || typeof item.text !== "string" || !item.text) continue;
        if (item.source === "external") {
            if (commandsRendered) continue;
            commandsRendered = true;
            queueBarEl.appendChild(
                buildCommandGroup(list.filter((x) => x.source === "external")),
            );
        } else {
            queueBarEl.appendChild(buildUserItem(item));
        }
    }
    queueBarEl.dataset.empty = queueBarEl.childElementCount ? "false" : "true";
}

/** 清空待插话 UI（快照重置时用） */
export function clearQueueing(): void {
    if (!queueBarEl) return;
    queueBarEl.textContent = "";
    queueBarEl.dataset.empty = "true";
}
