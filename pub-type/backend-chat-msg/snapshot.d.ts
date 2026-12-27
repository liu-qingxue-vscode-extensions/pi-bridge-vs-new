/** 通知级别(决定图标与颜色), 与 pi 的 notifyType 一一对应 */
export type NoticeLevel = "info" | "success" | "warn" | "error";

/** 一条通知的[前端镜像](与插件端 Notice 同构;前端不跨包 import ) */
export interface UiNotice {
    id: number;
    text: string;
    level: NoticeLevel;
    time: number;
}
/** 会话累计用量（顶部状态行：本会话累计 cost / output / cache 命中率；含压缩/工具/usage 条目） */
export interface SessionUsage {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    totalTokens: number;
    cost: number;
}

/** 会话累计用量推送：live=true 表示运行中新增（费用飘点用），false=重放/切换/重建基线 */
export interface SessionUsageUpdate {
    usage: SessionUsage;
    live: boolean;
}

/**
 * token 用量(来自 message_end / turn_end 的 message.usage)
 * 实测字段:input / output / cacheRead / cacheWrite / reasoning / totalTokens / cost
 * totalTokens = input + output + cacheRead + cacheWrite(正好是上下文占用量 )
 */
export interface Usage {
    input?: number;
    output?: number;
    cacheRead?: number;
    cacheWrite?: number;
    /** cacheWrite 中 1 小时保留的部分（仅部分模型报告） */
    cacheWrite1h?: number;
    reasoning?: number;
    /** imageOutput 是 output 的子集（仅部分模型报告） */
    imageOutput?: number;
    totalTokens?: number;
    cost?: {
        input?: number;
        output?: number;
        cacheRead?: number;
        cacheWrite?: number;
        total?: number;
        /** true = 模型返回的真实账单；否则按价目表估算 */
        totalFromProvider?: boolean;
    };
}