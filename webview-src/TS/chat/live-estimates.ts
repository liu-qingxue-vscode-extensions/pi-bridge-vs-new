/**
 * live-estimates - 实时流的块级估算（只在一次模型回答结束后统一算）
 *
 * 不在流式中间边收边算；等 message_end（整次回答定稿）再按模型价格算：
 *   · 思考/正文/工具调用参数 → 这次回答模型的输出价
 *   · 用户/自定义(黄色)/蓝色系统/工具结果 → 下一次模型回答的模型输入价
 */
import type { EstimateData } from "../../../pub-type/backend-chat-msg/estimate.js";
import {
    estimateCost,
    estimateTokens,
    makeEstimate,
    textFromContent,
    toolCallText,
    estimateSystemTokens,
    type SystemEstimateSource,
} from "../../../src/bridge/token-estimate.js";
import { ui } from "./state.js";
import { setWrapEstimate, type EstimateKind } from "./estimate-display.js";

interface LiveBlock {
    wrap: HTMLElement;
    kind: EstimateKind;
    text: string;
    /** 系统上下文：token 数来自 estimateSystemTokens，不按 text 算 */
    systemTokens: number | null;
    callId: string;
    toolName: string;
    argsRaw: string;
    outText: string;
    resultText: string;
    estimate: EstimateData | null;
    /** 工具调用输出部分的费用（结果输入费用要等下一次模型回答才补上） */
    outCost: number | null;
}

function newBlock(wrap: HTMLElement, kind: EstimateKind): LiveBlock {
    return {
        wrap,
        kind,
        text: "",
        systemTokens: null,
        callId: "",
        toolName: "",
        argsRaw: "",
        outText: "",
        resultText: "",
        estimate: null,
        outCost: null,
    };
}

let pendingInputs: LiveBlock[] = [];
let assistantBlocks: LiveBlock[] = [];
let pendingToolResults: LiveBlock[] = [];
const toolByCallId = new Map<string, LiveBlock>();

export function resetLiveEstimates(): void {
    pendingInputs = [];
    assistantBlocks = [];
    pendingToolResults = [];
    toolByCallId.clear();
}

export function liveStartAssistant(): void {
    assistantBlocks = [];
}

/** 用户 / 紫色 / 蓝色块：等下一次模型回答结束再算输入与费用 */
export function liveAddInput(wrap: HTMLElement | null | undefined, kind: "user" | "custom" | "system", source: string | SystemEstimateSource): void {
    if (!wrap) return;
    const block = newBlock(wrap, kind);
    if (kind === "system" && typeof source !== "string") {
        block.systemTokens = estimateSystemTokens(source);
    } else {
        block.text = typeof source === "string" ? source : "";
    }
    pendingInputs.push(block);
}

/** 思考/正文增量：按当前可见气泡聚合，等回答结束后算 */
export function liveAppendBlock(kind: "thinking" | "text", wrap: HTMLElement | null | undefined, text: string): void {
    if (!wrap) return;
    let block = assistantBlocks.find((b) => b.wrap === wrap);
    if (!block) {
        block = newBlock(wrap, kind);
        assistantBlocks.push(block);
    }
    block.text += text;
}

export function liveToolStart(wrap: HTMLElement | null | undefined, callId: string, toolName: string): void {
    if (!wrap || !callId) return;
    const block = newBlock(wrap, "tool");
    block.callId = callId;
    block.toolName = toolName;
    block.outText = toolCallText(toolName, {});
    assistantBlocks.push(block);
    toolByCallId.set(callId, block);
}

export function liveToolArgs(callId: string, chunk: string): void {
    const block = toolByCallId.get(callId);
    if (!block) return;
    block.argsRaw += chunk;
    block.outText = `${block.toolName}\n${block.argsRaw}`;
}

export function liveToolEnd(callId: string, args: unknown): void {
    const block = toolByCallId.get(callId);
    if (!block) return;
    block.outText = toolCallText(block.toolName, args);
}

export function liveToolResult(callId: string, resultParts: unknown): void {
    const block = toolByCallId.get(callId);
    if (!block) return;
    block.resultText = textFromContent(resultParts);
    // 结果一到先把输入 token 显示出来；费用等下一次模型回答定模型后再补
    const tokens = estimateTokens(block.resultText);
    const out = block.estimate;
    const partial = makeEstimate({ input: tokens, output: out?.output ?? null, cost: null });
    block.estimate = partial;
    setWrapEstimate(block.wrap, "tool", partial);
    if (!pendingToolResults.includes(block)) pendingToolResults.push(block);
}

function priceForModel(model: string | null | undefined) {
    if (!model) return null;
    const price = ui.modelPrices[model];
    return price ?? null;
}

/** 一次模型回答结束：统一算这组输出块 + 等待中的输入块 */
export function liveFinalizeAssistant(model: string | null | undefined): void {
    const price = priceForModel(model);

    for (const block of assistantBlocks) {
        let est: EstimateData;
        if (block.kind === "thinking") {
            const tokens = estimateTokens(block.text);
            est = makeEstimate({ thinking: tokens, cost: estimateCost(tokens, price, "output") });
        } else if (block.kind === "text") {
            const tokens = estimateTokens(block.text);
            est = makeEstimate({ output: tokens, cost: estimateCost(tokens, price, "output") });
        } else {
            const tokens = estimateTokens(block.outText);
            const outCost = estimateCost(tokens, price, "output");
            block.outCost = outCost;
            est = makeEstimate({ output: tokens, cost: outCost });
        }
        block.estimate = est;
        setWrapEstimate(block.wrap, block.kind, est);
    }

    for (const block of pendingInputs) {
        const tokens =
            block.kind === "system" && block.systemTokens !== null ? block.systemTokens : estimateTokens(block.text);
        const est = makeEstimate({ input: tokens, cost: estimateCost(tokens, price, "input") });
        setWrapEstimate(block.wrap, block.kind, est);
    }
    pendingInputs = [];

    for (const block of pendingToolResults) {
        const tokens = estimateTokens(block.resultText);
        const inputCost = estimateCost(tokens, price, "input");
        const out = block.estimate;
        const outCost = block.outCost ?? out?.cost ?? null;
        const combined = makeEstimate({
            input: tokens,
            output: out?.output ?? null,
            cost: outCost !== null && inputCost !== null ? outCost + inputCost : null,
        });
        block.estimate = combined;
        setWrapEstimate(block.wrap, "tool", combined);
    }
    pendingToolResults = [];

    assistantBlocks = [];
}
