/**
 * settings-rules-rules - 规则表格纯规则（可单测）
 * 对象唯一性、值校验（数字范围 / 单键 / CSS / 颜色）、互斥判定与序列化。
 */
import type { FieldView } from "../../pub-type/backend-setting-msg";
import { normalizeRuleKeyValue } from "../../src/view/rule-config.js";

export interface RuleTableRow {
    key: string;
    value: string;
    lastGood: string;
}

type FieldOption = NonNullable<FieldView["options"]>[number];

export function ruleOptionFor(f: FieldView, key: string): FieldOption | null {
    if (!key) return null;
    return (f.options ?? []).find((o) => o.value === key) ?? null;
}

export function ruleValueValid(raw: string, f: FieldView, option?: FieldOption | null): boolean {
    if (f.ruleValueKind === "key") return normalizeRuleKeyValue(raw) !== null;
    if (f.ruleValueKind === "css") return raw.trim().length > 0;
    if (f.ruleValueKind === "color") return !raw.includes("\n") && !raw.includes("\r");
    const t = raw.trim();
    if (!t) return false;
    const n = Number(t);
    if (!Number.isFinite(n)) return false;
    const min = option?.min ?? f.min;
    const max = option?.max ?? f.max;
    if (min !== null && n < min) return false;
    if (max !== null && n > max) return false;
    return true;
}

export function parseRuleTableRows(raw: unknown, f: FieldView): RuleTableRow[] {
    const list = Array.isArray(raw) ? raw : [];
    const rows: RuleTableRow[] = [];
    for (const item of list) {
        if (typeof item !== "string") continue;
        const t = item.trim();
        if (!t) continue;
        const idx = t.indexOf(":");
        if (idx > 0) {
            const key = t.slice(0, idx).trim();
            const rawValue = t.slice(idx + 1).trim();
            const option = ruleOptionFor(f, key);
            if (f.ruleValueKind === "key") {
                const normalized = normalizeRuleKeyValue(rawValue);
                rows.push({ key, value: normalized ?? rawValue, lastGood: normalized ?? "" });
            } else if (f.ruleValueKind === "color") {
                rows.push({ key, value: rawValue, lastGood: rawValue });
            } else {
                rows.push({
                    key,
                    value: rawValue,
                    lastGood: ruleValueValid(rawValue, f, option) ? rawValue : "",
                });
            }
        } else {
            rows.push({ key: t, value: "", lastGood: "" });
        }
    }
    return rows;
}

export function serializeRuleTableRows(rows: RuleTableRow[], f: FieldView): string[] {
    const out: string[] = [];
    for (const r of rows) {
        const key = r.key.trim();
        if (!key) continue;
        const option = ruleOptionFor(f, key);
        if (f.ruleValueKind === "color") {
            out.push(`${key}:${r.value.trim()}`);
            continue;
        }
        const raw = ruleValueValid(r.value, f, option) ? r.value : r.lastGood;
        if (!ruleValueValid(raw, f, option)) continue;
        if (f.ruleValueKind === "css") {
            out.push(`${key}:${raw.trim()}`);
            continue;
        }
        const text = f.ruleValueKind === "key" ? (normalizeRuleKeyValue(raw) ?? "") : String(Number(raw.trim()));
        if (!text) continue;
        out.push(`${key}:${text}`);
    }
    return out;
}

/** 该对象名是否可被当前行使用（其它行已占用则不可） */
export function canUseRuleKey(rows: RuleTableRow[], index: number, key: string): boolean {
    if (!key) return true;
    return !rows.some((r, j) => j !== index && r.key === key);
}

/** 下拉候选：排除其它行已经选过的对象 */
export function availableRuleOptions<T extends { value: string }>(
    rows: RuleTableRow[],
    index: number,
    options: readonly T[],
): T[] {
    return options.filter((o) => canUseRuleKey(rows, index, o.value));
}

/** 快捷键值是否已被其它行占用（单键互斥） */
export function keyUsedByOthers(rows: RuleTableRow[], index: number, key: string): boolean {
    const normalized = normalizeRuleKeyValue(key);
    if (!normalized) return false;
    return rows.some((r, j) => {
        if (j === index) return false;
        const other = normalizeRuleKeyValue(r.lastGood) ?? normalizeRuleKeyValue(r.value);
        return other === normalized;
    });
}
