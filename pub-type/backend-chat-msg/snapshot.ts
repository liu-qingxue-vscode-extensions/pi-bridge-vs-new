/** 一条通知的[前端镜像](与插件端 Notice 同构;前端不跨包 import ) */
export interface UiNotice {
    id: number;
    text: string;
    level: string;
    time: number;
}
export interface Usage {
    input?: number;
    output?: number;
    cacheRead?: number;
    totalTokens?: number;
    cost?: { total?: number };
}