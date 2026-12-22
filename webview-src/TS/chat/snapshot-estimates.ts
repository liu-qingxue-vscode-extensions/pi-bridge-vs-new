/**
 * snapshot-estimates - 快照重画时给实时消息补估算
 *
 * 实时消息的估算由前端在回答结束时写入 DOM；重新推快照（改配置/重建面板）时
 * 后端状态里还没有这些估算 → 这里按同一套口径补出来，避免估算消失。
 * 历史重放块已经带 estimate，这里只补缺失的。
 */
import type { EstimateData, ModelPrice } from "../../../pub-type/backend-chat-msg/estimate.js";
import {
    estimateCost,
    estimateSystemTokens,
    estimateTokens,
    makeEstimate,
    textFromContent,
    toolCallText,
} from "../../../src/bridge/token-estimate.js";

interface SnapBlockLike {
    type: string;
    text?: string;
    estimate?: EstimateData | null;
    toolName?: string;
    args?: unknown;
    resultParts?: unknown;
    sections?: Record<string, string | null>;
    toolsAdded?: Array<{ description?: string; parameters?: unknown }>;
    toolsRemoved?: string[];
    customType?: string;
}

interface SnapBubbleLike {
    role: string;
    model?: string;
    blocks: SnapBlockLike[];
}

type PriceTable = Record<string, ModelPrice>;

function priceFor(prices: PriceTable, model: string | null | undefined): ModelPrice | null {
    if (!model) return null;
    return prices[model] ?? null;
}

function nextAssistantModel(bubbles: SnapBubbleLike[], from: number): string | null {
    for (let i = from + 1; i < bubbles.length; i++) {
        const b = bubbles[i];
        if (!b || b.role !== "assistant") continue;
        if (typeof b.model === "string" && b.model) return b.model;
    }
    return null;
}

/** 为没有 estimate 的块补估算；已带 estimate 的块原样跳过 */
export function computeSnapshotFallback(
    bubbles: SnapBubbleLike[],
    prices: PriceTable,
): Array<Array<EstimateData | null>> {
    return bubbles.map((bubble, i) => {
        const blocks = bubble.blocks ?? [];
        const result: Array<EstimateData | null> = blocks.map(() => null);

        if (bubble.role === "user" || bubble.role === "custom" || bubble.role === "system") {
            const first = blocks[0];
            if (first?.estimate !== undefined && first.estimate !== null) return result;
            let tokens = 0;
            if (bubble.role === "system") {
                tokens = estimateSystemTokens({
                    sections: first?.sections,
                    toolsAdded: first?.toolsAdded,
                    toolsRemoved: first?.toolsRemoved,
                });
            } else {
                tokens = estimateTokens(blocks.map((b) => b.text ?? "").join(""));
            }
            const nextModel = nextAssistantModel(bubbles, i);
            const price = priceFor(prices, nextModel);
            result[0] = makeEstimate({ input: tokens, cost: estimateCost(tokens, price, "input") });
            return result;
        }

        if (bubble.role !== "assistant") return result;

        const price = priceFor(prices, bubble.model);
        const nextPrice = priceFor(prices, nextAssistantModel(bubbles, i));
        for (let bi = 0; bi < blocks.length; bi++) {
            const blk = blocks[bi];
            if (!blk) continue;
            if (blk.estimate !== undefined && blk.estimate !== null) continue;
            if (blk.type === "thinking") {
                const tokens = estimateTokens(blk.text ?? "");
                result[bi] = makeEstimate({ thinking: tokens, cost: estimateCost(tokens, price, "output") });
            } else if (blk.type === "text") {
                const tokens = estimateTokens(blk.text ?? "");
                result[bi] = makeEstimate({ output: tokens, cost: estimateCost(tokens, price, "output") });
            } else if (blk.type === "tool") {
                const outTokens = estimateTokens(toolCallText(blk.toolName ?? "tool", blk.args ?? {}));
                const outCost = estimateCost(outTokens, price, "output");
                let inputTokens: number | null = null;
                let inputCost: number | null = null;
                if (blk.resultParts !== undefined) {
                    inputTokens = estimateTokens(textFromContent(blk.resultParts));
                    inputCost = estimateCost(inputTokens, nextPrice, "input");
                }
                const cost =
                    inputTokens === null
                        ? outCost
                        : outCost !== null && inputCost !== null
                          ? outCost + inputCost
                          : null;
                result[bi] = makeEstimate({ input: inputTokens, output: outTokens, cost });
            }
        }
        return result;
    });
}
