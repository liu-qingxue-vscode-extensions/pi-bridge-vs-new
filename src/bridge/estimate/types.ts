/**
 * estimate/types - 估算缓存的数据形状与窄端口
 *
 * 计算层(replay-estimate)只依赖这里的接口，不依赖 SQLite 实现；
 * SQLite 只是可替换的派生缓存实现。
 */
import type { TokenCounts } from "../token-estimate.js";

export interface CachedEstimateRow {
    entryId: string;
    blockKey: string;
    contentHash: string;
    counts: TokenCounts;
}

/** 估算缓存端口：计算层只需要读/批量写两块能力 */
export interface EstimateCache {
    get(
        sessionPath: string,
        entryId: string,
        blockKey: string,
        contentHash: string,
    ): TokenCounts | null;
    putMany(sessionPath: string, rows: CachedEstimateRow[]): void;
}
