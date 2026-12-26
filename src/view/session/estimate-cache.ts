/**
 * session/estimate-cache - 估算缓存的生命周期适配器
 *
 * 把"数据库路径 / 损坏重建 / 启动清理 / 降级为无缓存"从 SessionController 抽出来；
 * controller 只拿 cache（可能为 null）和 prune/close 两个动作。
 */
import { openEstimateStore } from "../../bridge/estimate/open.js";
import type { EstimateStore } from "../../bridge/estimate/store.js";
import { compactHome } from "../../utils/paths.js";
import { createVSLogger } from "../../logger.js";

const log = createVSLogger("estimate-cache");

export class EstimateCacheService {
    /** 打开失败时为 null，调用方按无缓存继续 */
    readonly store: EstimateStore | null;

    constructor(dbPath: string | null) {
        if (!dbPath) {
            log.info("globalStorage 路径不可用，跳过估算缓存");
            this.store = null;
            return;
        }
        let openedStore: EstimateStore | null = null;
        try {
            const opened = openEstimateStore(dbPath);
            openedStore = opened.store;
            if (opened.recoveredFrom) {
                log.warn(`估算缓存损坏，已重建(旧库备份: ${compactHome(opened.recoveredFrom)})`);
            }
            const removed = openedStore.pruneMissing();
            if (removed > 0) log.info(`估算缓存启动清理:${removed} 个已删除会话`);
        } catch (err) {
            log.warn(`估算缓存不可用(改用无缓存):${err instanceof Error ? err.message : String(err)}`);
            try {
                openedStore?.close();
            } catch {
                /* ignore */
            }
            openedStore = null;
        }
        this.store = openedStore;
    }

    pruneMissing(): void {
        if (!this.store) return;
        try {
            const removed = this.store.pruneMissing();
            if (removed > 0) log.info(`估算缓存清理完成:${removed} 个已删除会话`);
        } catch (err) {
            log.warn(`估算缓存清理失败:${err instanceof Error ? err.message : String(err)}`);
        }
    }

    close(): void {
        try {
            this.store?.close();
        } catch {
            /* ignore */
        }
    }
}
