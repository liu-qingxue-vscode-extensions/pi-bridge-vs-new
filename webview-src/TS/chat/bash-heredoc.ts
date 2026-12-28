/**
 * bash-heredoc - 识别 bash 命令里的 Python heredoc，切成可内嵌代码块的展示片段
 *
 * 仅处理 `python/python3 ... <<'DELIM' ... DELIM` 形式；其余 heredoc 保持原行。
 */
export type BashCommandBlock =
    | { kind: "line"; text: string }
    | { kind: "python"; code: string };

const HEREDOC_RE = /<<-?\s*(?:'([^']+)'|"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))/;
const PYTHON_CMD_RE = /\bpython(?:3(?:\.\d+)?)?\b/;
/** 纯 python heredoc 命令（没有前置其他命令） */
const PURE_PYTHON_LINE_RE = /^\s*(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*python(?:3(?:\.\d+)?)?\b/;

interface HeredocOpen {
    delimiter: string;
    purePythonLine: boolean;
}

function pythonHeredocOpen(line: string): HeredocOpen | null {
    const m = HEREDOC_RE.exec(line);
    if (!m) return null;
    const before = line.slice(0, m.index);
    if (!PYTHON_CMD_RE.test(before)) return null;
    return {
        delimiter: m[1] || m[2] || m[3] || "",
        purePythonLine: PURE_PYTHON_LINE_RE.test(line),
    };
}

export function splitPythonHeredocLines(lines: string[]): BashCommandBlock[] {
    const out: BashCommandBlock[] = [];
    let i = 0;
    while (i < lines.length) {
        const open = pythonHeredocOpen(lines[i]);
        if (open) {
            let end = i + 1;
            while (end < lines.length && lines[end].trim() !== open.delimiter) end++;
            if (end < lines.length) {
                // 纯 python3 - <<'PY' 头部不展示（避免顶部露出命令行/cwd 路径）；只留代码块
                if (!open.purePythonLine) out.push({ kind: "line", text: lines[i] });
                out.push({ kind: "python", code: lines.slice(i + 1, end).join("\n") });
                i = end + 1; // heredoc 结束符仅用于定界，不展示
                continue;
            }
        }
        out.push({ kind: "line", text: lines[i] });
        i++;
    }
    return out;
}
