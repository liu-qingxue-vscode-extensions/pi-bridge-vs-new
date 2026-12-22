/**
 * replay-estimate - 历史重放的块级 token 估算 + 缓存
 *
 * [口径]
 *   · 按块估算：用户/紫色/蓝色/工具结果算输入，思考/正文/工具调用参数算输出
 *   · 费用用“后面那条模型回答”的价目表：
 *       - 输入块 → 紧接着处理它的下一次模型回答的模型输入价
 *       - 模型产出块 → 这条回答自己的模型输出价
 *   · 同一份文本按内容指纹缓存到 SQLite，换估算器版本才失效
 */
import type { EstimateData, ModelPrice } from "../../pub-type/backend-chat-msg/estimate.js";
import type { ReplayMessage } from "./replay.js";
import type { EstimateStore, CachedEstimateRow } from "./estimate-store.js";
import { parseSystemContext } from "./system-context.js";
import {
    emptyCounts,
    estimateCost,
    estimateSystemTokens,
    estimateTokens,
    hashText,
    makeEstimate,
    textFromContent,
    toolCallText,
    type TokenCounts,
} from "./token-estimate.js";

interface PartView {
    type: string;
    text: string;
    thinking: string;
    id: string;
    name: string;
    args: unknown;
}

function isRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}

function partsOf(content: unknown): PartView[] {
    let list: unknown[] = [];
    if (typeof content === "string") list = [{ type: "text", text: content }];
    else if (Array.isArray(content)) list = content;
    const out: PartView[] = [];
    for (const raw of list) {
        if (!isRecord(raw)) continue;
        out.push({
            type: typeof raw.type === "string" ? raw.type : "",
            text: typeof raw.text === "string" ? raw.text : "",
            thinking: typeof raw.thinking === "string" ? raw.thinking : "",
            id: typeof raw.id === "string" ? raw.id : "",
            name: typeof raw.name === "string" ? raw.name : "tool",
            args: raw.arguments,
        });
    }
    return out;
}

export interface ReplayEstimateOptions {
    sessionPath: string | null;
    store: EstimateStore | null;
    prices: Map<string, ModelPrice>;
}

export interface ReplayEstimates {
    /** 用户 / 紫色 / 蓝色系统块：按消息下标 */
    message: Map<number, EstimateData | null>;
    /** assistant 内容块（按 content parts 顺序，toolCall 位置留 null） */
    assistantParts: Map<number, Array<EstimateData | null>>;
    /** 工具调用参数（输出）估算：callId → 估算 */
    toolEnd: Map<string, EstimateData | null>;
    /** 工具结果 + 调用参数合并估算：callId → 估算 */
    toolResult: Map<string, EstimateData | null>;
}

function nextAssistant(messages: ReplayMessage[], from: number): Pick<ReplayMessage, "model" | "provider"> | null {
    for (let j = from + 1; j < messages.length; j++) {
        const m = messages[j];
        if (!m || m.role !== "assistant") continue;
        if (typeof m.model === "string" && m.model) return { model: m.model, provider: m.provider };
    }
    return null;
}

function findPrice(
    prices: Map<string, ModelPrice>,
    model: string | null | undefined,
    provider?: string | null,
): ModelPrice | null {
    if (!model) return null;
    if (provider) {
        const full = prices.get(`${provider}/${model}`);
        if (full) return full;
    }
    return prices.get(model) ?? null;
}

function mergeToolEstimate(out: EstimateData | null | undefined, inputTokens: number, inputCost: number | null): EstimateData {
    if (out) {
        const cost = out.cost !== null && inputCost !== null ? out.cost + inputCost : null;
        return makeEstimate({ input: inputTokens, output: out.output, cost });
    }
    return makeEstimate({ input: inputTokens, cost: inputCost });
}

export function computeReplayEstimates(
    messages: ReplayMessage[],
    opts: ReplayEstimateOptions,
): ReplayEstimates {
    const out: ReplayEstimates = {
        message: new Map(),
        assistantParts: new Map(),
        toolEnd: new Map(),
        toolResult: new Map(),
    };
    const rows: CachedEstimateRow[] = [];
    const canStore = Boolean(opts.sessionPath && opts.store);
    const toolOut = new Map<string, EstimateData>();

    const countsFor = (
        msgIndex: number,
        blockKey: string,
        text: string,
        compute: () => TokenCounts,
    ): TokenCounts => {
        const msg = messages[msgIndex];
        const entryId = msg?.entryId;
        if (!canStore || !entryId || !opts.sessionPath || !opts.store) return compute();
        const hash = hashText(text);
        try {
            const hit = opts.store.get(opts.sessionPath, entryId, blockKey, hash);
            if (hit) return hit;
        } catch {
            /* 缓存读失败不阻塞渲染 */
        }
        const counts = compute();
        rows.push({ entryId, blockKey, contentHash: hash, counts });
        return counts;
    };

    for (let i = 0; i < messages.length; i++) {
        const msg = messages[i];
        if (!msg) continue;
        const role = msg.role;

        if (role === "user") {
            const text = textFromContent(msg.content);
            const counts = countsFor(i, "bubble", text, () => {
                const c = emptyCounts();
                c.input = estimateTokens(text);
                return c;
            });
            const next = nextAssistant(messages, i);
            const price = findPrice(opts.prices, next?.model, next?.provider);
            out.message.set(i, makeEstimate({ input: counts.input, cost: estimateCost(counts.input, price, "input") }));
            continue;
        }

        if (role === "custom") {
            if (msg.display === false) continue;
            const text = textFromContent(msg.content);
            const counts = countsFor(i, "bubble", text, () => {
                const c = emptyCounts();
                c.input = estimateTokens(text);
                return c;
            });
            const next = nextAssistant(messages, i);
            const price = findPrice(opts.prices, next?.model, next?.provider);
            out.message.set(i, makeEstimate({ input: counts.input, cost: estimateCost(counts.input, price, "input") }));
            continue;
        }

        if (role === "system") {
            const sys = parseSystemContext(msg);
            if (!sys) continue;
            const text = JSON.stringify(sys);
            const counts = countsFor(i, "bubble", text, () => {
                const c = emptyCounts();
                c.input = estimateSystemTokens(sys);
                return c;
            });
            const next = nextAssistant(messages, i);
            const price = findPrice(opts.prices, next?.model, next?.provider);
            out.message.set(i, makeEstimate({ input: counts.input, cost: estimateCost(counts.input, price, "input") }));
            continue;
        }

        if (role === "toolResult") {
            const callId = typeof msg.toolCallId === "string" ? msg.toolCallId : "";
            if (!callId) continue;
            const text = textFromContent(msg.content);
            const counts = countsFor(i, "tool-in", text, () => {
                const c = emptyCounts();
                c.input = estimateTokens(text);
                return c;
            });
            const next = nextAssistant(messages, i);
            const price = findPrice(opts.prices, next?.model, next?.provider);
            const inCost = estimateCost(counts.input, price, "input");
            const combined = mergeToolEstimate(toolOut.get(callId), counts.input, inCost);
            out.toolResult.set(callId, combined);
            continue;
        }

        if (role !== "assistant") continue;

        const price = findPrice(opts.prices, msg.model, msg.provider);
        const parts = partsOf(msg.content);
        const partEstimates: Array<EstimateData | null> = [];
        let partSeq = 0;
        for (const part of parts) {
            if (part.type === "text") {
                const p = partSeq++;
                const text = part.text;
                const counts = countsFor(i, `part:${p}:text`, text, () => {
                    const c = emptyCounts();
                    c.output = estimateTokens(text);
                    return c;
                });
                const est = makeEstimate({
                    output: counts.output,
                    cost: estimateCost(counts.output, price, "output"),
                });
                partEstimates.push(est);
            } else if (part.type === "thinking") {
                const p = partSeq++;
                const text = part.thinking;
                const counts = countsFor(i, `part:${p}:thinking`, text, () => {
                    const c = emptyCounts();
                    c.thinking = estimateTokens(text);
                    return c;
                });
                const est = makeEstimate({
                    thinking: counts.thinking,
                    cost: estimateCost(counts.thinking, price, "output"),
                });
                partEstimates.push(est);
            } else if (part.type === "toolCall") {
                partEstimates.push(null);
                const callId = part.id;
                if (!callId) continue;
                const text = toolCallText(part.name, part.args);
                const counts = countsFor(i, `tool:${callId}:out`, text, () => {
                    const c = emptyCounts();
                    c.output = estimateTokens(text);
                    return c;
                });
                const est = makeEstimate({
                    output: counts.output,
                    cost: estimateCost(counts.output, price, "output"),
                });
                toolOut.set(callId, est);
                out.toolEnd.set(callId, est);
            } else {
                partEstimates.push(null);
            }
        }
        out.assistantParts.set(i, partEstimates);
    }

    // toolResult 可能早于/晚于 toolCall 处理后补齐合并结果
    for (const [callId, outEst] of toolOut) {
        if (out.toolResult.has(callId)) continue;
        // 只给没有结果的工具块（例如中断了）先保留输出估算
        void outEst;
    }

    if (canStore && opts.sessionPath && opts.store && rows.length > 0) {
        try {
            opts.store.putMany(opts.sessionPath, rows);
        } catch {
            /* 缓存写失败不阻塞渲染 */
        }
    }
    return out;
}
