/**
 * input/clipboard.ts - 正文选区复制补偿
 *
 * [复制 bug 的时序]日志实测:
 *   keydown(ctrl+c) → 同一毫秒内 VS Code 的 webview 宿主脚本把焦点还给 textarea
 *   → 焦点一移,正文选区就没了 → 等 copy 事件跑起来时 getSelection() 已经空了
 * 所以在 keydown 那一刻把选区文本拍下来,到 copy 时用快照。
 */
import { createLogger } from "../../log.js";

const log = createLogger("chat/input");

export function setupClipboardCopy(inputEl: HTMLTextAreaElement): void {
    let pendingCopy = "";
    document.addEventListener(
        "keydown",
        (e) => {
            if (!((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c")) return;
            // 焦点本来就在输入框:那是复制输入框自己的内容,交给浏览器
            if (document.activeElement === inputEl) {
                pendingCopy = "";
                return;
            }
            pendingCopy = document.getSelection()?.toString() ?? "";
            log.debug(`[copy] keydown 拍快照 长度=${pendingCopy.length}`);
        },
        true,
    );

    document.addEventListener("copy", (e) => {
        log.debug(
            `[copy] copy 事件 快照=${pendingCopy.length} 当前选区=${document.getSelection()?.toString().length ?? 0}`,
        );
        if (!pendingCopy) return;
        e.clipboardData?.setData("text/plain", pendingCopy);
        e.preventDefault();
        pendingCopy = "";
    });
}
