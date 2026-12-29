/**
 * 代码侧配置默认值（VS Code 设置默认留空时，设置面板显示与运行时都回退到这里）
 */
import { ruleDefaultStrings } from "./rule-config.js";
import { RULE_CONFIGS } from "./rule-configs.js";

export const CONFIG_CODE_DEFAULTS: Record<string, unknown> = {};
for (const [key, schema] of Object.entries(RULE_CONFIGS)) {
    CONFIG_CODE_DEFAULTS[key] = ruleDefaultStrings(schema);
}

/** 取某配置项的代码默认值；数组返回副本避免被调用方改动 */
export function codeDefaultFor(key: string): unknown | undefined {
    const value = CONFIG_CODE_DEFAULTS[key];
    return Array.isArray(value) ? [...value] : value;
}

export function hasCodeDefault(key: string): boolean {
    return Object.prototype.hasOwnProperty.call(CONFIG_CODE_DEFAULTS, key);
}
