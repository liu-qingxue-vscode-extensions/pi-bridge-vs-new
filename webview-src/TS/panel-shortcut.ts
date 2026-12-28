/**
 * panel-shortcut - 编辑器区面板内“再按同一个键关闭并回到聊天”的快捷键
 *
 * 焦点在面板且不在输入框/输入法组词时，命中对应键 → 请求宿主关闭面板并聚焦聊天。
 */
import { post } from "./post.js";
import { matchPanelCloseShortcut } from "./panel-shortcut-rules.js";
import { normalizeSingleKey } from "../../src/bridge/shortcut-config.js";

function isEditableFocus(): boolean {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement)) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function focusPanelContent(): void {
    window.focus();
    const body = document.body;
    if (!body) return;
    if (!body.hasAttribute("tabindex")) body.setAttribute("tabindex", "-1");
    body.style.outline = "none";
    body.focus({ preventScroll: true });
}

function isRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function setupPanelCloseShortcut(initialKey: string): void {
    let expected = normalizeSingleKey(initialKey, initialKey);
    window.addEventListener("message", (e) => {
        if (!isRecord(e.data)) return;
        const msg = e.data;
        if (msg.kind === "focusPanel") {
            focusPanelContent();
            return;
        }
        if (msg.kind === "panelShortcut") {
            const payload = isRecord(msg.payload) ? msg.payload : {};
            const key = normalizeSingleKey(payload.key, "");
            if (key) expected = key;
        }
    });
    requestAnimationFrame(focusPanelContent);
    document.addEventListener("keydown", (e) => {
        if (e.defaultPrevented || e.repeat) return;
        const hit = matchPanelCloseShortcut({
            key: e.key,
            expected,
            ctrlKey: e.ctrlKey,
            metaKey: e.metaKey,
            altKey: e.altKey,
            editable: isEditableFocus(),
            composing: e.isComposing,
        });
        if (!hit) return;
        e.preventDefault();
        post({ kind: "closePanel" });
    });
}
