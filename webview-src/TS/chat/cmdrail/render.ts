/**
 * cmdrail/render.ts - 自由按钮的渲染 + 弹层 + 点击/右键交互
 *
 * [图标四级兜底] iconData/图片源 → emoji → codicon → 文字首字/全量
 * [事件一起挂] makeBtn 造元素时就把 click / contextmenu / drag 挂好，调用方不会漏
 */
import { showContextMenu } from "../context-menu.js";
import { createLogger } from "../../log.js";
import { post } from "../../post.js";
import { needEl } from "../../get-dom.js";
import {
    computePopoverPlacement,
    displayName,
    iconSource,
    isCodicon,
    textFallback,
} from "./rules.js";
import { consumeJustDragged, wireContainer, wireDrag } from "./drag.js";
import type { CmdItem } from "../../../../pub-type/backend-chat-msg/index.js";

const log = createLogger("chat/cmdrail");
const railEl = needEl("cmd-rail-list");
let items: CmdItem[] = [];

let popover: HTMLElement | null = null;
let popoverFor: string | null = null;

export function closePopover(): void {
    popover?.remove();
    popover = null;
    popoverFor = null;
}

/**
 * 点收纳器 → 在它右边横排弹出一排子按钮，最后一项永远是「＋」。
 * 弹层挂 body + position: fixed，避免被 #cmd-rail 的 overflow:hidden 裁掉。
 */
function openPopover(group: CmdItem, anchor: HTMLElement): void {
    if (popoverFor === group.id) {
        closePopover();
        return;
    }
    closePopover();

    const el = document.createElement("div");
    el.className = "rail-pop";

    for (const child of group.children ?? []) {
        el.appendChild(makeBtn(child, group));
    }

    // 最后一项永远是「＋」(用户定的 )
    const add = document.createElement("button");
    add.className = "cmd-btn add";
    add.textContent = "＋";
    add.title = `在「${displayName(group)}」里新建一个按钮`;
    add.addEventListener("click", () => {
        post({ kind: "commandNew", parentId: group.id });
        closePopover();
    });
    el.appendChild(add);

    // 空收纳器也给一句提示(否则只有个＋不知道是啥 )
    if ((group.children ?? []).length === 0) {
        const hint = document.createElement("span");
        hint.className = "rail-pop-hint";
        hint.textContent = "空收纳器";
        el.insertBefore(hint, add);
    }

    document.body.appendChild(el);
    wireContainer(el, group.id, true);

    const placement = computePopoverPlacement(
        anchor.getBoundingClientRect(),
        el.getBoundingClientRect(),
        window.innerWidth,
        window.innerHeight,
    );
    el.style.left = `${placement.left}px`;
    el.style.top = `${placement.top}px`;
    // 翻到左边时,圆角方向也要跟着翻 (否则圆角跑到衔接处 )
    el.classList.toggle("flip", placement.flip);

    popover = el;
    popoverFor = group.id;
}

/** 造一个按钮（图标四级兜底）+ 把事件一起挂上 */
function makeBtn(item: CmdItem, group?: CmdItem): HTMLButtonElement {
    const b = document.createElement("button");
    b.className = "cmd-btn";
    b.dataset.id = item.id;
    if (item.type === "group") b.classList.add("group");

    const name = displayName(item);
    const icon = item.icon?.trim() ?? "";
    const src = iconSource(item);

    if (src) {
        const img = document.createElement("img");
        img.className = "cmd-ico";
        img.src = src;
        // alt 留空:图片加载不出来时不要蹦出一行文字(踩过 )
        img.alt = "";
        img.addEventListener("error", () => {
            const who = item.label || item.command || "?";
            log.error(
                `图标加载失败:${who}\n` +
                `  src = ${img.src.slice(0, 120)}\n` +
                `  (宿主没给出 data 兜底?看输出的 iconForWeb 日志 )`,
            );
        });
        b.appendChild(img);
    } else if (icon && !isCodicon(icon)) {
        // emoji / 任意字符
        b.textContent = icon;
    } else if (icon) {
        // codicon 名
        const i = document.createElement("i");
        i.className = `codicon codicon-${icon}`;
        b.appendChild(i);
    } else {
        // 文字兜底(规则由用户明确 )
        b.classList.add("text");
        const fb = textFallback(name);
        b.textContent = fb.text;
        if (fb.size) b.classList.add(fb.size);
    }

    // 悬停提示:说明 + 命令(让人一眼知道会注入什么 )
    const parts: string[] = [name];
    if (item.hint) parts.push(item.hint);
    if (item.type === "group") {
        parts.push(`收纳器:点开有 ${(item.children ?? []).length} 个按钮`);
    } else if (item.command) {
        const n = (item.fields ?? []).length;
        parts.push(`注入 /${item.command}${n ? `(需要填 ${n} 个参数)` : ""}`);
    }
    if (group) parts.push(`属于「${displayName(group)}」`);
    if (group?.lockCommand && group.command) {
        parts.push(`命令被收纳器锁死:/${group.command}`);
    }
    parts.push("右键:删除 / 编辑");
    b.title = parts.join("\n");

    wireClick(b, item);
    wireMenu(b, item);
    wireDrag(b, item, group?.id ?? "");
    return b;
}

/** 挂点击(顶层收纳=展开 其余=执行 )*/
function wireClick(btn: HTMLButtonElement, item: CmdItem): void {
    btn.addEventListener("click", () => {
        // 拖拽结束后的那一次 click 要忽略
        if (consumeJustDragged()) return;
        if (item.type === "group") {
            openPopover(item, btn);
            return;
        }
        // 扁平消息：宿主类型定义是 { kind, id }，不要再套 payload
        log.info(`点击自由按钮:${item.label || item.command || item.id}`);
        post({ kind: "commandRun", id: item.id });
        closePopover();
    });
}

/** 挂右键菜单(顶层 / 子按钮一样 )*/
function wireMenu(btn: HTMLButtonElement, item: CmdItem): void {
    btn.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        showContextMenu(e, [
            {
                label: item.type === "group" ? "编辑收纳器..." : "编辑按钮...",
                onClick: () => post({ kind: "commandEdit", id: item.id }),
            },
            {
                label: "删除...",
                danger: true,
                onClick: () => post({ kind: "commandDelete", id: item.id }),
            },
        ]);
    });
}

function render(): void {
    if (!railEl) return;
    // B34:重绘后要[恢复]之前打开的弹层（拖拽触发宿主 push → setRailCommands → render）
    const reopen = popoverFor;
    closePopover();
    railEl.textContent = "";

    for (const item of items) {
        railEl.appendChild(makeBtn(item));
    }

    // 列表最后一项永远是「＋」(用户定的 )
    const add = document.createElement("button");
    add.className = "cmd-btn add";
    add.textContent = "＋";
    add.title = "新建一个自由按钮(先起名字 命令后面再补 )";
    add.addEventListener("click", () => void addByPrompt());
    railEl.appendChild(add);

    // 恢复弹层(找新的那个按钮当锚点 )
    if (reopen) {
        const g = items.find((x) => x.id === reopen);
        const anchor = railEl.querySelector<HTMLButtonElement>(`[data-id="${reopen}"]`);
        if (g && g.type === "group" && anchor) openPopover(g, anchor);
    }
}

/** 点「＋」→ 让宿主弹输入框 */
function addByPrompt(): void {
    post({ kind: "commandNew" });
}

export function renderRail(): void {
    render();
}

/** 宿主推来整份按钮列表（不走自己的 window message 监听，统一由 apply 分发） */
export function getRailCommands(): CmdItem[] {
    return items;
}

export function setRailCommands(list: CmdItem[]): void {
    items = Array.isArray(list) ? list : [];
    render();
    window.dispatchEvent(new Event("pi-rail-commands-changed"));
}

/** 弹层的三个关闭时机：点外面 / Esc / 滚动或缩放 */
export function setupPopoverDismissal(): void {
    document.addEventListener("click", (e) => {
        if (!popover) return;
        const t = e.target;
        if (t instanceof HTMLElement && (popover.contains(t) || t.closest(".cmd-btn.group"))) {
            return;
        }
        closePopover();
    });
    document.addEventListener("keydown", (e) => {
        if (e.key !== "Escape" || !popover) return;
        closePopover();
        e.preventDefault();
    });
    window.addEventListener("scroll", closePopover, true);
    window.addEventListener("resize", closePopover);
}
