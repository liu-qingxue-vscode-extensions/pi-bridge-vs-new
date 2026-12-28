/**
 * default-format - 默认渲染器的参数紧凑展示纯规则
 *   · 字符串超过 12 字符截断显示 ...
 *   · 列表只显示第一个，后续显示 ...
 *   · 截断提示的 title 保存完整内容
 */
export const ARG_STRING_MAX = 12;

export interface TruncatedText {
    text: string;
    truncated: boolean;
    full: string;
}

export function truncateArgString(value: string, max = ARG_STRING_MAX): TruncatedText {
    const chars = Array.from(value);
    if (chars.length <= max) return { text: value, truncated: false, full: value };
    return { text: chars.slice(0, max).join(""), truncated: true, full: value };
}

export interface ListPreview<T> {
    first: T | undefined;
    restCount: number;
    truncated: boolean;
}

/** 列表只展示第一个；后续折叠成省略号（通过 title 看完整内容） */
export function previewList<T>(list: T[]): ListPreview<T> {
    return {
        first: list[0],
        restCount: Math.max(0, list.length - 1),
        truncated: list.length > 1,
    };
}

/** 紧凑值的完整文本（用于省略号的原生 title） */
export function fullJsonText(value: unknown): string {
    try {
        const text = JSON.stringify(value, null, 2);
        return text ?? String(value);
    } catch {
        return String(value);
    }
}
