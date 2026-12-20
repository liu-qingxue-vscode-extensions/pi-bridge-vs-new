/**
 * walkthrough/locate - 帧的"定位"机制(纯函数, 不碰 vscode)
 *
 * 一帧靠 window(那几行原文的代码骨架)定位; 注释和空行不参与比较
 * (原文 = 去注释骨架, 所以行尾注释改标点不会失配)
 */
/** 窗口最多往上抓几行.再抓不到唯一就是这段代码本身没法定位了 */
const MAX_CONTEXT = 6;

export interface Frame {
    id: string;
    file: string;
    /** 定位窗口(去空白原文),末元素是目标行 */
    window: string[];
    /** 录制时的行号,只用于窗口多命中时消歧 */
    hintLine: number;
    /** 可选:高亮结束位置的窗口 */
    endWindow?: string[];
    note: string;
}


/* ── 窗口匹配 ── */

/**
 * 剥掉行尾注释,只留代码骨架.
 *
 * 为什么必须这么做:window 存的是整行原文,行尾注释改一个标点(哪怕是全角括号
 * 换成半角)就会失配.定位只该关心代码,注释是给人看的,不该参与身份.
 *
 * 只处理 C 系和 Python 的行注释,字符串里的符号不算.
 */
function stripComment(line: string): string {
    const t = line.trim();
    if (!t) return "";

    let quote: string | null = null;
    for (let i = 0; i < t.length; i++) {
        const c = t[i];

        if (quote) {
            if (c === "\\") {
                i++;
                continue;
            }
            if (c === quote) quote = null;
            continue;
        }

        if (c === '"' || c === "'" || c === "`") {
            quote = c;
            continue;
        }
        if (c === "/" && t[i + 1] === "/") return t.slice(0, i).trim();
        if (c === "/" && t[i + 1] === "*") return t.slice(0, i).trim();
        // 私有字段(#field)在 TS 里也很常见,所以 # 只认前面是空白的
        if (c === "#" && (i === 0 || /\s/.test(t[i - 1]))) {
            if (i === 0) return "";
            return t.slice(0, i).trim();
        }
    }
    return t;
}

/** 这一行是不是"噪声":空行或整行注释,定位时应当跳过 */
function isNoise(line: string): boolean {
    return stripComment(line) === "";
}

/**
 * 滑动匹配窗口,返回所有命中处的起始行下标(0-based,指向窗口第一行).
 *
 * 比较的是剥掉注释之后的骨架,而且允许文件里在窗口各行之间夹着注释和空行-
 * 所以你在两个代码行中间插一段说明,删几行注释,都不会让剧本失效.
 */
export function findWindow(lines: string[], win: string[]): number[] {
    if (win.length === 0) return [];
    const code = win.map(stripComment).filter((l) => l !== "");
    if (code.length === 0) return [];

    const src = lines.map(stripComment);
    const hits: number[] = [];

    for (let i = 0; i < src.length; i++) {
        if (src[i] === "") continue;
        let j = 0;
        let k = i;
        while (j < code.length && k < src.length) {
            if (src[k] === "") {
                k++;
                continue;
            }
            if (src[k] !== code[j]) break;
            j++;
            k++;
        }
        if (j === code.length) hits.push(i);
    }
    return hits;
}

/**
 * 为某一帧造定位窗口:先试 1 个代码行,不唯一就往上加,直到唯一.
 *
 * 往上而不是往下,是因为"这一行"下面往往跟着同级的其他语句,
 * 往上则是它的开头上下文(函数签名,声明,上一级缩进),更能区分.
 *
 * 只收代码行,注释和空行不进窗口-它们的增删改不该影响定位.
 */
export function buildWindow(lines: string[], line: number): string[] | undefined {
    const idx = line - 1;
    if (idx < 0 || idx >= lines.length) return undefined;
    if (stripComment(lines[idx]) === "") return undefined;

    const picked: string[] = [];
    for (let i = idx; i >= 0 && picked.length < MAX_CONTEXT; i--) {
        const c = stripComment(lines[i]);
        if (c === "") continue;
        picked.unshift(c);
        if (findWindow(lines, picked).length === 1) return picked;
    }
    return undefined;
}

