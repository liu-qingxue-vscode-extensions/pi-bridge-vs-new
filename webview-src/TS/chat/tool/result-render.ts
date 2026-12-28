/**
 * result-render - 通用结果区（文本 / 图片 / 未知 part / bash 输出行）
 */
import { appendAnsiLines, hasAnsi, splitAnsiLines, splitAnsiSegmentLines, stripAnsi } from "../ansi.js";
import { wrapToolOutputAnsi, wrapToolOutputLine } from "../term-lines.js";
import { planFold } from "../tool-fold.js";
import { scrollToBottom } from "../bubbles.js";
import { ensureResultHost, refold } from "./dom-helpers.js";

/**
 * 建一个文本 part
 *
 * B38 行级折叠:收起时只显示头 N 行 + 尾 M 行(规则由 toolFold 给)
 *   用[两份 DOM]而不是重新渲染 - 切换时只是 CSS 切显示
 *   它不进 .fold-unit 自己管自己(见 applyFold 的注释)
 */
export function buildTextPart(text: string, tool: string): HTMLElement {
    const el = document.createElement("div");
    el.className = "part-text";

    // 带 ANSI 颜色序列的终端输出: 解析成带样式片段来画(不然显示乱码)
    const styled = hasAnsi(text);
    const plain = styled ? stripAnsi(text) : text;

    // 去掉[末尾那一个换行]- 否则 split 会多出一个空元素
    //   ⇒ 尾 3 行实际只显示 2 行(用户实测报的)
    const norm = plain.replace(/\n$/, "");
    // 单行过长时切段加 ... 换行；切出来的视觉行也各自算一行/折叠单位
    const lines = norm.split("\n").flatMap((line) => wrapToolOutputLine(line).split("\n"));
    const ansiLines = styled
        ? splitAnsiLines(text.replace(/\n$/, "")).flatMap((line) => splitAnsiSegmentLines(wrapToolOutputAnsi(line)))
        : null;
    const plan = planFold(tool, lines.length, true, tool === "bash");

    /** 往一个容器里写整段/几行(按是否 ANSI 决定走解析还是纯文本) */
    const fill = (target: HTMLElement, fromLine?: number, toLine?: number): void => {
        const chunk = fromLine === undefined || toLine === undefined
            ? lines
            : lines.slice(fromLine, toLine);
        if (ansiLines) {
            const chunkAnsi = fromLine === undefined || toLine === undefined
                ? ansiLines
                : ansiLines.slice(fromLine, toLine);
            appendAnsiLines(target, chunkAnsi);
        } else {
            target.textContent = chunk.join("\n");
        }
    };

    // 不需要裁(行数不够 / 规则是 all)→ 就一份全文
    if (plan.hidden === 0) {
        fill(el);
        return el;
    }

    // ── 全文(展开时用)──
    const full = document.createElement("div");
    full.className = "part-full";
    fill(full);

    // ── 精简版(收起时用):头 + 提示 + 尾 ──
    const peek = document.createElement("div");
    peek.className = "part-peek";
    if (plan.lineHead > 0) {
        const h = document.createElement("div");
        fill(h, 0, plan.lineHead);
        peek.appendChild(h);
    }
    const more = document.createElement("div");
    more.className = "peek-more";
    more.textContent = `...(已折叠 ${plan.hidden} 行 · 点顶栏展开)`;
    peek.appendChild(more);
    if (plan.lineTail > 0) {
        const t = document.createElement("div");
        fill(t, lines.length - plan.lineTail, lines.length);
        peek.appendChild(t);
    }

    el.dataset.peek = "true"; // CSS 靠它决定“收起时显示 peek”
    el.append(full, peek);
    return el;
}

/**
 * bash 输出 → 每行一个 .term-out-line(供统一行折叠裁头尾)
 *   ANSI 颜色按行解析(保留样式), 普通文本直接 textContent
 */
function buildBashOutput(text: string): HTMLElement {
    const box = document.createElement("div");
    box.className = "part-text bash-out";
    const norm = text.replace(/\n$/, "");
    if (!norm) return box;

    if (hasAnsi(text)) {
        for (const line of splitAnsiLines(norm)) {
            for (const piece of splitAnsiSegmentLines(wrapToolOutputAnsi(line))) {
                const row = document.createElement("div");
                row.className = "term-out-line";
                appendAnsiLines(row, [piece]);
                box.appendChild(row);
            }
        }
        return box;
    }
    for (const line of norm.split("\n")) {
        for (const piece of wrapToolOutputLine(line).split("\n")) {
            const row = document.createElement("div");
            row.className = "term-out-line";
            row.textContent = piece;
            box.appendChild(row);
        }
    }
    return box;
}

/**
 * 结果 → 按 content 元素的 type 分发渲染（通用兜底，不丢字段）
 * · text  → 等宽文本 / bash 输出行
 * · image → <img data:...>
 * · 其他  → 原始 JSON 兜底
 */
export function renderGenericResultParts(
    bubble: HTMLElement,
    parts: unknown[],
    isError: boolean,
    streaming: boolean,
    tool: string,
): void {
    const host = ensureResultHost(bubble);
    host.classList.toggle("error", !!isError && !streaming);
    const body = host.querySelector(".result-body") as HTMLElement;
    body.innerHTML = "";
    // bash: 命令(带 cwd 提示符)与输出之间加一行绿色分隔标记 >>>
    if (tool === "bash" && Array.isArray(parts) && parts.length > 0) {
        const sep = document.createElement("div");
        sep.className = "term-out-line term-sep";
        sep.textContent = ">>>>>";
        body.appendChild(sep);
    }
    for (const p of parts || []) {
        const t = (p as { type?: string } | null)?.type;
        if (t === "text") {
            const text = (p as { text?: string }).text ?? "";
            body.appendChild(tool === "bash" ? buildBashOutput(text) : buildTextPart(text, tool));
        } else if (t === "image") {
            const img = document.createElement("img");
            img.className = "part-image";
            img.alt = "图像输出";
            const mime = (p as { mimeType?: string }).mimeType || "image/png";
            const data = (p as { data?: unknown }).data;
            if (typeof data === "string") img.src = "data:" + mime + ";base64," + data;
            body.appendChild(img);
        } else {
            const pre = document.createElement("pre");
            pre.className = "part-unknown";
            pre.textContent = JSON.stringify(p, null, 2);
            body.appendChild(pre);
        }
    }

    // 流式中还没输出(第 1 个 update 是空的)→ 留空,不要显示"(无输出)"
    if (!body.childElementCount) body.textContent = streaming ? "" : "(无输出)";
    refold(bubble);
    scrollToBottom();
}
