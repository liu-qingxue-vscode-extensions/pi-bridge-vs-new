/**
 * ansi.ts - 终端输出里的 ANSI 转义序列 → 可读文本 / 带色片段
 *
 * [为什么需要]
 *   bash 工具的输出常带颜色(测试器 / npm / ls --color)
 *   直接放进 textContent 会把 ESC 控制序列原样显示 ⇒ 看起来就是乱码
 *
 * [怎么处理]
 *   · SGR(颜色 / 粗体 / 斜体 / 下划线 / 反显 …) → AnsiSegment(渲染时变 span)
 *   · 其余控制序列(光标移动 / 清屏 / OSC 标题 / 字符集 …) → 丢弃
 *   · \r 丢弃(CRLF 保留其中的 \n)
 *
 * [分层]
 *   parseAnsi / stripAnsi / splitAnsiLines 是纯函数(不碰 DOM, 可单测)
 *   appendAnsiLines 才写 DOM
 */

export interface AnsiStyle {
    fg: string | null;
    bg: string | null;
    bold: boolean;
    dim: boolean;
    italic: boolean;
    underline: boolean;
    strike: boolean;
    inverse: boolean;
}

export interface AnsiSegment {
    text: string;
    style: AnsiStyle;
}

const ESC = "\x1b";

/** 标准 16 色(在深色底上看着舒服的一套) */
const PALETTE = [
    "#4e5058", "#e06c75", "#98c379", "#e5c07b", "#61afef", "#c678dd", "#56b6c2", "#dcdfe6",
    "#7f848e", "#ff7b86", "#b5e890", "#ffd68a", "#82c4ff", "#e39aff", "#7fe3ef", "#ffffff",
];

function color256(n: number): string {
    if (n < 0 || n > 255) return "#dcdfe6";
    if (n < 16) return PALETTE[n];
    if (n < 232) {
        const i = n - 16;
        const r = Math.floor(i / 36);
        const g = Math.floor((i % 36) / 6);
        const b = i % 6;
        const c = (v: number): number => (v === 0 ? 0 : 55 + v * 40);
        return `rgb(${c(r)}, ${c(g)}, ${c(b)})`;
    }
    const v = 8 + (n - 232) * 10;
    return `rgb(${v}, ${v}, ${v})`;
}

function blankStyle(): AnsiStyle {
    return { fg: null, bg: null, bold: false, dim: false, italic: false, underline: false, strike: false, inverse: false };
}

function sameStyle(a: AnsiStyle, b: AnsiStyle): boolean {
    return (
        a.fg === b.fg && a.bg === b.bg && a.bold === b.bold && a.dim === b.dim &&
        a.italic === b.italic && a.underline === b.underline && a.strike === b.strike &&
        a.inverse === b.inverse
    );
}

/** 把一条 SGR 参数串应用到 style 上(就地改) */
function applySgr(style: AnsiStyle, paramStr: string): void {
    const nums = paramStr === "" ? [0] : paramStr.split(";").map((x) => Number.parseInt(x, 10) || 0);
    for (let i = 0; i < nums.length; i++) {
        const n = nums[i];
        if (n === 0) Object.assign(style, blankStyle());
        else if (n === 1) style.bold = true;
        else if (n === 2) style.dim = true;
        else if (n === 3) style.italic = true;
        else if (n === 4) style.underline = true;
        else if (n === 7) style.inverse = true;
        else if (n === 9) style.strike = true;
        else if (n === 22) { style.bold = false; style.dim = false; }
        else if (n === 23) style.italic = false;
        else if (n === 24) style.underline = false;
        else if (n === 27) style.inverse = false;
        else if (n === 29) style.strike = false;
        else if (n >= 30 && n <= 37) style.fg = PALETTE[n - 30];
        else if (n === 39) style.fg = null;
        else if (n >= 40 && n <= 47) style.bg = PALETTE[n - 40];
        else if (n === 49) style.bg = null;
        else if (n >= 90 && n <= 97) style.fg = PALETTE[n - 90 + 8];
        else if (n >= 100 && n <= 107) style.bg = PALETTE[n - 100 + 8];
        else if (n === 38 || n === 48) {
            // 扩展颜色: 38;5;n / 38;2;r;g;b
            const target = n === 38 ? "fg" : "bg";
            const mode = nums[i + 1];
            if (mode === 5 && i + 2 < nums.length) {
                style[target] = color256(nums[i + 2]);
                i += 2;
            } else if (mode === 2 && i + 4 < nums.length) {
                style[target] = `rgb(${nums[i + 2]}, ${nums[i + 3]}, ${nums[i + 4]})`;
                i += 4;
            }
        }
    }
}

/** 有没有 ESC 控制序列(快速判断, 决定走不走解析) */
export function hasAnsi(s: string): boolean {
    return s.includes(ESC);
}

/** 解析成带样式的片段(相邻同样式合并; 非 SGR 控制序列丢弃) */
export function parseAnsi(input: string): AnsiSegment[] {
    const out: AnsiSegment[] = [];
    const style = blankStyle();
    let buf = "";

    const flush = (): void => {
        if (!buf) return;
        const last = out.length > 0 ? out[out.length - 1] : null;
        if (last && sameStyle(last.style, style)) {
            last.text += buf;
        } else {
            out.push({ text: buf, style: { ...style } });
        }
        buf = "";
    };

    let i = 0;
    while (i < input.length) {
        const ch = input[i];
        if (ch === "\r") {
            // CRLF 的 \r 丢掉; 单独的 \r(进度条覆盖)也丢掉, 只留文本
            i++;
            continue;
        }
        if (ch !== ESC) {
            buf += ch;
            i++;
            continue;
        }
        // ── ESC 序列 ──
        const next = input[i + 1];
        if (next === "[") {
            // CSI: 参数字节(0x30-0x3F)+ 中间字节(0x20-0x2F)+ 终止字节(0x40-0x7E)
            let j = i + 2;
            while (j < input.length && input.charCodeAt(j) >= 0x20 && input.charCodeAt(j) <= 0x3f) j++;
            while (j < input.length && input.charCodeAt(j) >= 0x20 && input.charCodeAt(j) <= 0x2f) j++;
            if (j >= input.length) break; // 截断了 → 丢掉尾巴
            const final = input[j];
            const params = input.slice(i + 2, j);
            i = j + 1;
            if (final === "m") {
                flush();
                applySgr(style, params);
            }
            // 其余 CSI(光标 / 清屏 / 隐藏光标 …)直接丢弃
            continue;
        }
        if (next === "]") {
            // OSC: 到 BEL 或 ST(ESC \) 结束
            let j = i + 2;
            while (j < input.length) {
                if (input[j] === "\x07") { j++; break; }
                if (input[j] === ESC && input[j + 1] === "\\") { j += 2; break; }
                j++;
            }
            i = j;
            continue;
        }
        // 其他 ESC 序列(单字符 / 字符集指定): 丢 ESC + 下一个字符
        i += 2;
    }
    flush();
    return out;
}

/** 去掉全部控制序列, 只留可读文本 */
export function stripAnsi(input: string): string {
    return parseAnsi(input).map((s) => s.text).join("");
}

/** 按 \n 切成[行]的片段数组(样式随行延续, 跨行不断) */
export function splitAnsiLines(input: string): AnsiSegment[][] {
    const lines: AnsiSegment[][] = [[]];
    for (const seg of parseAnsi(input)) {
        const parts = seg.text.split("\n");
        for (let k = 0; k < parts.length; k++) {
            if (k > 0) lines.push([]);
            if (parts[k]) lines[lines.length - 1].push({ text: parts[k], style: seg.style });
        }
    }
    return lines;
}

/** 一个片段 → DOM 节点(没样式就纯文本节点) */
function segNode(seg: AnsiSegment): Node {
    const st = seg.style;
    const plain = !st.fg && !st.bg && !st.bold && !st.dim && !st.italic && !st.underline && !st.strike && !st.inverse;
    if (plain) return document.createTextNode(seg.text);
    const span = document.createElement("span");
    span.textContent = seg.text;
    if (st.inverse) {
        span.style.background = st.fg ?? "#e6edf3";
        span.style.color = st.bg ?? "var(--vscode-editor-background, #1e1e1e)";
    } else {
        if (st.fg) span.style.color = st.fg;
        if (st.bg) span.style.background = st.bg;
    }
    if (st.bold) span.style.fontWeight = "600";
    if (st.dim) span.style.opacity = "0.65";
    if (st.italic) span.style.fontStyle = "italic";
    const deco: string[] = [];
    if (st.underline) deco.push("underline");
    if (st.strike) deco.push("line-through");
    if (deco.length) span.style.textDecoration = deco.join(" ");
    return span;
}

/** 把一段带 ANSI 颜色的文本按原样追加到 parent（单行/行内用） */
export function appendAnsiInline(parent: HTMLElement, input: string): void {
    for (const seg of parseAnsi(input)) parent.appendChild(segNode(seg));
}

/** 把已解析的样式片段按 \n 拆成多行（保留各片段样式，用于长行切段后再按折叠单元上报） */
export function splitAnsiSegmentLines(segments: AnsiSegment[]): AnsiSegment[][] {
    const lines: AnsiSegment[][] = [[]];
    for (const seg of segments) {
        const parts = seg.text.split("\n");
        for (let k = 0; k < parts.length; k++) {
            if (k > 0) lines.push([]);
            if (parts[k]) lines[lines.length - 1].push({ text: parts[k], style: seg.style });
        }
    }
    return lines;
}

/** 把若干[行]追加进 parent(行间用 \n 连接) */
export function appendAnsiLines(parent: HTMLElement, lines: AnsiSegment[][]): void {
    lines.forEach((line, li) => {
        if (li > 0) parent.appendChild(document.createTextNode("\n"));
        for (const seg of line) parent.appendChild(segNode(seg));
    });
}
