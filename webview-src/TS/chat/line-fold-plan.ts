/**
 * line-fold-plan.ts - 折叠规则的纯计算(不碰 DOM, 可单测)
 *
 * [规则格式]  "bash:1:0,read:3:2,*:2:1"
 *   `工具名:头行数:尾行数`  = 收起时展示[前 head 行] + [后 tail 行]
 *   `工具名:all`           = 不折
 *   `*`                    = 兜底
 *   没写到的工具 → 全折(只剩顶栏)
 */
export type FoldRule = [number, number] | "all";

export function parseFoldRules(s: string): { rules: Record<string, FoldRule>; bad: string[] } {
    const rules: Record<string, FoldRule> = {};
    const bad: string[] = [];
    for (const part of s.split(",")) {
        const t = part.trim();
        if (!t) continue;
        const m = /^([^:]+):\s*(all|(\d+)\s*:\s*(\d+))$/i.exec(t);
        if (!m) {
            bad.push(t);
            continue;
        }
        const name = m[1].trim().toLowerCase();
        rules[name] = m[2].toLowerCase() === "all" ? "all" : [Number(m[3]), Number(m[4])];
    }
    return { rules, bad };
}

/** 取某工具的规则(精确 → 兜底 `*` → null 表示没配) */
export function ruleOf(rules: Record<string, FoldRule>, tool: string): FoldRule | null {
    return rules[tool.toLowerCase()] ?? rules["*"] ?? null;
}

export interface LineFoldPlan {
    head: number;
    tail: number;
    hidden: number;
}

/**
 * 整体行序列的折叠计划(规则只应用一次):
 *   展示前 head 行 + 后 tail 行, 中间全部隐藏
 */
export function planLineFold(rule: FoldRule | null, total: number, collapsed: boolean): LineFoldPlan {
    if (!collapsed || rule === "all") return { head: total, tail: 0, hidden: 0 };
    if (!rule) return { head: 0, tail: 0, hidden: total };
    const head = Math.min(rule[0], total);
    const tail = Math.min(rule[1], Math.max(0, total - head));
    return { head, tail, hidden: total - head - tail };
}
