/**
 * ls-parse - 解析 pi ls / find 工具输出（纯规则：两列切分 / 色调分类）
 *
 * 输出格式（pi 原生）：
 *   每行一个路径条目，目录带 `/` 后缀，隐藏路径以 `.` 开头
 *   末尾可选空行 + `[...]` 截断/上限提示
 *   ls 空目录 `(empty directory)`；find 无结果 `No files found matching pattern`
 */
export interface LsEntry {
    /** 原始显示名（目录保留 `/` 后缀） */
    name: string;
    isDir: boolean;
    hidden: boolean;
}

export interface LsParseResult {
    entries: LsEntry[];
    notes: string;
}

function parsePathListOutput(raw: string, emptySentinel: string): LsParseResult {
    const normalized = raw.replace(/\r\n?/g, "\n").replace(/\n$/, "");
    if (!normalized.trim()) return { entries: [], notes: "" };

    const lines = normalized.split("\n");
    let split = lines.length;
    for (let i = 0; i < lines.length; i++) {
        if (!lines[i].trim()) {
            split = i;
            break;
        }
    }
    const entryLines = lines.slice(0, split);

    // 空结果 sentinel 归入 notes，不画成条目
    if (entryLines.length === 1 && entryLines[0] === emptySentinel) {
        return { entries: [], notes: entryLines[0] };
    }

    const entries: LsEntry[] = entryLines.map((line) => ({
        name: line,
        isDir: line.endsWith("/"),
        hidden: line.split("/").some((seg) => seg.startsWith(".")),
    }));
    const notes = lines.slice(split).join("\n").trim();
    return { entries, notes };
}

export function parseLsOutput(raw: string): LsParseResult {
    return parsePathListOutput(raw, "(empty directory)");
}

export function parseFindOutput(raw: string): LsParseResult {
    return parsePathListOutput(raw, "No files found matching pattern");
}

/** 两列切分：从中间分界，左列 ceil(n/2)，右列剩余（保持原有顺序） */
export function splitLsColumns<T>(entries: T[]): { left: T[]; right: T[] } {
    const mid = Math.ceil(entries.length / 2);
    return { left: entries.slice(0, mid), right: entries.slice(mid) };
}

/** 两列配对成显示行：一行 = 左列第 i 个 + 右列第 i 个（缺省为 null） */
export interface LsRow {
    left: LsEntry;
    right: LsEntry | null;
}

export function buildLsRows(entries: LsEntry[]): LsRow[] {
    const { left, right } = splitLsColumns(entries);
    return left.map((entry, i) => ({ left: entry, right: right[i] ?? null }));
}

export type LsTone = "dir" | "hidden" | "file";

/** 颜色语义：隐藏优先（灰） > 目录（蓝） > 普通文件（不染色） */
export function lsEntryTone(entry: LsEntry): LsTone {
    if (entry.hidden) return "hidden";
    if (entry.isDir) return "dir";
    return "file";
}
