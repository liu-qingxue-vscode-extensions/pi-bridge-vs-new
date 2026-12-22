/**
 * 块级估算数据（不依赖模型返回 usage，由本地估算器算出）
 *   · 每个视觉块按类型只填自己需要的字段，其余为 null
 *   · 用户/紫色/蓝色：input + cost
 *   · 思考：thinking + cost
 *   · 正文：output + cost
 *   · 工具：input（结果输入）+ output（调用输出）+ cost
 *   · cost 单位元；拿不到模型价目表时为 null
 */
export interface EstimateData {
    input: number | null;
    output: number | null;
    thinking: number | null;
    cost: number | null;
}

/** 模型价目表（每百万 token 的价格，单位元） */
export interface ModelPrice {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
}
