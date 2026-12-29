/**
 * shortcut-config - 聊天区单键快捷键配置（纯规则，可单测）
 *
 * 单一配置项 pi-bridge.shortcuts.rules（字符串数组 `对象:单键`）；
 * 默认值在代码默认层（DEFAULT_SHORTCUT_RULES），VS Code 设置默认留空。
 * 每个值只接受单个字符，字母统一小写；重复对象后者覆盖，非法值进 bad。
 */
import type { ChatShortcutConfig } from "../../pub-type/backend-chat-msg/shortcuts.js";
import type { RuleConfigSchema, RuleObjectOption } from "../view/rule-config.js";
import { normalizeRuleKeyValue, parseRuleConfig } from "../view/rule-config.js";

export const SHORTCUT_RULE_CONFIG_KEY = "pi-bridge.shortcuts.rules";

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

export const SHORTCUT_OBJECTS: readonly RuleObjectOption[] = [
    { id: "sessions", label: "会话管理", description: "打开会话面板" },
    { id: "settings", label: "设置面板", description: "打开设置面板" },
    { id: "skills", label: "技能面板", description: "打开技能面板" },
    { id: "tours", label: "剧本面板", description: "打开剧本面板" },
    { id: "noticeboard", label: "通知板", description: "展开/收起通知板" },
    { id: "fontIncrease", label: "增大字号", description: "主字号 +1" },
    { id: "fontDecrease", label: "减小字号", description: "主字号 -1" },
    { id: "editInput", label: "编辑输入框", description: "用虚拟文件编辑输入框" },
];

export const DEFAULT_SHORTCUT_RULES = [
    "sessions:s",
    "settings:,",
    "skills:k",
    "tours:t",
    "noticeboard:n",
    "fontIncrease:+",
    "fontDecrease:-",
    "editInput:e",
] as const;

export const SHORTCUT_RULE_SCHEMA: RuleConfigSchema = {
    options: SHORTCUT_OBJECTS,
    value: { kind: "key" },
    baseDefault: "",
    codeDefaults: DEFAULT_SHORTCUT_RULES,
};

/** 只接受单个非空白字符；字母转小写；非法回退 fallback */
export function normalizeSingleKey(value: unknown, fallback: string): string {
    return normalizeRuleKeyValue(value) ?? fallback;
}

export interface ChatShortcutRulesResult {
    config: ChatShortcutConfig;
    bad: string[];
}

/** 解析快捷键规则数组为完整配置（代码默认层补齐未配置的对象） */
export function parseChatShortcutRules(rules: unknown): ChatShortcutRulesResult {
    const parsed = parseRuleConfig(rules, SHORTCUT_RULE_SCHEMA);
    const keyOf = (id: keyof ChatShortcutConfig): string => {
        const v = parsed.values[id];
        return typeof v === "string" && v.length === 1 ? v : DEFAULT_CHAT_SHORTCUTS[id];
    };
    return {
        config: {
            sessions: keyOf("sessions"),
            settings: keyOf("settings"),
            skills: keyOf("skills"),
            tours: keyOf("tours"),
            noticeboard: keyOf("noticeboard"),
            fontIncrease: keyOf("fontIncrease"),
            fontDecrease: keyOf("fontDecrease"),
            editInput: keyOf("editInput"),
        },
        bad: parsed.bad,
    };
}

/** 从设置读取器构造完整快捷键配置（读取单一 rules 配置） */
export function readChatShortcutConfig(
    get: (key: typeof SHORTCUT_RULE_CONFIG_KEY) => unknown,
): ChatShortcutConfig {
    return parseChatShortcutRules(get(SHORTCUT_RULE_CONFIG_KEY)).config;
}

export const MAIN_FONT_MIN = -20;
export const MAIN_FONT_MAX = 40;

/** 主字号增减（pi-bridge.font.rules 中 main 范围 -20..40，步长 1） */
export function adjustMainFont(current: number, delta: number): number {
    const base = typeof current === "number" && Number.isFinite(current) ? current : 0;
    const step = delta < 0 ? -1 : 1;
    return Math.max(MAIN_FONT_MIN, Math.min(MAIN_FONT_MAX, base + step));
}

/** 给按钮悬停提示追加当前快捷键（如「会话管理（快捷键 s）」） */
export function withShortcutHint(base: string, key: string): string {
    return key ? `${base}（快捷键 ${key}）` : base;
}
