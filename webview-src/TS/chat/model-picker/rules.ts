/**
 * model-picker/rules.ts - 模型/思考选择器纯规则（注释约定转单测）
 */
import type { ModelPrice } from "../../../../pub-type/backend-chat-msg/estimate.js";

/** 价格数字格式：0/非法 → "0"；小额多给小数位 */
export function formatPrice(v: number): string {
    if (!Number.isFinite(v) || v === 0) return "0";
    if (v < 0.001) return String(Number(v.toFixed(6)));
    if (v < 1) return String(Number(v.toFixed(4)));
    return String(Number(v.toFixed(2)));
}

/** 价格查找：优先 provider/model，再退回 model；模型为空返回 null */
export function priceForModel(
    model: string,
    provider: string,
    prices: Record<string, ModelPrice>,
): ModelPrice | null {
    if (!model) return null;
    return (provider ? prices[`${provider}/${model}`] : undefined) ?? prices[model] ?? null;
}

/** 模型按钮显示格式：`模型名 (供应商)`；无模型空串 */
export function formatModelLabel(model: string, provider: string): string {
    if (!model) return "";
    return provider ? `${model} (${provider})` : model;
}

/** 思考深度按钮显示格式：不翻译，直接用 pi 的协议枚举值 thinking: xxx */
export function formatThinkingLabel(level: string): string {
    return level ? `thinking: ${level}` : "";
}

export interface AnchorRectLike {
    left: number;
    top: number;
    bottom: number;
}

export interface BoxSizeLike {
    width: number;
    height: number;
}

/**
 * 弹层定位：水平夹在视口内（左边 4px / 右边 6px 余量）；
 * 默认向上弹（底边贴按钮顶边 + gap），上方空间不足时改向下弹。
 */
export function computePopupPosition(
    anchor: AnchorRectLike,
    box: BoxSizeLike,
    viewportWidth: number,
    viewportHeight: number,
    gap: number,
): { left: number; top: number; flipped: boolean } {
    const left = Math.max(4, Math.min(anchor.left, viewportWidth - box.width - 6));
    const above = anchor.top - box.height - gap;
    if (above < 4) {
        return {
            left,
            top: Math.min(viewportHeight - box.height - 6, anchor.bottom + gap),
            flipped: true,
        };
    }
    return { left, top: Math.max(4, above), flipped: false };
}
