/**
 * bash-heredoc - 识别 bash 命令里的 heredoc，把正文渲染成内嵌代码块
 *
 * 识别标记：`<<'DELIM'` / `<<"DELIM"` / `<<-DELIM` / `<<DELIM`；
 * 正文从下一行开始直到 DELIM 行结束（头尾都保留展示）。
 * 语言推断：python 命令 → python；有 > / >> 目标文件 → 按扩展名推断；否则 plain text。
 */
export type BashCommandBlock =
    | { kind: "line"; text: string }
    | { kind: "code"; lang: string; code: string };

const HEREDOC_RE = /<<-?\s*(?:'([^']+)'|"([^"]+)"|\\?([A-Za-z_][A-Za-z0-9_]*))/;
const LANG_BY_EXT: Record<string, string> = {
    ts: "typescript",
    tsx: "typescript",
    js: "javascript",
    jsx: "javascript",
    mjs: "javascript",
    cjs: "javascript",
    py: "python",
    json: "json",
    md: "markdown",
    markdown: "markdown",
    sh: "shellscript",
    bash: "shellscript",
    zsh: "shellscript",
    css: "css",
    html: "html",
    htm: "html",
    yml: "yaml",
    yaml: "yaml",
    rs: "rust",
    go: "go",
    java: "java",
    c: "c",
    h: "c",
    cpp: "cpp",
    cc: "cpp",
    hpp: "cpp",
    php: "php",
    rb: "ruby",
    lua: "lua",
    sql: "sql",
    xml: "xml",
    diff: "diff",
    patch: "diff",
    toml: "toml",
    ini: "ini",
};

function heredocDelimiter(line: string): string | null {
    const m = HEREDOC_RE.exec(line);
    if (!m) return null;
    return m[1] || m[2] || m[3] || null;
}

function inferLanguage(header: string): string {
    const before = header.slice(0, header.search(HEREDOC_RE));
    if (/\bpython(?:3(?:\.\d+)?)?\b/.test(before)) return "python";
    const redirect = /(?:>>?|\btee\s+(?:-a\s+)?)\s*(?:"([^"]+)"|'([^']+)'|([^\s;&|<>]+))/.exec(header);
    const target = redirect ? redirect[1] || redirect[2] || redirect[3] || "" : "";
    const ext = /\.([A-Za-z0-9]+)$/.exec(target)?.[1]?.toLowerCase() ?? "";
    if (ext && LANG_BY_EXT[ext]) return LANG_BY_EXT[ext];
    if (/\b(?:node|bun|deno)\b/.test(before)) return "javascript";
    if (/\b(?:bash|sh|zsh)\b/.test(before)) return "shellscript";
    return "text";
}

/** 把 heredoc 头部里前置的 && / || / ; 拆行（保留操作符在上一行末尾，不拆管道） */
function splitHeaderLine(line: string): string[] {
    const out: string[] = [];
    let start = 0;
    let quote: string | null = null;
    let i = 0;
    while (i < line.length) {
        const ch = line[i];
        if (quote) {
            if (ch === "\\" && quote !== "'") {
                i += 2;
                continue;
            }
            if (ch === quote) quote = null;
            i++;
            continue;
        }
        if (ch === "'" || ch === '"' || ch === "`") {
            quote = ch;
            i++;
            continue;
        }
        if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) break;
        const two = line.slice(i, i + 2);
        if (two === "&&" || two === "||") {
            out.push(line.slice(start, i + 2).trimEnd());
            i += 2;
            while (i < line.length && /\s/.test(line[i])) i++;
            start = i;
            continue;
        }
        if (ch === ";") {
            out.push(line.slice(start, i + 1).trimEnd());
            i++;
            while (i < line.length && /\s/.test(line[i])) i++;
            start = i;
            continue;
        }
        i++;
    }
    const tail = line.slice(start).trim();
    if (tail) out.push(tail);
    return out.length ? out : [line];
}

export function splitHeredocLines(lines: string[]): BashCommandBlock[] {
    const out: BashCommandBlock[] = [];
    let i = 0;
    while (i < lines.length) {
        const delimiter = heredocDelimiter(lines[i]);
        if (delimiter) {
            let end = i + 1;
            while (end < lines.length && lines[end].trim() !== delimiter) end++;
            if (end < lines.length) {
                const headerLines = splitHeaderLine(lines[i]);
                for (const h of headerLines) out.push({ kind: "line", text: h });
                out.push({
                    kind: "code",
                    lang: inferLanguage(lines[i]),
                    code: lines.slice(i + 1, end).join("\n"),
                });
                out.push({ kind: "line", text: lines[end] }); // 结束符保留展示
                i = end + 1;
                continue;
            }
        }
        out.push({ kind: "line", text: lines[i] });
        i++;
    }
    return out;
}
