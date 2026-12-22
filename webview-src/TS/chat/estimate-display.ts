/**
 * estimate-display - 把块级估算写到气泡动作行的右端
 *
 * 只有估算（带 ≈），不显示真实 usage 字段；
 * 统计常显，复制/克隆/分叉按钮仍由 CSS 控制悬停才显示。
 */
import type { EstimateData } from "../../../pub-type/backend-chat-msg/estimate.js";
import { fmtCost } from "./format.js";

export type EstimateKind = "user" | "custom" | "system" | "thinking" | "text" | "tool";

function fmtTokens(n: number): string {
    return Math.max(0, Math.round(n)).toLocaleString("en-US");
}

/** 按块类型生成左到右的字段文本 */
export function estimateText(kind: EstimateKind, est: EstimateData): string {
    const parts: string[] = [];
    if (kind === "user" || kind === "custom" || kind === "system") {
        if (est.input !== null) parts.push(`输入 ≈ ${fmtTokens(est.input)} tokens`);
    } else if (kind === "thinking") {
        if (est.thinking !== null) parts.push(`思考 ≈ ${fmtTokens(est.thinking)} tokens`);
    } else if (kind === "text") {
        if (est.output !== null) parts.push(`输出 ≈ ${fmtTokens(est.output)} tokens`);
    } else {
        if (est.input !== null) parts.push(`结果输入 ≈ ${fmtTokens(est.input)} tokens`);
        if (est.output !== null) parts.push(`调用输出 ≈ ${fmtTokens(est.output)} tokens`);
    }
    if (est.cost !== null) parts.push(`费用 ≈ ¥${fmtCost(est.cost)}`);
    return parts.join(" · ");
}

/** 设置/移除一个气泡 wrapper 的估算文字（放在 .bubble-actions 最右端） */
export function setWrapEstimate(wrap: HTMLElement | null | undefined, kind: EstimateKind, est: EstimateData | null | undefined): void {
    if (!wrap) return;
    const box = wrap.querySelector<HTMLElement>(".bubble-actions");
    if (!box) return;
    const text = est ? estimateText(kind, est) : "";
    let el = box.querySelector<HTMLElement>(".bubble-estimate");
    if (!text) {
        el?.remove();
        return;
    }
    if (!el) {
        el = document.createElement("span");
        el.className = "bubble-estimate";
        box.appendChild(el);
    }
    el.textContent = text;
    el.title = "按文本估算：汉字≈1token/字，英文数字符号≈4字符/token；费用按模型价目表估算（每百万 token）";
}
