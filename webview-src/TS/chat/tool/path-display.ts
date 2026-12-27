/**
 * path-display - read/write/edit 的路径摘要行（展示优化器只影响显示）
 */
import { optimizeDisplayPath } from "../../display-optimizer.js";
import { ui } from "../state.js";
import { setToolMeta } from "./dom-helpers.js";

/** 设置 dataset.path（语言识别/结果渲染用原始路径），摘要行显示优化后的路径 + 可选后缀 */
export function setFilePathMeta(bubble: HTMLElement, path: string, suffix?: string, separator = " · "): void {
    bubble.dataset.path = path;
    let meta = "📄 " + optimizeDisplayPath(path, ui.cwd);
    if (suffix) meta += separator + suffix;
    setToolMeta(bubble, meta);
    // 参数区不显示任何东西(路径已在摘要行)
    const call = bubble.querySelector(".tool-call") as HTMLElement | null;
    if (call) call.hidden = true;
}
