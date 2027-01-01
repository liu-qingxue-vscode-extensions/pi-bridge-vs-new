/**
 * patch-summary - 把帧 patch 压缩成适合讨论上下文的一行行摘要
 *
 * 输出尽量短：文件路径 + 行范围或新建/删除/重命名说明。
 */
export interface PatchFileSummary {
    file: string;
    kind: "added" | "deleted" | "modified" | "renamed";
    ranges: string[];
    lineCount: number;
}

function fmtRange(start: number, count: number): string {
    if (count <= 1) return `${start}`;
    return `${start}-${start + count - 1}`;
}

export function summarizePatch(patch: string): PatchFileSummary[] {
    const out: PatchFileSummary[] = [];
    let cur: PatchFileSummary | null = null;
    const flush = () => {
        if (!cur) return;
        cur.ranges = [...new Set(cur.ranges)];
        out.push(cur);
        cur = null;
    };
    for (const line of patch.split(/\r?\n/)) {
        if (line.startsWith("diff --git ")) {
            flush();
            const m = /^diff --git a\/(.*?) b\/(.*)$/.exec(line);
            const file = m ? m[2] : line.slice("diff --git ".length).trim();
            cur = { file, kind: "modified", ranges: [], lineCount: 0 };
            continue;
        }
        if (!cur) continue;
        if (line.startsWith("new file mode")) {
            cur.kind = "added";
        } else if (line.startsWith("deleted file mode")) {
            cur.kind = "deleted";
        } else if (line.startsWith("rename to ")) {
            cur.file = line.slice("rename to ".length).trim();
            cur.kind = "renamed";
        } else if (line.startsWith("@@ ")) {
            const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
            if (!m) continue;
            const oldStart = Number(m[1]);
            const oldCount = m[2] === undefined ? 1 : Number(m[2]);
            const newStart = Number(m[3]);
            const newCount = m[4] === undefined ? 1 : Number(m[4]);
            if (newCount > 0) cur.ranges.push(fmtRange(newStart, newCount));
            else if (oldCount > 0) cur.ranges.push(fmtRange(oldStart, oldCount));
        } else if (cur.kind === "added" && line.startsWith("+") && !line.startsWith("+++")) {
            cur.lineCount += 1;
        }
    }
    flush();
    return out;
}

export function formatPatchSummaryLines(patch: string, maxRanges = 3): string[] {
    return summarizePatch(patch).map((f) => {
        if (f.kind === "added") return `${f.file}（新建，${f.lineCount} 行）`;
        if (f.kind === "deleted") return `${f.file}（删除）`;
        const ranges =
            f.ranges.length > maxRanges
                ? `${f.ranges.slice(0, maxRanges).join(",")}…`
                : f.ranges.join(",");
        const suffix = f.kind === "renamed" ? "（重命名）" : "";
        return ranges ? `${f.file}:${ranges}${suffix}` : `${f.file}${suffix}`;
    });
}

/** 截断取头（单行化 + 长度上限） */
export function truncateDescription(text: string | null | undefined, max = 80): string {
    if (typeof text !== "string") return "";
    const flat = text.replace(/\s+/g, " ").trim();
    if (!flat) return "";
    return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

export interface PatchDisplayFile {
    file: string;
    /** 去掉 git 元信息与 @@ hunk 头后的 diff 正文行 */
    lines: string[];
}

/** 把原始 git patch 清理成适合评论卡片展示的 diff：去 header/index/@@/no-newline 元信息 */
export function parsePatchForDisplay(patch: string): PatchDisplayFile[] {
    const out: PatchDisplayFile[] = [];
    let cur: PatchDisplayFile | null = null;
    const flush = () => {
        if (cur) {
            while (cur.lines.length > 0 && cur.lines[cur.lines.length - 1] === "") cur.lines.pop();
            out.push(cur);
            cur = null;
        }
    };
    for (const line of patch.split(/\r?\n/)) {
        if (line.startsWith("diff --git ")) {
            flush();
            const m = /^diff --git a\/(.*?) b\/(.*)$/.exec(line);
            const file = m ? m[2] : line.slice("diff --git ".length).trim();
            cur = { file, lines: [] };
            continue;
        }
        if (!cur) continue;
        if (
            line.startsWith("index ") ||
            line.startsWith("--- ") ||
            line.startsWith("+++ ") ||
            line.startsWith("new file mode") ||
            line.startsWith("deleted file mode") ||
            line.startsWith("similarity index") ||
            line.startsWith("rename from ") ||
            line.startsWith("rename to ") ||
            line.startsWith("old mode") ||
            line.startsWith("new mode") ||
            line.startsWith("\\ No newline at end of file") ||
            line.startsWith("@@ ")
        ) {
            continue;
        }
        cur.lines.push(line);
    }
    flush();
    return out;
}
