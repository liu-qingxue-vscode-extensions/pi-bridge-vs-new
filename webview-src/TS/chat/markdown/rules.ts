/**
 * markdown/rules.ts - Markdown 流式切块的纯规则（注释约定转单测）
 */

/** 脚注定义(出现它就要整段渲染，不能按块切) */
const FOOTNOTE_DEF_RE = /(^|\n)\s*\[\^[^\]]+\]:/;

export function hasFootnoteDefinition(raw: string): boolean {
    return FOOTNOTE_DEF_RE.test(raw);
}

/**
 * 把原文切成[已闭合块]+[尾块]
 *
 *   · 末尾的空串只是行尾换行的产物，不是空行（否则流式每个 \n 都会误判闭合，表格尤其明显）
 *   · 围栏代码块（``` 或 ~~~）里的空行不是块边界
 *   · 空行 = 块边界
 */
export function splitBlocks(raw: string): { closed: string[]; tail: string } {
    const lines = raw.split("\n");
    // 末尾的空串只是行尾换行的产物,不是"空行"。
    // 不摘掉的话,流式里每个以 \n 结尾的 delta 都会把当前这行误判成闭合块
    // (表格尤其明显:表头单独被渲染一次,之后 done 追不上 closed 就再也不更新了)
    if (lines.length && lines[lines.length - 1] === "") lines.pop();
    const closed: string[] = [];
    let buf: string[] = [];
    let inFence = false;

    for (const line of lines) {
        // 围栏代码块的开关 (``` 或 ~~~ )
        if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
        // 空行 = 块边界 但代码块里不算
        if (!inFence && line.trim() === "" && buf.length > 0) {
            closed.push(buf.join("\n"));
            buf = [];
            continue;
        }
        buf.push(line);
    }
    return { closed, tail: buf.join("\n") };
}
