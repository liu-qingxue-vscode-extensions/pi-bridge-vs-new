/**
 * gap-rules - 气泡间距规则（笛卡尔对象：A>B 的有限组合，通配套默认层）
 *
 * 规则格式：字符串数组，每项 `对象:像素`：
 *   `A>B:像素`  A 后接 B；`A>*:像素` A 后接任意；`*>B:像素` 任意后接 B；`*:像素` 默认任意
 * 有效对象：user/text/thinking/tool/compaction/custom 两两组合 + 上述通配项（共 49 个有限对象）。
 * 生效优先级：用户配置层 > 代码默认层 > 内置 10px；层内：精确 > A>* > *>B > *>*。
 */
import type { RuleConfigSchema, RuleObjectOption, RuleValue } from "./rule-config.js";
import { parseRuleConfig } from "./rule-config.js";

export const BUBBLE_KINDS = ["user", "text", "thinking", "tool", "compaction", "custom"] as const;
export type BubbleKind = (typeof BUBBLE_KINDS)[number];

const DEFAULT_GAP = 10;
const BUBBLE_LABELS: Record<BubbleKind, string> = {
    user: "用户",
    text: "正文",
    thinking: "思考",
    tool: "工具",
    compaction: "压缩",
    custom: "自定义",
};

function gapOptions(): RuleObjectOption[] {
    const out: RuleObjectOption[] = [
        { id: "*", label: "任意 → 任意（兜底）", description: "默认相邻间距" },
    ];
    for (const a of BUBBLE_KINDS) {
        out.push({
            id: `${a}>*`,
            label: `${BUBBLE_LABELS[a]} → 任意`,
            description: `${BUBBLE_LABELS[a]}后接任意气泡`,
        });
    }
    for (const b of BUBBLE_KINDS) {
        out.push({
            id: `*>${b}`,
            label: `任意 → ${BUBBLE_LABELS[b]}`,
            description: `任意气泡后接${BUBBLE_LABELS[b]}`,
        });
    }
    for (const a of BUBBLE_KINDS) {
        for (const b of BUBBLE_KINDS) {
            out.push({
                id: `${a}>${b}`,
                label: `${BUBBLE_LABELS[a]} → ${BUBBLE_LABELS[b]}`,
                description: `${BUBBLE_LABELS[a]}后接${BUBBLE_LABELS[b]}的间距`,
            });
        }
    }
    return out;
}

export const GAP_RULE_CONFIG_KEY = "pi-bridge.style.gapRules";

/** 代码默认层（VS Code 设置默认留空，空时由代码默认层生效） */
export const DEFAULT_GAP_RULES = [
    "*:10",
    "user>*:12",
    "text>tool:6",
    "text>thinking:4",
    "thinking>text:4",
    "thinking>tool:4",
    "tool>text:4",
    "tool>thinking:4",
] as const;

export const GAP_RULE_SCHEMA: RuleConfigSchema = {
    options: gapOptions(),
    value: { kind: "number", min: 0 },
    baseDefault: DEFAULT_GAP,
    codeDefaults: DEFAULT_GAP_RULES,
};

export interface GapRulesResult {
    /** CSS 变量映射(--pi-gap-turn / --pi-gap-<a>-<b> / --pi-gap-user-any) */
    vars: Record<string, string>;
    /** 看不懂的规则原文(调用方负责提示) */
    bad: string[];
}

function resolveInLayer(map: Record<string, number>, a: BubbleKind, b: BubbleKind): number | undefined {
    return map[`${a}>${b}`] ?? map[`${a}>*`] ?? map[`*>${b}`] ?? map["*"];
}

function resolvePair(
    configured: Record<string, number>,
    code: Record<string, number>,
    a: BubbleKind,
    b: BubbleKind,
): number {
    return resolveInLayer(configured, a, b) ?? resolveInLayer(code, a, b) ?? DEFAULT_GAP;
}

function asNumberMap(map: Record<string, RuleValue>): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(map)) {
        if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    }
    return out;
}

export function parseGapRules(rules: unknown): GapRulesResult {
    const parsed = parseRuleConfig(rules, GAP_RULE_SCHEMA);
    const configured = asNumberMap(parsed.configured);
    const code = asNumberMap(parsed.code);
    const resolve = (a: BubbleKind, b: BubbleKind): number =>
        resolvePair(configured, code, a, b);
    const defaultGap = configured["*"] ?? code["*"] ?? DEFAULT_GAP;
    const vars: Record<string, string> = { "--pi-gap-turn": `${defaultGap}px` };
    for (const a of BUBBLE_KINDS) {
        for (const b of BUBBLE_KINDS) {
            vars[`--pi-gap-${a}-${b}`] = `${resolve(a, b)}px`;
        }
    }
    // 用户气泡后接"非对话气泡"(通知 / 占位)也要保住 user>* 的值（仍按层优先）
    const userAnyIn = (map: Record<string, number>): number | undefined =>
        map["user>*"] ?? map["*"];
    const userAny = userAnyIn(configured) ?? userAnyIn(code) ?? DEFAULT_GAP;
    vars["--pi-gap-user-any"] = `${userAny}px`;
    return { vars, bad: parsed.bad };
}
