/** 一条通知的[前端镜像](与插件端 Notice 同构;前端不跨包 import ) */
export interface UiNotice {
    id: number;
    text: string;
    level: string;
    time: number;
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
    reasoning?: number;
    totalTokens?: number;
    cost?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number; total?: number };
}