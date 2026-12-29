/**
 * gap-rules - 气泡间距规则解析(纯函数, 可单测)
 *
 * [规则格式] 字符串数组, 每项一条:
 *   `A>B:像素`    A 气泡后紧跟 B 气泡的间距(A/B 可细分)
 *   `A>*:像素`    A 后接任意气泡的间距(如 user>*:12)
 *   `*>B:像素`    任意气泡后接 B 的间距
 *   `*:像素`      默认相邻间距(= *>*)
 *   对象类型: user(用户) / text(正文) / thinking(思考) / tool(工具) / compaction(压缩) / custom(自定义消息)
 *
 * [优先级] 精确 A>B > A>* > *>B > *>* > 内置 10px; 同 key 后者覆盖前者
 * [产出]  直接给 CSS 的变量映射: --pi-gap-turn(兜底) + 36 个具体组合
 */
export const BUBBLE_KINDS = ["user", "text", "thinking", "tool", "compaction", "custom"] as const;
export type BubbleKind = (typeof BUBBLE_KINDS)[number];

const VALID = new Set<string>([...BUBBLE_KINDS, "*"]);
const DEFAULT_GAP = 10;

/** 代码默认间距规则（设置项默认留空，由代码补上） */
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

export interface GapRulesResult {
    /** CSS 变量映射(--pi-gap-turn / --pi-gap-<a>-<b> / --pi-gap-user-any) */
    vars: Record<string, string>;
    /** 看不懂的规则原文(调用方负责提示) */
    bad: string[];
}

export function parseGapRules(rules: unknown): GapRulesResult {
    const exact = new Map<string, number>();
    const rowAny = new Map<string, number>();
    const colAny = new Map<string, number>();
    let anyAny: number | undefined;
    const bad: string[] = [];

    // VS Code 设置默认留空；空配置由代码默认规则接管
    const list = Array.isArray(rules) && rules.length > 0 ? rules : [...DEFAULT_GAP_RULES];
    for (const raw of list) {
        const t = typeof raw === "string" ? raw.trim() : "";
        if (!t) continue;
        const m = /^([^>:]+)(?:>([^>:]+))?\s*:\s*(\d+(?:\.\d+)?)$/.exec(t);
        if (!m) {
            bad.push(t);
            continue;
        }
        const a = m[1].trim().toLowerCase();
        const b = (m[2]?.trim().toLowerCase()) ?? "*";
        if (!VALID.has(a) || !VALID.has(b)) {
            bad.push(t);
            continue;
        }
        const px = Number(m[3]);
        if (!Number.isFinite(px) || px < 0) {
            bad.push(t);
            continue;
        }
        if (a === "*" && b === "*") anyAny = px;
        else if (a === "*") colAny.set(b, px);
        else if (b === "*") rowAny.set(a, px);
        else exact.set(`${a}>${b}`, px);
    }

    const def = anyAny ?? DEFAULT_GAP;
    const resolve = (a: BubbleKind, b: BubbleKind): number =>
        exact.get(`${a}>${b}`) ?? rowAny.get(a) ?? colAny.get(b) ?? anyAny ?? DEFAULT_GAP;

    const vars: Record<string, string> = { "--pi-gap-turn": `${def}px` };
    for (const a of BUBBLE_KINDS) {
        for (const b of BUBBLE_KINDS) {
            vars[`--pi-gap-${a}-${b}`] = `${resolve(a, b)}px`;
        }
    }
    // 用户气泡后接"非对话气泡"(通知 / 占位)也要保住 user>* 的值
    vars["--pi-gap-user-any"] = `${rowAny.get("user") ?? anyAny ?? DEFAULT_GAP}px`;
    return { vars, bad };
}
