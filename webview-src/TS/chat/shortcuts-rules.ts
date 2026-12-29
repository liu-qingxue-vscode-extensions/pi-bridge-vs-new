/**
 * shortcuts-rules - chat 快捷键纯规则（不碰 DOM，可单测）
 */
import type { ChatShortcutConfig } from "../../../pub-type/backend-chat-msg/shortcuts.js";
import { DEFAULT_CHAT_SHORTCUTS } from "../../../src/bridge/shortcut-config.js";
export type ChatShortcutAction =
    | "openSessions"
    | "openSettings"
    | "openSkills"
    | "openTours"
    | "toggleBoard"
    | "cycleBoardTab"
    | "fontIncrease"
    | "fontDecrease"
    | "editInput"
    | { kind: "runFreeButton"; id: string };

export interface ChatShortcutInput {
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    /** 当前焦点是否在输入框/可编辑区域 */
    editable: boolean;
    composing: boolean;
    boardOpen: boolean;
}

/** 按焦点上下文与按键返回动作；null = 不拦截 */
export function resolveChatShortcut(
    input: ChatShortcutInput,
    config: ChatShortcutConfig = DEFAULT_CHAT_SHORTCUTS,
): ChatShortcutAction | null {
    if (input.composing || input.editable) return null;
    if (input.ctrlKey || input.metaKey || input.altKey) return null;
    if (input.key === "Tab") return input.boardOpen ? "cycleBoardTab" : null;
    const pressed = input.key.toLowerCase();
    if (pressed === config.sessions) return "openSessions";
    if (pressed === config.settings) return "openSettings";
    if (pressed === config.skills) return "openSkills";
    if (pressed === config.tours) return "openTours";
    if (pressed === config.noticeboard) return "toggleBoard";
    if (pressed === config.fontIncrease.toLowerCase() || (config.fontIncrease === "+" && pressed === "=")) {
        return "fontIncrease";
    }
    if (pressed === config.fontDecrease.toLowerCase()) return "fontDecrease";
    if (pressed === config.editInput.toLowerCase()) return "editInput";
    for (const [id, key] of Object.entries(config.freeButtons ?? {})) {
        if (key && key.toLowerCase() === pressed) return { kind: "runFreeButton", id };
    }
    return null;
}
