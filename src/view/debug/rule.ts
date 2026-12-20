/**
 * 折叠规则 - 把连续的高频事件折叠成一行(只计数)
 *
 * 配置项: pi-bridge.debug.collapse (string[], 每项一条规则)
 * 语法:
 *   [type]             整类事件折叠(相邻的归为同一段)
 *   [type:path]        type 且路径能取到标量算命中
 *   [type:path=value]  type 且路径取到的值 === value 算命中
 *
 * 路径是点号字段路径, 如 assistantMessageEvent.type
 *
 * [相邻判定] 两条数据归为同一段, 当且仅当:
 *   ① 命中同一条规则
 *   ② 取出的值串相等 (无 value 时标签只含路径末段)
 *   → 标签: `${type}` 或 `${type} › ${leaf}=${got}`
 */
import { PiAllEvent, isPiType } from "../../types/pi-type.js";
import { vsSettings } from "../../vs-settings.js";
import { createVSLogger } from "../../logger.js";

const log = createVSLogger("debug-collapse-rule");

export interface CollapseRuleType {
    /** 事件类型(顶层字段必填) */
    type: string;
    child?: {
        /** 字段路径 (逐段的字段名) */
        childField: string[];
        /** 子字段的值要等于它; 不写 → 取得到标量就算命中(范围更宽) */
        value?: string;
    };
}

/** 字段路径是否合法: a / a.b / a.b.c */
function isFieldPath(p: string): boolean {
    return /^[A-Za-z_$][A-Za-z0-9_$]*(\.[A-Za-z_$][A-Za-z0-9_$]*)*$/.test(p);
}

/** 按 key 取对象字段(取不到就 undefined, 不抛错) */
function readField(obj: object, key: string): unknown {
    const d = Object.getOwnPropertyDescriptor(obj, key);
    return d ? d.value : undefined;
}

export class CollapseRule {
    private rules: CollapseRuleType[] = [];

    constructor() {
        this.refresh();
    }

    /** 这条数据该折叠吗? 该则返回折叠段标签 */
    check(payload: PiAllEvent): string | undefined {
        for (const rule of this.rules) {
            const label = this.checkOne(payload, rule);
            if (label !== undefined) return label; // 先匹配到的先生效
        }
        return undefined;
    }

    private checkOne(payload: PiAllEvent, rule: CollapseRuleType): string | undefined {
        if (payload.type !== rule.type) return undefined;
        // 只写了 type → 整个类折一段
        if (!rule.child) return rule.type;

        const got = this.deep(payload, rule.child.childField);
        if (got === undefined) return undefined;
        if (rule.child.value !== undefined && got !== rule.child.value) return undefined;

        // 标签用路径末段(短一点好读); at(-1) 而不是 pop —— 不能改动规则本身
        const leaf = rule.child.childField.at(-1) ?? "";
        return `${rule.type} › ${leaf}=${got}`;
    }

    /** 重新读取配置并解析(设置变化 / 重放历史前都要调) */
    refresh(): void {
        const raw = vsSettings.get("pi-bridge.debug.collapse");
        const out: CollapseRuleType[] = [];
        const seen = new Set<string>();
        for (const item of raw ?? []) {
            const rule = this.parseRule(item);
            if (!rule) {
                log.warn(`折叠规则解析失败(已忽略): ${item}`);
                continue;
            }
            const key = `${rule.type}|${rule.child?.childField.join(".") ?? ""}=${rule.child?.value ?? ""}`;
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(rule);
        }
        this.rules = out;
        log.debug(`折叠规则: ${out.length} 条`);
    }

    /** 把设置里的原始项解析成规则; 解析不了返回 undefined (严格解析) */
    private parseRule(raw: string): CollapseRuleType | undefined {
        const s = raw.trim();
        if (!s) return undefined;

        // 纯 type: 整类折叠
        if (isPiType(s)) return { type: s };

        const colon = s.indexOf(":");
        if (colon < 0) return undefined;
        const type = s.slice(0, colon).trim();
        const rest = s.slice(colon + 1).trim();
        if (!type || !rest) return undefined;
        if (!isPiType(type)) return undefined;

        const eq = rest.indexOf("=");
        // type:path — 路径取得到就算命中
        if (eq < 0) {
            if (!isFieldPath(rest)) return undefined;
            return { type, child: { childField: rest.split(".") } };
        }
        // type:path=value
        const path = rest.slice(0, eq).trim();
        const value = rest.slice(eq + 1).trim();
        if (!path || !value || !isFieldPath(path)) return undefined;
        return { type, child: { childField: path.split("."), value } };
    }

    /**
     * 取值: 按点号路径深入 payload
     * @returns 取到的标量值(字符串化); 取不到/不是标量 → undefined
     */
    private deep(payload: PiAllEvent, childField: readonly string[]): string | undefined {
        let cur: unknown = payload;
        for (const seg of childField) {
            if (cur === null || typeof cur !== "object") return undefined;
            cur = readField(cur, seg);
        }
        if (cur === undefined || cur === null || typeof cur === "object") return undefined;
        return String(cur);
    }
}
