/**
 * font-rules - 字号规则配置（有限对象：main/input/notice/settings/tool/code）
 *
 * 数值含义：main 相对 VS Code 字号增减 px；其它对象相对主字号增减 px。
 * 规则配置在 VS Code 设置里默认留空，由代码默认层补上当前默认值。
 */
import type { RuleConfigSchema, RuleObjectOption } from "./rule-config.js";
import { parseRuleConfig, withRuleValue } from "./rule-config.js";

export const FONT_RULE_CONFIG_KEY = "pi-bridge.font.rules";

export const FONT_OBJECTS: readonly RuleObjectOption[] = [
    { id: "main", label: "主字号", description: "相对 VS Code 字号增减 px；所有页面正文/气泡默认基准" },
    { id: "input", label: "输入框", description: "相对主字号增减 px" },
    { id: "notice", label: "通知列表", description: "相对主字号增减 px" },
    { id: "settings", label: "设置面板", description: "设置面板标题/标签/描述字号，相对主字号增减 px" },
    { id: "tool", label: "工具块", description: "工具块字号，相对主字号增减 px" },
    { id: "code", label: "代码块", description: "正文 Markdown 代码块字号，相对主字号增减 px" },
];

/** 代码默认层（对应当前用户配置同步后的默认值） */
export const DEFAULT_FONT_RULES = [
    "main:1",
    "input:2",
    "notice:-1",
    "settings:3",
    "tool:1",
    "code:3",
] as const;

export const FONT_RULE_SCHEMA: RuleConfigSchema = {
    options: FONT_OBJECTS,
    value: { kind: "number", min: -20, max: 40, step: 1 },
    baseDefault: 0,
    codeDefaults: DEFAULT_FONT_RULES,
};

export interface FontRulesResult {
    values: Record<string, number>;
    bad: string[];
}

export function parseFontRules(rules: unknown): FontRulesResult {
    const parsed = parseRuleConfig(rules, FONT_RULE_SCHEMA);
    const values: Record<string, number> = {};
    for (const o of FONT_OBJECTS) {
        const v = parsed.values[o.id];
        values[o.id] = typeof v === "number" && Number.isFinite(v) ? v : 0;
    }
    return { values, bad: parsed.bad };
}

/** 字体 CSS 变量：主字号基于 VS Code 字号；其它分项基于主字号 */
export function fontCssVars(rules: unknown): { vars: Record<string, string>; bad: string[] } {
    const { values, bad } = parseFontRules(rules);
    const delta = (key: string): number => {
        const v = values[key];
        return typeof v === "number" && Number.isFinite(v) ? v : 0;
    };
    const addPx = (base: string, d: number): string =>
        d === 0 ? base : `calc(${base} ${d > 0 ? "+" : "-"} ${Math.abs(d)}px)`;
    const vars: Record<string, string> = {};
    vars["--pi-font-base"] = addPx("var(--vscode-font-size, 13px)", delta("main"));
    vars["--pi-input-font-size"] = addPx("var(--pi-font-base)", delta("input"));
    vars["--pi-notice-font-size"] = addPx("var(--pi-font-base)", delta("notice"));
    vars["--pi-settings-font"] = addPx("var(--pi-font-base)", delta("settings"));
    vars["--pi-tool-font-size"] = addPx("var(--pi-font-base)", delta("tool"));
    vars["--pi-md-code-font-size"] = addPx("var(--pi-font-base)", delta("code"));
    return { vars, bad };
}

export function fontMainDelta(rules: unknown): number {
    const v = parseFontRules(rules).values["main"];
    return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

export function setFontRuleValue(rules: unknown, id: string, value: number): string[] {
    return withRuleValue(rules, FONT_RULE_SCHEMA, id, value);
}

