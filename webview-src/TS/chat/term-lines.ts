/**
 * term-lines.ts - 工具输出的行处理（命令文本 / 单行长度限制）
 *
 * 长单行（例如一整段 JSON / 压缩摘要）直接塞进 DOM 会拉出很长一条，
 * 这里按最大字符数切段：非末段末尾补 "..." 并换行，继续渲染剩余内容。
 */
import type { AnsiSegment } from "./ansi.js";

/** 前端显示用的单行上限（含末尾 ...；只影响显示，不改变工具真实输出） */
export const MAX_TOOL_OUTPUT_LINE_CHARS = 120;

export function commandLines(cmd: string): string[] {
    return cmd.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
}

/** 纯文本长行切段：每段 <= max，非末段末尾显示 "..." 后换行 */
export function wrapToolOutputLine(line: string, max = MAX_TOOL_OUTPUT_LINE_CHARS): string {
    if (line.length <= max || max <= 3) return line;
    const parts: string[] = [];
    let rest = line;
    while (rest.length > max) {
        parts.push(rest.slice(0, max - 3) + "...");
        rest = rest.slice(max - 3);
    }
    parts.push(rest);
    return parts.join("\n");
}

/** 带 ANSI 样式的长行切段（保留各段样式，样式随行延续） */
export function wrapToolOutputAnsi(
    line: AnsiSegment[],
    max = MAX_TOOL_OUTPUT_LINE_CHARS,
): AnsiSegment[] {
    const total = line.reduce((sum, seg) => sum + seg.text.length, 0);
    if (total <= max || max <= 3) return line;

    const out: AnsiSegment[] = [];
    let remaining = total;
    let lineUsed = 0;

    for (const seg of line) {
        let offset = 0;
        while (offset < seg.text.length) {
            const cap = remaining > max ? max - 3 : max;
            const room = cap - lineUsed;
            const take = Math.min(room, seg.text.length - offset);
            if (take > 0) {
                out.push({ text: seg.text.slice(offset, offset + take), style: seg.style });
                offset += take;
                remaining -= take;
                lineUsed += take;
            }
            if (lineUsed >= cap && remaining > 0) {
                out.push({ text: "...\n", style: seg.style });
                lineUsed = 0;
            }
        }
    }
    return out;
}
