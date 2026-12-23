/**
 * usage-bubble - 一次模型回答的真实 usage Token 总结
 *
 * 形态：可折叠，标题行给合计/费用/上下文占比；展开后一行一项、左对齐、悬停高亮。
 * 数据来自 message_end / 会话文件里的真实 usage，不是估算。
 */
import { messagesEl } from "./dom.js";
import { createHead, enableBlockToggle, makeActions, scrollToBottom } from "./bubbles.js";
import { fmtCost, fmtNum } from "./format.js";
import { ui } from "./state.js";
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

/** 本轮新增：未缓存输入 + 缓存写 + 输出（不含重复传入的 cacheRead） */
function turnTokensOf(usage: Usage): number {
    return (
        (Number(usage.input) || 0) +
        (Number(usage.cacheWrite) || 0) +
        (Number(usage.output) || 0)
    );
}

interface UsageInfo {
    usage: Usage;
    model: string | null;
}

const usageInfo = new WeakMap<HTMLElement, UsageInfo>();

/** 本轮 token 占模型上下文窗口的百分比；拿不到窗口大小返回 null */
function contextShare(
    usage: Usage,
    model: string | null,
): { pct: number; pctText: string; detail: string } | null {
    const limit = model ? ui.modelLimits[model] : undefined;
    if (typeof limit !== "number" || !(limit > 0)) return null;
    const total = turnTokensOf(usage);
    if (!(total > 0)) return null;
    const pct = (total / limit) * 100;
    const digits = pct >= 10 ? 1 : 2;
    const pctText = pct.toFixed(digits).replace(/\.?0+$/, "") + "%";
    return {
        pct,
        pctText,
        detail: `${pctText}（${fmtNum(total)} / ${fmtNum(limit)}）`,
    };
}

/** 上下文占比是否超过配置阈值（超过才标红） */
function overShare(share: { pct: number } | null): boolean {
    if (!share) return false;
    const warn = ui.tokenSummaryShareWarnPct;
    return Number.isFinite(warn) && warn >= 0 && share.pct > warn;
}

/** 渲染 Token 总结标题（上下文占比单独包一层，超阈值标红） */
function renderHeadLabel(label: HTMLElement, usage: Usage, model: string | null): void {
    const turn = turnTokensOf(usage);
    const costTotal = usage.cost?.total;
    const share = contextShare(usage, model);
    label.textContent = "";
    label.appendChild(document.createTextNode(`Token 总结（本轮 ${fmtNum(turn)} tokens`));
    if (typeof costTotal === "number" && Number.isFinite(costTotal)) {
        label.appendChild(document.createTextNode(` · 费用 ¥${fmtCost(costTotal)}`));
    }
    label.appendChild(document.createTextNode(" · 上下文占比 "));
    const shareEl = document.createElement("span");
    shareEl.className = "usage-share-over";
    shareEl.textContent = share ? share.pctText : "?";
    if (overShare(share)) {
        // 保持同一元素便于 refreshUsageRatios 更新
    } else {
        shareEl.classList.remove("usage-share-over");
    }
    label.appendChild(shareEl);
    label.appendChild(document.createTextNode("）"));
}

function buildRows(usage: Usage, model: string | null, durationMs: number | null | undefined): HTMLElement[] {
    const rows: Array<{ key: string; val: string; valClass?: string; over?: boolean }> = [];
    const add = (key: string, val: string, valClass?: string, over?: boolean): void => {
        rows.push({ key, val, valClass, over });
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
    add("本轮", `${fmtNum(turnTokensOf(usage))} tokens`);
    const share = contextShare(usage, model);
    add("上下文占比", share ? share.detail : "?", "usage-share-val", overShare(share));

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

    return rows.map(({ key, val, valClass, over }) => {
        const row = document.createElement("div");
        row.className = over ? "usage-row usage-share-over" : "usage-row";
        const k = document.createElement("span");
        k.className = "usage-key";
        k.textContent = key;
        const v = document.createElement("span");
        v.className = valClass ? `usage-val ${valClass}` : "usage-val";
        v.textContent = val;
        row.appendChild(k);
        row.appendChild(v);
        return row;
    });
}

/** modelLimits 晚到/更新后，把已有 Token 总结里的上下文占比重算一遍 */
export function refreshUsageRatios(): void {
    for (const div of messagesEl.querySelectorAll<HTMLElement>(".bubble.usage")) {
        const info = usageInfo.get(div);
        if (!info) continue;
        const label = div.querySelector<HTMLElement>(".usage-label");
        if (label) renderHeadLabel(label, info.usage, info.model);
        const shareVal = div.querySelector<HTMLElement>(".usage-share-val");
        const share = contextShare(info.usage, info.model);
        if (shareVal) {
            shareVal.textContent = share ? share.detail : "?";
            shareVal.closest<HTMLElement>(".usage-row")?.classList.toggle("usage-share-over", overShare(share));
        }
    }
}

/** 建一个 Token 总结（挂到 messagesEl 末尾） */
export function createUsageBubble(usage: Usage, model?: string | null, durationMs?: number | null): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "bubble-wrap usage";

    const div = document.createElement("div");
    div.className = "bubble usage";
    // 默认收起；悬停模式由 CSS 展开，点击模式由下面的 toggle 切换 data-open
    div.dataset.open = "false";

    const normalizedModel = typeof model === "string" && model ? model : null;
    usageInfo.set(div, { usage, model: normalizedModel });

    const toggle = (): void => {
        // 悬停模式下点击不改变折叠状态，展开/收起完全交给 CSS :hover
        if (ui.tokenSummaryHoverExpand) return;
        div.dataset.open = div.dataset.open === "true" ? "false" : "true";
    };

    const head = createHead("", toggle);
    head.classList.add("usage-head");
    const usageLabel = head.querySelector<HTMLElement>(".head-label");
    if (usageLabel) {
        usageLabel.classList.add("usage-label");
        renderHeadLabel(usageLabel, usage, normalizedModel);
    }

    const body = document.createElement("div");
    body.className = "usage-body";
    const rows = buildRows(usage, normalizedModel, durationMs);
    // 两列排布：按列从上到下填，10 项时左右各 5 项
    if (rows.length > 0) {
        const rowsPerCol = Math.ceil(rows.length / 2);
        body.style.gridTemplateRows = `repeat(${rowsPerCol}, auto)`;
    }
    for (const row of rows) body.appendChild(row);

    div.appendChild(head);
    div.appendChild(body);
    wrap.appendChild(div);
    wrap.appendChild(makeActions(div));
    messagesEl.appendChild(wrap);
    // 点击模式：点标题或内容区任意非按钮/非选区位置都能展开/收起
    enableBlockToggle(div, toggle);
    scrollToBottom();
    return wrap;
}
