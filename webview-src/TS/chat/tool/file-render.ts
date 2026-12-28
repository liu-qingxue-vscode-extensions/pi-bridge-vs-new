/**
 * file-render - read / write / edit 的文件内容渲染（代码块 / Markdown / 纯文本）
 */
import { LANG_ALIAS } from "../highlight.js";
import { renderMarkdown, scheduleHighlight } from "../render-kit.js";
import { planFold } from "../tool-fold.js";
import { scrollToBottom } from "../bubbles.js";
import { effectiveTool, ensureResultHost, refold } from "./dom-helpers.js";
import { buildTextPart } from "./result-render.js";

/** 建一个 code-block(行号从 startLine 开始编 尾部片段要接真实行号)*/
export function makeCodeBlock(text: string, lang: string, startLine: number): HTMLElement {
    const block = document.createElement("div");
    block.className = "code-block with-ln";
    if (startLine !== 1) block.style.setProperty("--ln-start", String(startLine - 1));
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.className = "language-" + lang;
    // 空文本要用空格占位:否则 shiki 不生成 .line ⇒ 连行号都没有 ⇒ 一个空框
    code.textContent = text === "" ? " " : text;
    pre.appendChild(code);
    const label = document.createElement("span");
    label.className = "code-lang"; // 隐藏着 highlightBlock 靠它认语言
    label.textContent = lang;
    block.append(pre, label);
    return block;
}

/**
 * 可折叠的代码块(行级 两版都高亮)
 * 每次喂给 shiki 的都是[完整行]⇒ token 不会被切碎
 * 尾部片段接真实行号(--ln-start)
 */
function buildFoldCode(bubble: HTMLElement, text: string, lang: string): HTMLElement {
    const body = text.replace(/\n$/, "");
    const lines = body.split("\n");
    const tool = effectiveTool(bubble);
    const plan = planFold(tool, lines.length, true, tool === "bash");

    const host = document.createElement("div");
    // 注意:不带 .fold-unit 它自己管行级(带了两套折叠会打架:
    //   外层 applyFold 会把它整个藏掉 内部的 peek 就白做了)
    host.className = "fold-code";

    // 不用裁 → 就一版
    if (plan.hidden === 0) {
        host.appendChild(makeCodeBlock(body, lang, 1));
        return host;
    }

    // 全文版
    const full = makeCodeBlock(body, lang, 1);
    full.classList.add("fold-full");
    host.appendChild(full);

    // 收起版:头 N 行 + 提示 + 尾 M 行
    const peek = document.createElement("div");
    peek.className = "fold-peek";
    if (plan.lineHead > 0) {
        peek.appendChild(makeCodeBlock(lines.slice(0, plan.lineHead).join("\n"), lang, 1));
    }
    const more = document.createElement("div");
    more.className = "peek-more";
    more.textContent = `...(已折叠 ${plan.hidden} 行 · 点顶栏展开)`;
    peek.appendChild(more);
    if (plan.lineTail > 0) {
        const start = lines.length - plan.lineTail + 1;
        peek.appendChild(makeCodeBlock(lines.slice(-plan.lineTail).join("\n"), lang, start));
    }
    host.appendChild(peek);
    return host;
}

/**
 * 可折叠的 markdown 正文(按源文本行裁头尾)
 *   以前整篇是一个 .fold-unit ⇒ write:2:3 会把唯一单元当成"头 2 行"永远显示
 */
function buildFoldMarkdown(bubble: HTMLElement, text: string): HTMLElement {
    const raw = text.replace(/\n$/, "");
    const lines = raw.split("\n");
    const tool = effectiveTool(bubble);
    const plan = planFold(tool, lines.length, true, false);

    const host = document.createElement("div");
    host.className = "fold-md";

    const full = document.createElement("div");
    full.className = "md-in-tool";
    renderMarkdown(full, text);
    host.appendChild(full);

    if (plan.hidden === 0) return host;
    full.classList.add("fold-full");

    const peek = document.createElement("div");
    peek.className = "fold-peek";
    if (plan.lineHead > 0) {
        const head = document.createElement("div");
        head.className = "md-in-tool";
        renderMarkdown(head, lines.slice(0, plan.lineHead).join("\n"));
        peek.appendChild(head);
    }
    const more = document.createElement("div");
    more.className = "peek-more";
    more.textContent = `...(已折叠 ${plan.hidden} 行 · 点顶栏展开)`;
    peek.appendChild(more);
    if (plan.lineTail > 0) {
        const tail = document.createElement("div");
        tail.className = "md-in-tool";
        renderMarkdown(tail, lines.slice(-plan.lineTail).join("\n"));
        peek.appendChild(tail);
    }
    host.appendChild(peek);
    scheduleHighlight();
    return host;
}

/** 路径 → shiki 语言 id(认不出就返回扩展名 交给注册表兜底)*/
export function langFromPath(p: string): string {
    const m = /\.([A-Za-z0-9]+)$/.exec(p);
    if (!m) return "";
    const ext = m[1].toLowerCase();
    return LANG_ALIAS[ext] ?? ext;
}

/** 把一段文本按[文件扩展名]选渲染方式画进结果区 */
export function renderFileBody(bubble: HTMLElement, text: string, isError: boolean): void {
    const host = ensureResultHost(bubble);
    host.classList.toggle("error", !!isError);
    const body = host.querySelector(".result-body") as HTMLElement;
    body.innerHTML = "";
    const filePath = isError ? "" : (bubble.dataset.path ?? "");

    // ① Markdown → 复用正文渲染器；折叠按[源文本行]裁头尾，不能把整篇当一个单元
    if (/\.(md|markdown|mdx)$/i.test(filePath)) {
        body.appendChild(buildFoldMarkdown(bubble, text));
    } else {
        // ② 认得出语言 → 构造正文同款 code-block(scheduleHighlight 会自动上色)
        const lang = isError ? "" : langFromPath(filePath);
        if (lang) {
            body.appendChild(buildFoldCode(bubble, text, lang));
            scheduleHighlight();
        } else {
            // ③ 其他 / 出错 → 等宽纯文本
            body.appendChild(buildTextPart(text, effectiveTool(bubble)));
        }
    }
    refold(bubble);
    scrollToBottom();
}

/** 取 parts 里的第一段文本 */
export function textOf(parts: unknown[]): string {
    for (const p of parts ?? []) {
        if ((p as { type?: string })?.type === "text") return (p as { text?: string }).text ?? "";
    }
    return "";
}
