/**
 * usage-bubble - 一次模型回答的真实 usage 汇总块
 *
 * 形态像思考气泡：可折叠，标题行给合计；展开后一行一项、左对齐、悬停高亮。
 * 数据来自 message_end / 会话文件里的真实 usage，不是估算。
 */
import { messagesEl } from "./dom.js";
import { createHead, makeActions, scrollToBottom } from "./bubbles.js";
import { fmtCost } from "./format.js";
import type { Usage } from "../back-type.js";

function fmtCount(n: unknown): string {
    const v = Number(n);
    if (!Number.isFinite(v)) return "0";
    return Math.max(0, Math.round(v)).toLocaleString("en-US");
}

/** 有没有可展示的真实用量（全 0 / 空对象就不出块） */
export function hasUsageData(usage: Usage | null | undefined): usage is Usage {
    if (!usage) return false;
    const nums = [usage.input, usage.output, usage.cacheRead, usage.cacheWrite, usage.reasoning, usage.totalTokens];
    if (nums.some((n) => typeof n === "number" && n > 0)) return true;
    const cost = usage.cost?.total;
    return typeof cost === "number" && cost > 0;
}

function totalTokensOf(usage: Usage): number {
    if (typeof usage.totalTokens === "number" && usage.totalTokens > 0) return usage.totalTokens;
    return (
        (Number(usage.input) || 0) +
        (Number(usage.output) || 0) +
        (Number(usage.cacheRead) || 0) +
        (Number(usage.cacheWrite) || 0)
    );
}

function buildRows(usage: Usage, model: string | null | undefined, durationMs: number | null | undefined): HTMLElement[] {
    const rows: Array<{ key: string; val: string }> = [];
    const add = (key: string, val: string): void => {
        rows.push({ key, val });
    };

    if (typeof model === "string" && model) add("模型", model);

    const input = Number(usage.input) || 0;
    const cacheRead = Number(usage.cacheRead) || 0;
    const cacheWrite = Number(usage.cacheWrite) || 0;
    const output = Number(usage.output) || 0;
    const reasoning = usage.reasoning;
    const imageOutput = usage.imageOutput;

    if (input > 0) add("未缓存输入", fmtCount(input));
    if (cacheRead > 0) add("缓存读", fmtCount(cacheRead));
    if (cacheWrite > 0) {
        const oneHour = Number(usage.cacheWrite1h) || 0;
        add("缓存写", oneHour > 0 ? `${fmtCount(cacheWrite)}（其中 1 小时缓存 ${fmtCount(oneHour)}）` : fmtCount(cacheWrite));
    }
    add("输出", fmtCount(output));
    if (typeof reasoning === "number" && reasoning > 0) add("其中思考", fmtCount(reasoning));
    if (typeof imageOutput === "number" && imageOutput > 0) add("其中图片输出", fmtCount(imageOutput));
    add("合计", `${fmtCount(totalTokensOf(usage))} tokens`);

    const costTotal = usage.cost?.total;
    if (typeof costTotal === "number" && Number.isFinite(costTotal)) {
        const kind = usage.cost?.totalFromProvider === true ? "模型真实账单" : "价目表估算";
        add("费用", `¥${fmtCost(costTotal)}（${kind}）`);
    }

    const duration = typeof durationMs === "number" && Number.isFinite(durationMs) ? durationMs : null;
    if (duration !== null && duration > 0) {
        add("耗时", `${(duration / 1000).toFixed(1)} 秒`);
        if (output > 0) add("输出速度", `${Math.round(output / (duration / 1000))} tokens/秒`);
    }

    return rows.map(({ key, val }) => {
        const row = document.createElement("div");
        row.className = "usage-row";
        const k = document.createElement("span");
        k.className = "usage-key";
        k.textContent = key;
        const v = document.createElement("span");
        v.className = "usage-val";
        v.textContent = val;
        row.appendChild(k);
        row.appendChild(v);
        return row;
    });
}

/** 建一个 Token 总结块（挂到 messagesEl 末尾） */
export function createUsageBubble(usage: Usage, model?: string | null, durationMs?: number | null): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "bubble-wrap usage";

    const div = document.createElement("div");
    div.className = "bubble usage";
    // 默认收起，鼠标悬停整块时展开（不靠点击）
    div.dataset.open = "false";

    const total = totalTokensOf(usage);
    const costTotal = usage.cost?.total;
    const summary =
        `Token 总结（合计 ${fmtCount(total)} tokens` +
        (typeof costTotal === "number" && Number.isFinite(costTotal) ? ` · 费用 ¥${fmtCost(costTotal)}` : "") +
        "）";
    const head = createHead(summary, () => {});
    head.classList.add("usage-head");
    head.querySelector(".head-label")?.classList.add("usage-label");

    const body = document.createElement("div");
    body.className = "usage-body";
    for (const row of buildRows(usage, model, durationMs)) body.appendChild(row);

    div.appendChild(head);
    div.appendChild(body);
    wrap.appendChild(div);
    wrap.appendChild(makeActions(div));
    messagesEl.appendChild(wrap);
    scrollToBottom();
    return wrap;
}
