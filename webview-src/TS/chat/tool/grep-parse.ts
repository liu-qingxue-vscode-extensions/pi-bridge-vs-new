/**
 * grep-parse - 解析 pi grep 工具输出文本为表格行
 *
 * 输出格式（pi 原生）：
 *   匹配行   `相对路径:行号: 内容`
 *   上下文行 `相对路径-行号- 内容`
 *   其余行（空行/截断提示/No matches found）归入 notes
 */
export interface GrepRow {
    file: string;
    line: number;
    text: string;
    context: boolean;
}

export interface GrepParseResult {
    rows: GrepRow[];
    notes: string;
}

export function parseGrepOutput(raw: string): GrepParseResult {
    const rows: GrepRow[] = [];
    const notes: string[] = [];
    const normalized = raw.replace(/\r\n?/g, "\n");
    for (const line of normalized.split("\n")) {
        if (!line.trim()) continue;
        const match = /^(.*?):(\d+): ?(.*)$/.exec(line);
        if (match) {
            rows.push({ file: match[1], line: Number(match[2]), text: match[3], context: false });
            continue;
        }
        const ctx = /^(.*?)-(\d+)- ?(.*)$/.exec(line);
        if (ctx) {
            rows.push({ file: ctx[1], line: Number(ctx[2]), text: ctx[3], context: true });
            continue;
        }
        notes.push(line);
    }
    return { rows, notes: notes.join("\n") };
}
