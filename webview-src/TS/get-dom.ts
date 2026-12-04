import { createLogger } from "./log.js";
const log = createLogger("chat/dom")

/** 一定有的El */
export function needEl(id: string): HTMLElement {
    const el = document.getElementById(id);
    if (el) return el;
    log.error(`找不到 DOM 元素 #${id} - HTML 与 TS 不一致?`)
    return document.createElement("div"); // 占位:后续 addEventListener 不会崩
}