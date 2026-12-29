/** 读取某个面板对应的单键快捷键（来自 pi-bridge.shortcuts.*） */
import { vsSettings } from "../vs-settings.js";
import { readChatShortcutConfig } from "../bridge/shortcut-config.js";
import type { ChatShortcutConfig } from "../../pub-type/backend-chat-msg/shortcuts.js";

export function panelShortcutKey(field: Exclude<keyof ChatShortcutConfig, "freeButtons">): string {
    return readChatShortcutConfig((key) => vsSettings.get(key))[field];
}
