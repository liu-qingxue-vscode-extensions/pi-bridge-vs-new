/**
 * cmdrail/drag.ts - 自由按钮拖拽重排（同容器重排）
 *
 * [全局拖拽状态]dragstart 在被拖按钮上，dragover/drop 在容器上，需要共享当前拖什么。
 * [中点快照]让开动画用 transform，而 getBoundingClientRect 会反映 transform；
 *   所以 dragstart 时快照同级其它按钮的中点，之后不重算。
 */
import { createLogger } from "../../log.js";
import { post } from "../../post.js";
import { findSlot, resolveDropTarget } from "./rules.js";
import type { CmdItem } from "../../../../pub-type/backend-chat-msg/index.js";

const log = createLogger("chat/cmdrail");

interface DragState {
    id: string;
    parentId: string;
    el: HTMLElement;
    others: { el: HTMLElement; mid: number }[];
    horizontal: boolean;
    slot: number;
}

let drag: DragState | null = null;
/** 探针:第一条日志能出现就说明 webview 支持 HTML5 拖拽(B34 )*/
let dragProbeLogged = false;
/** 刚刚拖过：drop 后浏览器会再补一个 click，用它吃掉那一次 */
let justDragged = false;

export function isJustDragged(): boolean {
    return justDragged;
}

export function markJustDragged(): void {
    justDragged = true;
}

export function scheduleJustDraggedReset(): void {
    justDragged = true;
    setTimeout(() => {
        justDragged = false;
    }, 0);
}

export function consumeJustDragged(): boolean {
    if (!justDragged) return false;
    justDragged = false;
    return true;
}

/** 清掉所有落点标记(只可能有一对 但全清最简单 )*/
function clearDropMarks(): void {
    document
        .querySelectorAll(".drop-before, .drop-after, .shift-up, .shift-down")
        .forEach((e) => e.classList.remove("drop-before", "drop-after", "shift-up", "shift-down"));
}

/**
 * 画出“空位”(B34 )
 * 插到 others[i] 之前 → others[i] 往后让、others[i-1] 往前让；
 * 末尾（i == length）→ 只让最后一个往前让。
 */
function paintSlot(): void {
    clearDropMarks();
    if (!drag) return;
    const { others, slot } = drag;
    const after = others[slot];
    const prev = others[slot - 1];
    if (after) after.el.classList.add("drop-before");
    if (prev && after) prev.el.classList.add("shift-up");
    if (!after && prev) prev.el.classList.add("drop-after");
}

/**
 * 给[容器]挂拖拽落点（挂容器而不是按钮：拖起来时鼠标正下方就是拖动源自己）
 */
export function wireContainer(el: HTMLElement, parentId: string, horizontal: boolean): void {
    el.addEventListener("dragover", (e) => {
        if (!drag || drag.parentId !== parentId) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";

        const pos = horizontal ? e.clientX : e.clientY;
        const slot = findSlot(drag.others, pos);
        if (slot === drag.slot) return;
        drag.slot = slot;
        paintSlot();
    });

    el.addEventListener("drop", (e) => {
        if (!drag || drag.parentId !== parentId) return;
        e.preventDefault();
        e.stopPropagation();

        const { others, slot } = drag;
        const ids = others.map((o) => o.el.dataset.id ?? "");
        const { targetId, before } = resolveDropTarget(ids, slot);
        const src = drag;

        clearDropMarks();
        drag = null;
        markJustDragged(); // 吃掉紧接着的那次 click

        if (!targetId) return; // 同级只剩自己 没得排
        log.info(`拖拽重排:${src.id} → ${before ? "前" : "后"}插到 ${targetId}`);
        post({ kind: "commandMove", id: src.id, targetId, before });
    });
}

/** 给按钮挂拖拽(B34 只负责“起拖 / 收拖”)*/
export function wireDrag(b: HTMLButtonElement, item: CmdItem, parentId: string): void {
    b.draggable = true;

    b.addEventListener("dragstart", (e) => {
        const horizontal = parentId !== "";
        const sibs = [...(b.parentElement?.children ?? [])] as HTMLElement[];
        const others = sibs
            .filter((x) => x.classList.contains("cmd-btn") && x !== b)
            .map((x) => {
                const r = x.getBoundingClientRect();
                return { el: x, mid: horizontal ? r.left + r.width / 2 : r.top + r.height / 2 };
            });
        drag = { id: item.id, parentId, el: b, others, horizontal, slot: -1 };

        b.classList.add("dragging");
        if (e.dataTransfer) {
            e.dataTransfer.setData("text/plain", item.id);
            e.dataTransfer.effectAllowed = "move";
            // 换成[缩小的拖拽图像]：必须在 dragstart 同步 append 后才能 setDragImage
            const ghost = b.cloneNode(true) as HTMLElement;
            ghost.className = "cmd-btn cmd-ghost";
            document.body.appendChild(ghost);
            const gr = ghost.getBoundingClientRect();
            e.dataTransfer.setDragImage(ghost, gr.width / 2, gr.height / 2);
            setTimeout(() => ghost.remove(), 0);
        }
        if (!dragProbeLogged) {
            dragProbeLogged = true;
            log.info("拖拽探针:dragstart 触发了 (webview 支持 HTML5 DnD )");
        }
    });

    b.addEventListener("dragend", () => {
        b.classList.remove("dragging");
        clearDropMarks();
        drag = null;
        // 没触发 drop(拖到空白处)也要吃掉随后的 click
        if (!isJustDragged()) {
            scheduleJustDraggedReset();
        }
    });
}
