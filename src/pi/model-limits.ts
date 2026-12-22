/**
 * model-limits - 模型上下文窗口注册表(顶栏电池的"分母")
 *
 * [为什么需要]
 *   电池 = 1 - 已用 / 上限
 *   分子有(usage.totalTokens), 分母 RPC 事件里没有 → 读 pi 的模型配置文件
 *     · ~/.pi/agent/models.json       用户自定义(providers.<p>.models[].contextWindow)
 *     · ~/.pi/agent/models-store.json pi 内置目录(<provider>.models[].contextWindow)
 *
 * [键要登记两个]
 *   · 纯 id("deepseek-flash")       message_end.message.model 就是纯 id
 *   · provider/id("deepseek/deepseek-flash")  兼容全名写法
 *
 * 读不到 → 空表 → 前端电池显示 "?"(不抛错)
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { currentAgentDir } from "./paths.js";
import type { ModelPrice } from "../../pub-type/backend-chat-msg/estimate.js";

interface ProviderModels {
    models?: Array<{ id?: unknown; contextWindow?: unknown; cost?: unknown }>;
}

function isRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function readModelPrice(raw: unknown): ModelPrice | null {
    if (!isRecord(raw)) return null;
    const input = raw.input;
    const output = raw.output;
    if (typeof input !== "number" || typeof output !== "number") return null;
    if (!Number.isFinite(input) || !Number.isFinite(output)) return null;
    const cacheRead = typeof raw.cacheRead === "number" && Number.isFinite(raw.cacheRead) ? raw.cacheRead : 0;
    const cacheWrite = typeof raw.cacheWrite === "number" && Number.isFinite(raw.cacheWrite) ? raw.cacheWrite : 0;
    return { input, output, cacheRead, cacheWrite };
}

function collect(out: Map<string, number>, provider: string, models: unknown): void {
    if (!Array.isArray(models)) return;
    for (const raw of models) {
        if (!isRecord(raw)) continue;
        const id = raw.id;
        if (typeof id !== "string" || !id) continue;
        const contextWindow = raw.contextWindow;
        if (typeof contextWindow !== "number" || !(contextWindow > 0)) continue;
        out.set(id, contextWindow);
        out.set(`${provider}/${id}`, contextWindow);
    }
}

function collectPrices(out: Map<string, ModelPrice>, provider: string, models: unknown): void {
    if (!Array.isArray(models)) return;
    for (const raw of models) {
        if (!isRecord(raw)) continue;
        const id = raw.id;
        if (typeof id !== "string" || !id) continue;
        const price = readModelPrice(raw.cost);
        if (!price) continue;
        out.set(id, price);
        out.set(`${provider}/${id}`, price);
    }
}

function readModelFiles(): { providers: Record<string, ProviderModels>; store: Record<string, ProviderModels> } {
    const dir = currentAgentDir();
    const providers: Record<string, ProviderModels> = {};
    const store: Record<string, ProviderModels> = {};
    try {
        const parsed: unknown = JSON.parse(readFileSync(join(dir, "models.json"), "utf8"));
        if (isRecord(parsed)) {
            const rawProviders = Object.getOwnPropertyDescriptor(parsed, "providers")?.value;
            if (isRecord(rawProviders)) {
                for (const [provider, value] of Object.entries(rawProviders)) {
                    if (!isRecord(value)) continue;
                    const models = value.models;
                    if (Array.isArray(models)) providers[provider] = { models };
                }
            }
        }
    } catch {
        /* 读不到 → 当作没有 */
    }
    try {
        const parsed: unknown = JSON.parse(readFileSync(join(dir, "models-store.json"), "utf8"));
        if (isRecord(parsed)) {
            for (const [provider, value] of Object.entries(parsed)) {
                if (!isRecord(value)) continue;
                const models = value.models;
                if (Array.isArray(models)) store[provider] = { models };
            }
        }
    } catch {
        /* 读不到 → 当作没有 */
    }
    return { providers, store };
}

/** 读两个模型文件建 modelId → contextWindow 映射(每次现读; models.json 会小改) */
export function getModelContextWindows(): Map<string, number> {
    const map = new Map<string, number>();
    const { providers, store } = readModelFiles();
    for (const [provider, v] of Object.entries(providers)) collect(map, provider, v?.models);
    for (const [provider, v] of Object.entries(store)) {
        if (v && typeof v === "object" && !Array.isArray(v)) collect(map, provider, v.models);
    }
    return map;
}

/** 普通对象形式(postMessage 序列化用) */
export function getModelContextWindowsObject(): Record<string, number> {
    return Object.fromEntries(getModelContextWindows());
}

/** 读两个模型文件建 modelId → 输入/输出单价映射（每百万 token，元） */
export function getModelPrices(): Map<string, ModelPrice> {
    const map = new Map<string, ModelPrice>();
    const { providers, store } = readModelFiles();
    for (const [provider, v] of Object.entries(providers)) collectPrices(map, provider, v?.models);
    for (const [provider, v] of Object.entries(store)) {
        if (v && typeof v === "object" && !Array.isArray(v)) collectPrices(map, provider, v.models);
    }
    return map;
}

export function getModelPricesObject(): Record<string, ModelPrice> {
    return Object.fromEntries(getModelPrices());
}

/** 按模型名/provider 查价目表（provider/id 优先，查不到用纯 id） */
export function findModelPrice(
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
