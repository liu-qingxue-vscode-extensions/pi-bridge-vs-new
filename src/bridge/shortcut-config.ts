/**
 * shortcut-config - 聊天区单键快捷键配置（纯规则，可单测）
 *
 * 单一配置项 pi-bridge.shortcuts.rules（字符串数组 `对象:单键`）；
 * 默认值在代码默认层（DEFAULT_SHORTCUT_RULES），VS Code 设置默认留空。
 * 除内置 8 个动作外，已配置的自由按钮（commands.buttons 中的非收纳器按钮）也作为动态对象加入。
 */
import type { ChatShortcutConfig } from "../../pub-type/backend-chat-msg/shortcuts.js";
import type { RuleConfigSchema, RuleObjectOption } from "../view/rule-config.js";
import { normalizeRuleKeyValue, parseRuleConfig } from "../view/rule-config.js";

export const SHORTCUT_RULE_CONFIG_KEY = "pi-bridge.shortcuts.rules";
export const COMMANDS_BUTTONS_CONFIG_KEY = "pi-bridge.commands.buttons";

export const DEFAULT_CHAT_SHORTCUTS: ChatShortcutConfig = {
    sessions: "s",
    settings: ",",
    skills: "k",
    tours: "t",
    noticeboard: "n",
    fontIncrease: "+",
    fontDecrease: "-",
    editInput: "e",
    freeButtons: {},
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

export interface ShortcutFreeButton {
    id: string;
    label: string;
    hint: string;
    command: string;
}

/** 自由按钮的对象标识：用 cmd.<按钮id> 避免与内置动作冲突，且不含规则分隔符 */
export function freeButtonShortcutId(buttonId: string): string {
    return `cmd.${buttonId}`;
}

/** 把 commands.buttons 配置拍平成可执行按钮（递归进 children，跳过收纳器本身） */
export function flattenConfiguredButtons(raw: unknown): ShortcutFreeButton[] {
    const out: ShortcutFreeButton[] = [];
    const visited = new Set<string>();
    const visit = (items: unknown): void => {
        if (!Array.isArray(items)) return;
        for (const item of items) {
            if (!item || typeof item !== "object") continue;
            const rec = item as {
                id?: unknown;
                label?: unknown;
                type?: unknown;
                hint?: unknown;
                command?: unknown;
                children?: unknown;
            };
            if (rec.type !== "group" && typeof rec.id === "string" && rec.id) {
                if (!visited.has(rec.id)) {
                    visited.add(rec.id);
                    out.push({
                        id: rec.id,
                        label: typeof rec.label === "string" && rec.label ? rec.label : rec.id,
                        hint: typeof rec.hint === "string" ? rec.hint : "",
                        command: typeof rec.command === "string" ? rec.command : "",
                    });
                }
            }
            visit(rec.children);
        }
    };
    visit(raw);
    return out;
}

/** 生成快捷键规则 schema：内置动作 + 已配置自由按钮 */
export function shortcutRuleSchemaFor(buttons: readonly ShortcutFreeButton[] = []): RuleConfigSchema {
    const options: RuleObjectOption[] = [...SHORTCUT_OBJECTS];
    const seen = new Set<string>(SHORTCUT_OBJECTS.map((o) => o.id));
    for (const b of buttons) {
        const id = freeButtonShortcutId(b.id);
        if (seen.has(id)) continue;
        seen.add(id);
        const descParts: string[] = [];
        if (b.hint) descParts.push(b.hint);
        if (b.command) descParts.push(`自由按钮：/${b.command}`);
        options.push({
            id,
            label: b.label,
            displayLabel: b.label,
            description: descParts.join("；") || "自由按钮",
        });
    }
    return {
        options,
        value: { kind: "key" },
        baseDefault: "",
        codeDefaults: DEFAULT_SHORTCUT_RULES,
    };
}

export const SHORTCUT_RULE_SCHEMA: RuleConfigSchema = shortcutRuleSchemaFor([]);

/** 只接受单个非空白字符；字母转小写；非法回退 fallback */
export function normalizeSingleKey(value: unknown, fallback: string): string {
    return normalizeRuleKeyValue(value) ?? fallback;
}

export interface ChatShortcutRulesResult {
    config: ChatShortcutConfig;
    bad: string[];
}

type BuiltinShortcutKey =
    | "sessions"
    | "settings"
    | "skills"
    | "tours"
    | "noticeboard"
    | "fontIncrease"
    | "fontDecrease"
    | "editInput";

/** 解析快捷键规则数组为完整配置（代码默认层补齐内置动作，自由按钮来自同一份规则） */
export function parseChatShortcutRules(
    rules: unknown,
    buttons: readonly ShortcutFreeButton[] = [],
): ChatShortcutRulesResult {
    const schema = buttons.length > 0 ? shortcutRuleSchemaFor(buttons) : SHORTCUT_RULE_SCHEMA;
    const parsed = parseRuleConfig(rules, schema);
    const keyOf = (id: BuiltinShortcutKey): string => {
        const v = parsed.values[id];
        return typeof v === "string" && v.length === 1 ? v : DEFAULT_CHAT_SHORTCUTS[id];
    };
    const freeButtons: Record<string, string> = {};
    for (const b of buttons) {
        const v = parsed.values[freeButtonShortcutId(b.id)];
        if (typeof v === "string" && v.length === 1) freeButtons[b.id] = v;
    }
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
            freeButtons,
        },
        bad: parsed.bad,
    };
}

/** 从设置读取器构造完整快捷键配置（同时读快捷键规则与已配置自由按钮） */
export function readChatShortcutConfig(
    get: (key: typeof SHORTCUT_RULE_CONFIG_KEY | typeof COMMANDS_BUTTONS_CONFIG_KEY) => unknown,
): ChatShortcutConfig {
    const buttons = flattenConfiguredButtons(get(COMMANDS_BUTTONS_CONFIG_KEY));
    return parseChatShortcutRules(get(SHORTCUT_RULE_CONFIG_KEY), buttons).config;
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
