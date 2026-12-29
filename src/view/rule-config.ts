/**
 * rule-config - 通用“有限对象规则配置”解析/合并/序列化（纯函数）
 *
 * 模型：一组有限对象（每个对象 id 唯一）→ 各自一个值（数字或单键字符）。
 * 生效优先级：用户配置层 > 代码默认层 > 内置兜底层（baseDefault）。
 * 配置格式：字符串数组，每项 `对象id:值`；空/缺省时使用代码默认层。
 * 非法项/未知对象放进 bad，不污染有效值；同对象重复配置后者覆盖前者。
 */
export interface RuleObjectOption {
    /** 英文唯一标识（也是配置里写入的对象名） */
    id: string;
    /** 中文显示名（多语言变量为 zh 时使用） */
    label: string;
    /** 中文说明（多语言变量为 zh 时作为 title） */
    description?: string;
    /** 英文模式下显示的标签（不填时显示 id；自由按钮用其用户配置名） */
    displayLabel?: string;
    /** 数值单位的显示/拼装元数据（如 px / % / vh） */
    unit?: string;
    /** 覆盖全局数值范围（可选） */
    min?: number;
    max?: number;
}

/** 规则对象显示语言：现在局部固定英文；未来可上抬为全局多语言配置 */
export type RuleLabelLang = "en" | "zh";
export const RULE_LABEL_LANG: RuleLabelLang = "en";

export function ruleObjectDisplayLabel(o: RuleObjectOption): string {
    return RULE_LABEL_LANG === "zh" ? o.label : (o.displayLabel ?? o.id);
}

export function ruleObjectDisplayTitle(o: RuleObjectOption): string | undefined {
    return RULE_LABEL_LANG === "zh" ? o.description : undefined;
}

export interface RuleNumberValueSpec {
    kind: "number";
    min: number;
    max?: number;
    step?: number;
}

export interface RuleKeyValueSpec {
    kind: "key";
}

export interface RuleCssValueSpec {
    kind: "css";
}

export interface RuleColorValueSpec {
    kind: "color";
}

export type RuleValueSpec = RuleNumberValueSpec | RuleKeyValueSpec | RuleCssValueSpec | RuleColorValueSpec;
export type RuleValue = number | string;

export interface RuleConfigSchema {
    options: readonly RuleObjectOption[];
    value: RuleValueSpec;
    baseDefault: RuleValue;
    codeDefaults: readonly string[];
}

export interface RuleConfigParseResult {
    /** 用户配置层（仅用户显式写出且合法的项） */
    configured: Record<string, RuleValue>;
    /** 代码默认层（schema.codeDefaults 解析结果） */
    code: Record<string, RuleValue>;
    /** 每个对象最终生效值：configured ?? code ?? baseDefault */
    values: Record<string, RuleValue>;
    /** 用户配置里看不懂的原始规则 */
    bad: string[];
}

const NUMBER_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

/** 单键值：去空白后必须恰好一个字符，字母转小写；非法返回 null */
export function normalizeRuleKeyValue(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const t = value.trim();
    if (t.length !== 1) return null;
    return t.toLowerCase();
}

export function ruleValueToText(value: RuleValue): string {
    return typeof value === "number" ? String(value) : value;
}

function parseValue(raw: string, spec: RuleValueSpec, option: RuleObjectOption): RuleValue | null {
    if (spec.kind === "key") return normalizeRuleKeyValue(raw);
    if (spec.kind === "css") {
        const t = raw.trim();
        return t ? t : null;
    }
    if (spec.kind === "color") return raw.trim();
    if (!NUMBER_RE.test(raw)) return null;
    const n = Number(raw);
    if (!Number.isFinite(n)) return null;
    const min = option.min ?? spec.min;
    const max = option.max ?? spec.max;
    if (n < min) return null;
    if (max !== undefined && n > max) return null;
    return n;
}

function parseOne(
    raw: unknown,
    schema: RuleConfigSchema,
    canonicalIds: ReadonlyMap<string, RuleObjectOption>,
): { key: string; value: RuleValue } | { bad: string } | null {
    if (typeof raw !== "string") return null;
    const t = raw.trim();
    if (!t) return null;
    const idx = t.indexOf(":");
    if (idx <= 0) return { bad: t };
    const rawKey = t.slice(0, idx).trim();
    const rawValue = t.slice(idx + 1).trim();
    const option = canonicalIds.get(rawKey.toLowerCase());
    if (!option) return { bad: t };
    const value = parseValue(rawValue, schema.value, option);
    if (value === null) return { bad: t };
    return { key: option.id, value };
}

function parseLayer(
    rules: readonly unknown[],
    schema: RuleConfigSchema,
    canonicalIds: ReadonlyMap<string, RuleObjectOption>,
): { map: Record<string, RuleValue>; bad: string[] } {
    const map: Record<string, RuleValue> = {};
    const bad: string[] = [];
    for (const raw of rules) {
        const parsed = parseOne(raw, schema, canonicalIds);
        if (!parsed) continue;
        if ("bad" in parsed) {
            bad.push(parsed.bad);
            continue;
        }
        map[parsed.key] = parsed.value;
    }
    return { map, bad };
}

/** 解析规则配置：用户配置层覆盖代码默认层，再覆盖内置兜底 */
export function parseRuleConfig(rules: unknown, schema: RuleConfigSchema): RuleConfigParseResult {
    const canonicalIds = new Map(schema.options.map((o) => [o.id.toLowerCase(), o]));
    const codeLayer = parseLayer(schema.codeDefaults, schema, canonicalIds);
    const userLayer = Array.isArray(rules)
        ? parseLayer(rules, schema, canonicalIds)
        : { map: {}, bad: [] };
    const values: Record<string, RuleValue> = {};
    for (const o of schema.options) {
        values[o.id] = userLayer.map[o.id] ?? codeLayer.map[o.id] ?? schema.baseDefault;
    }
    return { configured: userLayer.map, code: codeLayer.map, values, bad: userLayer.bad };
}

/** 把已有规则里的某个对象改为新值后，序列化回字符串数组（保留其它配置项） */
export function withRuleValue(
    rules: unknown,
    schema: RuleConfigSchema,
    id: string,
    value: RuleValue,
): string[] {
    const parsed = parseRuleConfig(rules, schema);
    const next: Record<string, RuleValue> = { ...parsed.configured, [id]: value };
    const out: string[] = [];
    for (const o of schema.options) {
        if (Object.prototype.hasOwnProperty.call(next, o.id)) {
            out.push(`${o.id}:${ruleValueToText(next[o.id])}`);
        }
    }
    return out;
}

/** 取某配置项的代码默认规则数组（副本） */
export function ruleDefaultStrings(schema: RuleConfigSchema): string[] {
    return [...schema.codeDefaults];
}
