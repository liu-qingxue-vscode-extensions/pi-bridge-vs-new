/**
 * display-optimizer.ts - 前端只读展示优化器（不改原始数据，只影响界面显示）
 *
 * 路径规则：路径在当前 cwd 下面 → 相对路径；否则 → 绝对路径。
 * read 范围规则：offset（起始行，1-based）+ limit（最大行数）→ 人类可读的行范围文案。
 */

function toSlash(p: string): string {
    return p.replace(/\\/g, "/");
}

function isAbsolutePath(p: string): boolean {
    const s = toSlash(p);
    return s.startsWith("/") || /^[A-Za-z]:\//.test(s);
}

/** 规范化绝对路径：处理 ./ 与 ../，去掉多余斜杠；Windows 盘符保留 `C:/...` */
function normalizeAbsolute(p: string): string {
    const s = toSlash(p);
    const win = /^[A-Za-z]:\//.test(s);
    const drive = win ? s.slice(0, 2) : "";
    const rest = win ? s.slice(2) : s;
    const segments: string[] = [];
    for (const seg of rest.split("/")) {
        if (!seg || seg === ".") continue;
        if (seg === "..") {
            segments.pop();
            continue;
        }
        segments.push(seg);
    }
    const joined = segments.join("/");
    return win ? `${drive}/${joined}` : `/${joined}`;
}

function cwdPrefix(cwd: string): string {
    if (cwd === "/") return "/";
    if (/^[A-Za-z]:\/$/.test(cwd)) return cwd;
    return cwd + "/";
}

function isUnderCwd(target: string, cwd: string): boolean {
    const win = /^[A-Za-z]:\//.test(target) || /^[A-Za-z]:\//.test(cwd);
    const t = win ? target.toLowerCase() : target;
    const c = win ? cwd.toLowerCase() : cwd;
    return t === c || t.startsWith(cwdPrefix(c));
}

/** 相对于 baseDir 解析成规范化绝对路径（用于判断/跳转；不用于展示） */
export function resolveAbsolutePath(filePath: string, cwd: string): string {
    if (!filePath) return filePath;
    const rawSlash = toSlash(filePath);
    if (rawSlash.startsWith("~")) return filePath;
    if (isAbsolutePath(filePath)) return normalizeAbsolute(filePath);
    if (cwd && isAbsolutePath(cwd)) return normalizeAbsolute(normalizeAbsolute(cwd) + "/" + rawSlash);
    return filePath;
}

/** 路径（按 cwd 解析后）是否位于任一工作区根目录内 */
export function isPathInsideWorkspace(filePath: string, cwd: string, workspaceRoots: string[]): boolean {
    const abs = resolveAbsolutePath(filePath, cwd);
    if (!isAbsolutePath(abs) || !workspaceRoots.length) return false;
    const norm = normalizeAbsolute(abs);
    return workspaceRoots.some((root) => root && isAbsolutePath(root) && isUnderCwd(norm, normalizeAbsolute(root)));
}

/**
 * 展示用路径：
 *   · 绝对路径在 cwd 下 → 相对 cwd 的路径
 *   · 相对路径按 cwd 解析后再按上面规则（cwd 未知时保留相对路径）
 *   · 不在 cwd 下 → 规范化绝对路径
 *   · `~` 开头的路径原样保留（前端不知道真实家目录，不猜）
 */
export function optimizeDisplayPath(filePath: string, cwd: string): string {
    const raw = filePath;
    if (!raw) return raw;
    const rawSlash = toSlash(raw);
    if (rawSlash.startsWith("~")) return raw;

    const normCwd = cwd && isAbsolutePath(cwd) ? normalizeAbsolute(cwd) : null;
    let abs: string | null = null;
    if (isAbsolutePath(raw)) {
        abs = normalizeAbsolute(raw);
    } else if (normCwd) {
        abs = normalizeAbsolute(normCwd + "/" + rawSlash);
    }
    if (!abs) return raw.replace(/^\.\//, "");

    if (normCwd && isUnderCwd(abs, normCwd)) {
        const prefix = cwdPrefix(normCwd);
        return abs.slice(prefix.length) || ".";
    }
    return abs;
}

function parseLineNumber(value: unknown): number | null {
    let v = value;
    if (typeof v === "string" && v.trim() !== "") v = Number(v);
    if (typeof v !== "number" || !Number.isFinite(v)) return null;
    return Math.floor(v);
}

/**
 * read 工具的范围文案（offset=起始行 1-based，limit=最多行数）：
 *   · offset + limit：`第 64-81 行`（只读一行时 `第 64 行`）
 *   · 只有 offset：`第 64 行起`
 *   · 只有 limit：`前 18 行`
 *   · 都没给：空串（不追加）
 */
export function formatReadRange(args: unknown): string {
    if (!args || typeof args !== "object") return "";
    const a = args as { offset?: unknown; limit?: unknown };
    const hasOffset = a.offset !== undefined && a.offset !== null;
    const hasLimit = a.limit !== undefined && a.limit !== null;
    if (!hasOffset && !hasLimit) return "";

    const start = hasOffset ? parseLineNumber(a.offset) : 1;
    if (start === null || start < 1) return "";
    if (!hasLimit) return `第 ${start} 行起`;
    const count = parseLineNumber(a.limit);
    if (count === null || count < 1) return "";
    if (!hasOffset) return `前 ${count} 行`;
    const end = start + count - 1;
    return end === start ? `第 ${start} 行` : `第 ${start}-${end} 行`;
}
