/**
 * ext-status.ts - 输入区状态栏（pi 扩展 ctx.ui.setStatus）
 *
 * 结构：#input-bar 左侧二级容器 #ext-status-bar
 *   ├ #ext-status-slots：固定宽度的状态项槽位（注册顺序固定）
 *   └ #ext-status-more：末尾固定的「更多」按钮（预留）
 *
 * 规则：
 *   · 每个状态项占一个固定宽度槽位，文本过长省略、悬停 title 显示完整（去掉 ANSI 控制码）
 *   · 状态文本里的 ANSI 颜色（如 38;2;r;g;b）解析成带色片段，不显示乱码
 *   · 总槽位数来自设置 pi-bridge.status.itemCount（包含末尾「更多」）
 *   · 首次出现的 key 按到达顺序注册，位置固定；超出容量不显示
 *   · key 被清空只清空该槽位文本，保留槽位避免后续项跳动
 */
import type { ExtStatusItem } from "../../../pub-type/backend-chat-msg/index.js";
import { extStatusSlots, extStatusMore } from "./dom.js";
import { appendAnsiInline, stripAnsi } from "./ansi.js";

let order: string[] = [];
const texts = new Map<string, string | null>();
let itemCount = 4;
let blacklist = new Set<string>();
let priority: string[] = [];
const changeListeners = new Set<() => void>();

/** 注册状态变化回调（状态板重画用） */
export function onStatusChange(fn: () => void): () => void {
    changeListeners.add(fn);
    return () => changeListeners.delete(fn);
}

/** 所有已注册状态（按注册顺序；含黑名单项与已清空项） */
export function getStatusItems(): { key: string; text: string | null }[] {
    return order.map((key) => ({ key, text: texts.get(key) ?? null }));
}

function capacity(): number {
    return Math.max(0, itemCount - 1);
}

/** 当前优先级顺序（statusKey 列表；状态板分组/拖拽用） */
export function getStatusPriority(): string[] {
    return [...priority];
}

/** 设置里的优先级顺序：越靠前越优先，未列出的按注册顺序；render 自动重排 */
export function setStatusPriority(keys: string[]): void {
    priority = [...new Set(keys.map((k) => k.trim()).filter((k) => k.length > 0))];
    render();
}

function render(): void {
    extStatusSlots.textContent = "";
    const cap = capacity();
    // 只渲染有内容、未被拉黑的状态项：空文本不占槽位（避免空腔）
    const active = order.filter((key) => {
        if (blacklist.has(key)) return false;
        const text = texts.get(key);
        if (text === null || text === undefined) return false;
        return stripAnsi(text).replace(/\s+/g, " ").trim().length > 0;
    });
    // 优先级顺序：列出的靠前（按配置顺序），未列出的按注册顺序排后面
    const rank = new Map(priority.map((k, i) => [k, i]));
    const regRank = new Map(order.map((k, i) => [k, i]));
    active.sort((a, b) => {
        const ra = rank.get(a);
        const rb = rank.get(b);
        if (ra !== undefined && rb !== undefined) return ra - rb;
        if (ra !== undefined) return -1;
        if (rb !== undefined) return 1;
        return (regRank.get(a) ?? 0) - (regRank.get(b) ?? 0);
    });
    for (let i = 0; i < active.length && i < cap; i++) {
        const key = active[i];
        if (!key) continue;
        const text = texts.get(key) ?? "";
        const plain = stripAnsi(text).replace(/\s+/g, " ").trim();
        const slot = document.createElement("div");
        slot.className = "ext-status-slot has-status";
        slot.dataset.key = key;
        // 项目内容固定为：statusKey: statusText（text 部分保留 ANSI 颜色）
        slot.appendChild(document.createTextNode(`${key}: `));
        appendAnsiInline(slot, text);
        slot.title = `${key}: ${plain}`;
        extStatusSlots.appendChild(slot);
    }
    extStatusMore.textContent = "更多";
    extStatusMore.title = "查看全部状态";
    for (const fn of changeListeners) fn();
}

/** 某个 statusKey 是否在黑名单里（输入区不显示） */
export function isStatusBlacklisted(key: string): boolean {
    return blacklist.has(key);
}

/** 黑名单完整名单（保持配置顺序；状态板常驻分组用） */
export function getStatusBlacklist(): string[] {
    return [...blacklist];
}

/** 状态栏黑名单（按 statusKey 精确匹配） */
export function setStatusBlacklist(keys: string[]): void {
    blacklist = new Set(keys.map((k) => k.trim()).filter((k) => k.length > 0));
    render();
}

/** 设置里的项目总数（含更多按钮） */
export function setStatusItemCount(n: number): void {
    const next = Number.isFinite(n) ? Math.max(1, Math.min(20, Math.floor(n))) : 4;
    if (next === itemCount) return;
    itemCount = next;
    render();
}

/** 快照恢复（webview 重建 / 切面板时） */
export function setStatusSnapshot(items: ExtStatusItem[]): void {
    order = items.map((x) => x.key);
    texts.clear();
    for (const item of items) texts.set(item.key, item.text);
    render();
}

/** 实时 setStatus 更新：key 首次出现按到达顺序注册，位置固定 */
export function applyExtStatus(key: string, text: string | null): void {
    if (!key) return;
    if (!order.includes(key)) order.push(key);
    texts.set(key, text);
    render();
}

