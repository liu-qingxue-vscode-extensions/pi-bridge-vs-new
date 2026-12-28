/**
 * cache-miss - 复刻 pi 的 prompt cache 未命中检测（基于 RPC message/entry 原始数据）
 *
 * 算法与 pi interactive-mode 的 detectCacheMiss / cacheMissNoticeText 对齐：
 *   · 首次请求、无 cache 活动、miss <= 1024 tokens 噪声下限 → 不报
 *   · 通知阈值：missedTokens >= 20000 或 missedCost >= 0.1
 *   · 区分 model switch / idle >= 5 分钟 / 普通 cache miss
 */
export interface CacheMiss {
    missedTokens: number;
    missedCost: number;
    idleMs: number;
    modelChanged: boolean;
}

export interface CacheMissPrev {
    promptTokens: number;
    modelKey: string;
    timestamp: number;
    reportedCache: boolean;
}

export interface CacheMissUsage {
    input: number;
    cacheRead: number;
    cacheWrite: number;
    costInput: number;
    costCacheRead: number;
    costCacheWrite: number;
}

function isRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}

function num(v: unknown): number {
    return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function readUsage(raw: unknown): CacheMissUsage {
    const u = isRecord(raw) ? raw : {};
    const cost = isRecord(u.cost) ? u.cost : {};
    return {
        input: num(u.input),
        cacheRead: num(u.cacheRead),
        cacheWrite: num(u.cacheWrite),
        costInput: num(cost.input),
        costCacheRead: num(cost.cacheRead),
        costCacheWrite: num(cost.cacheWrite),
    };
}

function promptTokensOf(u: CacheMissUsage): number {
    return u.input + u.cacheRead + u.cacheWrite;
}

function servedModelKey(msg: Record<string, unknown>): string {
    const provider = typeof msg.provider === "string" ? msg.provider : "";
    const model = typeof msg.model === "string" ? msg.model : "";
    const responseModel = typeof msg.responseModel === "string" && msg.responseModel ? msg.responseModel : model;
    return `${provider}/${responseModel}`;
}

function detectMiss(
    prev: CacheMissPrev | undefined,
    msg: Record<string, unknown>,
    fallbackCacheReadPrice: number,
): CacheMiss | undefined {
    const usage = readUsage(msg.usage);
    const promptTokens = promptTokensOf(usage);
    if (!prev || promptTokens <= 0) return undefined;
    if (usage.cacheRead + usage.cacheWrite === 0 && !prev.reportedCache) return undefined;

    const missedTokens = Math.min(prev.promptTokens, promptTokens) - usage.cacheRead;
    if (missedTokens <= 1024) return undefined;

    const paidTokens = usage.input + usage.cacheWrite;
    const paidPerToken = paidTokens > 0 ? (usage.costInput + usage.costCacheWrite) / paidTokens : 0;
    const readPerToken =
        usage.cacheRead > 0
            ? usage.costCacheRead / usage.cacheRead
            : Math.max(0, fallbackCacheReadPrice) / 1_000_000;

    return {
        missedTokens,
        missedCost: missedTokens * Math.max(0, paidPerToken - readPerToken),
        idleMs: Math.max(0, num(msg.timestamp) - prev.timestamp),
        modelChanged: servedModelKey(msg) !== prev.modelKey,
    };
}

function asPrevious(msg: Record<string, unknown>, reportedCache: boolean): CacheMissPrev | undefined {
    const usage = readUsage(msg.usage);
    const promptTokens = promptTokensOf(usage);
    if (promptTokens <= 0) return undefined;
    return {
        promptTokens,
        modelKey: servedModelKey(msg),
        timestamp: num(msg.timestamp),
        reportedCache: reportedCache || usage.cacheRead + usage.cacheWrite > 0,
    };
}

export type CacheReadPriceLookup = (provider: string, model: string) => number | undefined;

export class CacheMissTracker {
    private prev: CacheMissPrev | undefined;

    constructor(private readonly readPrice?: CacheReadPriceLookup) {}

    reset(): void {
        this.prev = undefined;
    }

    /** entry_appended：compaction/branch_summary 重置上下文；cache_warm 刷新上次请求基线 */
    onEntry(entry: unknown): void {
        if (!isRecord(entry)) return;
        if (entry.type === "compaction" || entry.type === "branch_summary") {
            this.prev = undefined;
            return;
        }
        if (entry.type !== "usage" || entry.kind !== "cache_warm") return;
        const usage = readUsage(entry.usage);
        const promptTokens = promptTokensOf(usage);
        if (promptTokens <= 0) return;
        const provider = typeof entry.provider === "string" ? entry.provider : "";
        const model = typeof entry.model === "string" ? entry.model : "";
        const ts = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : num(entry.timestamp);
        this.prev = {
            promptTokens,
            modelKey: `${provider}/${model}`,
            timestamp: Number.isFinite(ts) ? ts : 0,
            reportedCache: true,
        };
    }

    /** assistant message_end：检测本次是否明显 cache miss，然后更新“上次请求”状态 */
    onAssistantMessage(message: unknown): CacheMiss | undefined {
        if (!isRecord(message)) return undefined;
        const usage = readUsage(message.usage);
        let fallbackPrice = 0;
        if (usage.cacheRead <= 0 && this.readPrice) {
            const provider = typeof message.provider === "string" ? message.provider : "";
            const model = typeof message.model === "string" ? message.model : "";
            fallbackPrice = this.readPrice(provider, model) ?? 0;
        }
        const miss = detectMiss(this.prev, message, fallbackPrice);
        this.prev = asPrevious(message, this.prev?.reportedCache ?? false) ?? this.prev;
        return miss;
    }
}

export function formatCacheMissTokens(count: number): string {
    if (count < 1_000) return count.toString();
    if (count < 10_000) return `${(count / 1_000).toFixed(1)}k`;
    if (count < 1_000_000) return `${Math.round(count / 1_000)}k`;
    if (count < 10_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
    return `${Math.round(count / 1_000_000)}M`;
}

/** 与 pi TUI 一致：低于阈值返回 null；否则生成 warning 文案（金额沿用配置价目表单位：人民币） */
export function cacheMissNoticeText(miss: CacheMiss): string | null {
    if (miss.missedTokens < 20_000 && miss.missedCost < 0.1) return null;
    const cost = miss.missedCost >= 0.01 ? ` (~¥${miss.missedCost.toFixed(2)})` : "";
    const reBilled = `${formatCacheMissTokens(miss.missedTokens)} tokens re-billed${cost}`;
    let label = "Cache miss";
    if (miss.modelChanged) label = "Cache miss after model switch";
    else if (miss.idleMs >= 5 * 60 * 1000) {
        label = `Cache miss after ${Math.round(miss.idleMs / 60_000)}m idle`;
    }
    return `${label}: ${reBilled}`;
}
