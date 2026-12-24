/**
 * tour-trace - 用 Git diff 把旧帧的行号/路径推导到当前真实文件
 *
 * 旧 commit 的文件 ↔ 当前工作区文件做 diff：
 *   · 改动块不覆盖目标行 → 按块位移算出新行号
 *   · 覆盖目标行 → 先尝试在文件里精确搜索旧代码块；找不到就判失效
 *   · rename 由 git -M 探测（没有则判失效）
 */
import type { FrameResolution, TourStep } from "./tour-types.js";
import {
    commitExists,
    contentLines,
    diffSinceCommit,
    normalizeStepFile,
    readWorkingFile,
    snapshotFile,
} from "./tour-git.js";

interface DiffHunk {
    oldStart: number;
    oldCount: number;
    newStart: number;
    newCount: number;
}

interface DiffEntry {
    oldPath: string;
    newPath: string;
    deleted: boolean;
    hunks: DiffHunk[];
}

function stripPrefix(p: string): string {
    return p.replace(/^[ab]\//, "");
}

function parseDiff(text: string): DiffEntry[] {
    const entries: DiffEntry[] = [];
    let cur: DiffEntry | null = null;
    const push = () => {
        if (cur) entries.push(cur);
        cur = null;
    };
    for (const line of text.split(/\r?\n/)) {
        if (line.startsWith("diff --git ")) {
            push();
            const m = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
            cur = { oldPath: m ? m[1] : "", newPath: m ? m[2] : "", deleted: false, hunks: [] };
            continue;
        }
        if (!cur) continue;
        if (line.startsWith("rename from ")) {
            cur.oldPath = line.slice("rename from ".length).trim();
            continue;
        }
        if (line.startsWith("rename to ")) {
            cur.newPath = line.slice("rename to ".length).trim();
            continue;
        }
        if (line.startsWith("deleted file mode ")) {
            cur.deleted = true;
            continue;
        }
        if (line.startsWith("--- ")) {
            const p = line.slice(4).trim();
            if (p === "/dev/null") {
                cur.deleted = true;
                cur.oldPath = "";
            } else if (p.startsWith("a/")) cur.oldPath = stripPrefix(p);
            continue;
        }
        if (line.startsWith("+++ ")) {
            const p = line.slice(4).trim();
            if (p === "/dev/null") {
                cur.deleted = true;
                cur.newPath = "";
            } else if (p.startsWith("b/")) cur.newPath = stripPrefix(p);
            continue;
        }
        if (line.startsWith("@@ ")) {
            const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
            if (!m) continue;
            cur.hunks.push({
                oldStart: Number(m[1]),
                oldCount: m[2] === undefined ? 1 : Number(m[2]),
                newStart: Number(m[3]),
                newCount: m[4] === undefined ? 1 : Number(m[4]),
            });
            continue;
        }
    }
    push();
    return entries;
}

function findSequence(haystack: string[], needle: string[]): number[] {
    const hits: number[] = [];
    if (needle.length === 0 || needle.length > haystack.length) return hits;
    for (let i = 0; i + needle.length <= haystack.length; i++) {
        let ok = true;
        for (let j = 0; j < needle.length; j++) {
            if (haystack[i + j] !== needle[j]) {
                ok = false;
                break;
            }
        }
        if (ok) hits.push(i);
    }
    return hits;
}

/** 改动块覆盖目标行时，拿旧 commit 里的原始代码块在当前文件精确搜索 */
function searchMovedBlock(
    workspaceRoot: string,
    step: TourStep,
    currentFile: string,
    currentLines: string[],
): { line: number; endLine: number } | undefined {
    const oldContent = snapshotFile(workspaceRoot, step.commit, step.file);
    if (oldContent === undefined) return undefined;
    const oldLines = contentLines(oldContent);
    const l = step.line;
    const r = step.endLine ?? step.line;
    if (l < 1 || r > oldLines.length) return undefined;
    const block = oldLines.slice(l - 1, r);
    if (block.length === 0) return undefined;
    const hits = findSequence(currentLines, block);
    if (hits.length === 0) return undefined;
    let best = hits[0];
    let bestDist = Math.abs(best - (l - 1));
    for (const hit of hits.slice(1)) {
        const dist = Math.abs(hit - (l - 1));
        if (dist < bestDist) {
            best = hit;
            bestDist = dist;
        }
    }
    return { line: best + 1, endLine: best + block.length };
}

/** 把一帧从它绑定的 commit 推导到当前真实文件位置 */
export function resolveFrame(workspaceRoot: string, step: TourStep): FrameResolution {
    const oldFile = normalizeStepFile(step.file);
    const l = step.line;
    const r = step.endLine ?? step.line;
    if (!Number.isInteger(l) || l < 1 || r < l) {
        return { ok: false, reason: "帧的行号数据不合法" };
    }
    if (!commitExists(workspaceRoot, step.commit)) {
        return { ok: false, reason: `Git 提交 ${step.commit.slice(0, 7)} 已不存在` };
    }

    let entries: DiffEntry[];
    try {
        entries = parseDiff(diffSinceCommit(workspaceRoot, step.commit));
    } catch {
        return { ok: false, reason: "无法读取 Git diff" };
    }
    const entry = entries.find((e) => stripPrefix(e.oldPath) === oldFile || stripPrefix(e.newPath) === oldFile);

    let currentFile = oldFile;
    let hunks: DiffHunk[] = [];
    if (entry) {
        if (entry.deleted && !entry.newPath) {
            return { ok: false, reason: "文件已被删除" };
        }
        currentFile = stripPrefix(entry.newPath || entry.oldPath);
        hunks = entry.hunks;
    }

    const content = readWorkingFile(workspaceRoot, currentFile);
    if (content === undefined) {
        return { ok: false, reason: `当前文件不存在: ${currentFile}` };
    }
    const currentLines = contentLines(content);
    if (currentLines.length === 0) {
        return { ok: false, reason: "当前文件为空" };
    }

    let shift = 0;
    let touched = false;
    for (const h of hunks) {
        if (h.oldCount === 0) {
            const pos = h.oldStart; // 插在旧第 pos 行之后
            if (pos < l) shift += h.newCount;
            else if (pos >= l && pos < r) {
                touched = true;
                break;
            } else if (pos >= r) {
                break;
            }
            continue;
        }
        const oldEnd = h.oldStart + h.oldCount - 1;
        if (h.oldStart <= r && oldEnd >= l) {
            touched = true;
            break;
        }
        if (oldEnd < l) shift += h.newCount - h.oldCount;
        else if (h.oldStart > r) break;
    }

    if (touched) {
        const moved = searchMovedBlock(workspaceRoot, step, currentFile, currentLines);
        if (!moved) {
            return { ok: false, reason: "对应代码已被修改或删除" };
        }
        return {
            ok: true,
            file: currentFile,
            line: moved.line,
            endLine: moved.endLine,
            relocated: currentFile !== oldFile || moved.line !== l || moved.endLine !== r,
        };
    }

    const newL = l + shift;
    const newR = r + shift;
    if (newL < 1 || newR > currentLines.length) {
        return { ok: false, reason: "重定位后的行号超出当前文件范围" };
    }
    return {
        ok: true,
        file: currentFile,
        line: newL,
        endLine: newR,
        relocated: currentFile !== oldFile || newL !== l || newR !== r,
    };
}
