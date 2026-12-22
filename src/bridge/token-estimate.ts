/**
 * token-estimate - 共享的纯估算逻辑（后端历史缓存 + 前端实时估算共用）
 *
 * 口径（用户定的）：
 *   · 汉字等全角/表意字符约 1 个字 = 1 token
 *   · 英文、数字、符号约 4 个字符 = 1 token
 *   · 统一向上取整，所有展示值都带 ≈
 * 费用按模型价目表（每百万 token，元）计算；拿不到价格就是 null。
 * 这里不依赖 node/vscode，浏览器和扩展宿主都能直接用。
 */
import type { EstimateData, ModelPrice } from "../../pub-type/backend-chat-msg/estimate.js";

export interface TokenCounts {
    input: number;
    output: number;
    thinking: number;
}

function isCjk(code: number): boolean {
    return (
        (code >= 0x3400 && code <= 0x4dbf) ||
        (code >= 0x4e00 && code <= 0x9fff) ||
        (code >= 0xf900 && code <= 0xfaff) ||
        (code >= 0x3040 && code <= 0x30ff) ||
        (code >= 0xac00 && code <= 0xd7af)
    );
}

/** 估算一段文本的 token 数（空串 = 0） */
export function estimateTokens(text: string): number {
    if (!text) return 0;
    let cjk = 0;
    let other = 0;
    for (const ch of text) {
        const code = ch.codePointAt(0) ?? 0;
        if (isCjk(code)) cjk++;
        else other++;
    }
    return Math.ceil(cjk + other / 4);
}

/** 从 content（字符串或 content parts 数组）抽 text 部分 */
export function textFromContent(content: unknown): string {
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    const out: string[] = [];
    for (const raw of content) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        const type = Object.getOwnPropertyDescriptor(raw, "type")?.value;
        const text = Object.getOwnPropertyDescriptor(raw, "text")?.value;
        if (type === "text" && typeof text === "string") out.push(text);
    }
    return out.join("");
}

/** 工具调用参数（模型输出）的估算文本 */
export function toolCallText(name: string, args: unknown): string {
    let json = "{}";
    try {
        json = JSON.stringify(args ?? {});
    } catch {
        json = String(args ?? "");
    }
    return `${name}\n${json}`;
}

export interface SystemEstimateSource {
    sections?: Record<string, string | null>;
    toolsAdded?: Array<{ description?: string; parameters?: unknown }>;
    toolsRemoved?: string[];
}

/** 系统上下文进入模型的文本量估算（章节正文 + 工具声明描述/Schema + 移除工具名） */
export function estimateSystemTokens(data: SystemEstimateSource): number {
    const parts: string[] = [];
    for (const value of Object.values(data.sections ?? {})) {
        if (typeof value === "string") parts.push(value);
    }
    for (const tool of data.toolsAdded ?? []) {
        if (typeof tool.description === "string") parts.push(tool.description);
        if (tool.parameters !== undefined && tool.parameters !== null) {
            try {
                parts.push(JSON.stringify(tool.parameters));
            } catch {
                /* ignore */
            }
        }
    }
    if (data.toolsRemoved?.length) parts.push(data.toolsRemoved.join(" "));
    return estimateTokens(parts.join("\n"));
}

/** 按每百万 token 的单价算费用（元）；无价格返回 null */
export function estimateCost(tokens: number, price: ModelPrice | null | undefined, kind: "input" | "output"): number | null {
    if (!price) return null;
    if (!Number.isFinite(tokens) || tokens <= 0) {
        // 0 token 时若价格存在则费用就是 0
        return 0;
    }
    const rate = kind === "input" ? price.input : price.output;
    if (!Number.isFinite(rate)) return null;
    return (tokens * rate) / 1_000_000;
}

/** 生成一个块估算对象（没给的字段一律 null） */
export function makeEstimate(partial: Partial<EstimateData>): EstimateData {
    return {
        input: partial.input ?? null,
        output: partial.output ?? null,
        thinking: partial.thinking ?? null,
        cost: partial.cost ?? null,
    };
}

export function emptyCounts(): TokenCounts {
    return { input: 0, output: 0, thinking: 0 };
}

/** 快哈希（纯 JS，缓存内容指纹用；不用 node:crypto 以保持两端可共享） */
export function hashText(text: string): string {
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        h1 ^= c;
        h1 = Math.imul(h1, 0x01000193) >>> 0;
        h2 ^= c + i;
        h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}:${text.length}`;
}
