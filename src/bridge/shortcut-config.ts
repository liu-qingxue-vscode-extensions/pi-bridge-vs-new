/**
 * shortcut-config - 聊天区单键快捷键配置（纯规则，可单测）
 *
 * 设置项存 VS Code 配置 pi-bridge.shortcuts.*；每项只接受单个字符，
 * 字母统一小写，非法值回退默认。
 */
import type { ChatShortcutConfig } from "../../pub-type/backend-chat-msg/shortcuts.js";

export type ChatShortcutSettingKey =
    | "pi-bridge.shortcuts.sessions"
    | "pi-bridge.shortcuts.settings"
    | "pi-bridge.shortcuts.skills"
    | "pi-bridge.shortcuts.tours"
    | "pi-bridge.shortcuts.noticeboard"
    | "pi-bridge.shortcuts.fontIncrease"
    | "pi-bridge.shortcuts.fontDecrease"
    | "pi-bridge.shortcuts.editInput";

export const DEFAULT_CHAT_SHORTCUTS: ChatShortcutConfig = {
    sessions: "s",
    settings: ",",
    skills: "k",
    tours: "t",
    noticeboard: "n",
    fontIncrease: "+",
    fontDecrease: "-",
    editInput: "e",
};

const SETTING_KEYS: Record<keyof ChatShortcutConfig, ChatShortcutSettingKey> = {
    sessions: "pi-bridge.shortcuts.sessions",
    settings: "pi-bridge.shortcuts.settings",
    skills: "pi-bridge.shortcuts.skills",
    tours: "pi-bridge.shortcuts.tours",
    noticeboard: "pi-bridge.shortcuts.noticeboard",
    fontIncrease: "pi-bridge.shortcuts.fontIncrease",
    fontDecrease: "pi-bridge.shortcuts.fontDecrease",
    editInput: "pi-bridge.shortcuts.editInput",
};

/** 只接受单个非空白字符；字母转小写；非法回退 fallback */
export function normalizeSingleKey(value: unknown, fallback: string): string {
    if (typeof value !== "string") return fallback;
    const trimmed = value.trim();
    if (trimmed.length !== 1) return fallback;
    return trimmed.toLowerCase();
}

/** 从设置读取器构造完整快捷键配置 */
export function readChatShortcutConfig(
    get: (key: ChatShortcutSettingKey) => unknown,
): ChatShortcutConfig {
    const out: ChatShortcutConfig = { ...DEFAULT_CHAT_SHORTCUTS };
    for (const field of Object.keys(SETTING_KEYS) as (keyof ChatShortcutConfig)[]) {
        out[field] = normalizeSingleKey(get(SETTING_KEYS[field]), DEFAULT_CHAT_SHORTCUTS[field]);
    }
    return out;
}

/** 保存时校验单个快捷键设置项；非快捷键键返回 null */
export function normalizeShortcutSetting(key: string, value: unknown): string | null {
    for (const field of Object.keys(SETTING_KEYS) as (keyof ChatShortcutConfig)[]) {
        if (SETTING_KEYS[field] === key) {
            return normalizeSingleKey(value, DEFAULT_CHAT_SHORTCUTS[field]);
        }
    }
    return null;
}

export const MAIN_FONT_MIN = -20;
export const MAIN_FONT_MAX = 40;

/** 主字号增减（pi-bridge.font.main 范围 -20..40，步长 1） */
export function adjustMainFont(current: number, delta: number): number {
    const base = typeof current === "number" && Number.isFinite(current) ? current : 0;
    const step = delta < 0 ? -1 : 1;
    return Math.max(MAIN_FONT_MIN, Math.min(MAIN_FONT_MAX, base + step));
}

/** 给按钮悬停提示追加当前快捷键（如「会话管理（快捷键 s）」） */
export function withShortcutHint(base: string, key: string): string {
    return key ? `${base}（快捷键 ${key}）` : base;
}
