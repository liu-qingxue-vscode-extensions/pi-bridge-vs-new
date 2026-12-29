/**
 * rule-configs - 规则配置键 → schema 的注册表（代码默认值也从这里来）
 */
import type { RuleConfigSchema } from "./rule-config.js";
import { FONT_RULE_SCHEMA, FONT_RULE_CONFIG_KEY } from "./font-rules.js";
import { GAP_RULE_SCHEMA, GAP_RULE_CONFIG_KEY } from "./gap-rules.js";
import {
    SHORTCUT_RULE_SCHEMA,
    SHORTCUT_RULE_CONFIG_KEY,
    shortcutRuleSchemaFor,
    type ShortcutFreeButton,
} from "../bridge/shortcut-config.js";
import {
    WIDTH_RULE_CONFIG_KEY,
    WIDTH_RULE_SCHEMA,
    HEIGHT_RULE_CONFIG_KEY,
    HEIGHT_RULE_SCHEMA,
    SPACING_RULE_CONFIG_KEY,
    SPACING_RULE_SCHEMA,
    RADIUS_RULE_CONFIG_KEY,
    RADIUS_RULE_SCHEMA,
    PADDING_RULE_CONFIG_KEY,
    PADDING_RULE_SCHEMA,
    COLOR_RULE_CONFIG_KEY,
    COLOR_RULE_SCHEMA,
} from "./style-rules.js";

export const RULE_CONFIGS: Record<string, RuleConfigSchema> = {
    [GAP_RULE_CONFIG_KEY]: GAP_RULE_SCHEMA,
    [FONT_RULE_CONFIG_KEY]: FONT_RULE_SCHEMA,
    [SHORTCUT_RULE_CONFIG_KEY]: SHORTCUT_RULE_SCHEMA,
    [WIDTH_RULE_CONFIG_KEY]: WIDTH_RULE_SCHEMA,
    [HEIGHT_RULE_CONFIG_KEY]: HEIGHT_RULE_SCHEMA,
    [SPACING_RULE_CONFIG_KEY]: SPACING_RULE_SCHEMA,
    [RADIUS_RULE_CONFIG_KEY]: RADIUS_RULE_SCHEMA,
    [PADDING_RULE_CONFIG_KEY]: PADDING_RULE_SCHEMA,
    [COLOR_RULE_CONFIG_KEY]: COLOR_RULE_SCHEMA,
};

export function ruleSchemaFor(
    key: string,
    shortcutButtons?: readonly ShortcutFreeButton[],
): RuleConfigSchema | undefined {
    if (key === SHORTCUT_RULE_CONFIG_KEY && shortcutButtons) {
        return shortcutRuleSchemaFor(shortcutButtons);
    }
    return RULE_CONFIGS[key];
}
