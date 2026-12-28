/**
 * default - 未注册工具或工具调用错误时的兜底渲染
 *
 * 参数按 JSON 风格多行缩进展示；顶层字段 = 折叠单元，字段间淡分割线。
 * 列表只显示第一个 + ...，字符串超过 12 字符截断 + ...，省略号原生 title 显示完整内容。
 */
import type { ToolRenderer, ToolRenderContext } from "../types.js";
import { refold } from "../dom-helpers.js";
import { renderGenericResultParts } from "../result-render.js";
import { renderDiffDetails } from "../diff-render.js";
import { fullJsonText, previewList, truncateArgString } from "../default-format.js";

function ellipsis(title: string): HTMLElement {
    const el = document.createElement("span");
    el.className = "arg-ellipsis";
    el.textContent = "...";
    el.title = title;
    return el;
}

/** 标量/字符串直接内联；对象/数组返回 null（走多行 JSON 布局） */
function inlineValueNode(value: unknown): Node | null {
    if (value === null) return document.createTextNode("null");
    if (value === undefined) return document.createTextNode("undefined");
    if (typeof value === "string") {
        const t = truncateArgString(value);
        if (!t.truncated) return document.createTextNode(t.text);
        const frag = document.createDocumentFragment();
        frag.appendChild(document.createTextNode(t.text));
        frag.appendChild(ellipsis(value));
        return frag;
    }
    if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
        return document.createTextNode(String(value));
    }
    return null;
}

function jsonLine(depth: number, nodes: Node[]): HTMLElement {
    const line = document.createElement("div");
    line.className = "arg-json-line";
    line.style.paddingLeft = `${depth * 1.25}em`;
    for (const n of nodes) line.appendChild(n);
    return line;
}

/** 把结构化值按 JSON 风格追加成多行（第一行可带父级 key 前缀） */
function appendValueLines(
    block: HTMLElement,
    value: unknown,
    depth: number,
    prefix: Node[] = [],
    suffix = "",
): void {
    const inline = inlineValueNode(value);
    if (inline) {
        block.appendChild(jsonLine(depth, [...prefix, inline, document.createTextNode(suffix)]));
        return;
    }
    if (Array.isArray(value)) {
        const p = previewList(value);
        if (p.first === undefined) {
            block.appendChild(jsonLine(depth, [...prefix, document.createTextNode("[]" + suffix)]));
            return;
        }
        block.appendChild(jsonLine(depth, [...prefix, document.createTextNode("[")]));
        appendValueLines(block, p.first, depth + 1, [], p.truncated ? "," : "");
        if (p.truncated) {
            block.appendChild(jsonLine(depth + 1, [ellipsis(fullJsonText(value))]));
        }
        block.appendChild(jsonLine(depth, [document.createTextNode("]" + suffix)]));
        return;
    }
    if (value && typeof value === "object") {
        const entries = Object.entries(value as Record<string, unknown>);
        if (!entries.length) {
            block.appendChild(jsonLine(depth, [...prefix, document.createTextNode("{}" + suffix)]));
            return;
        }
        block.appendChild(jsonLine(depth, [...prefix, document.createTextNode("{")]));
        entries.forEach(([k, v], i) => {
            const key = document.createElement("span");
            key.className = "arg-nested-key";
            key.textContent = k;
            const comma = i < entries.length - 1 ? "," : "";
            appendValueLines(block, v, depth + 1, [key, document.createTextNode(": ")], comma);
        });
        block.appendChild(jsonLine(depth, [document.createTextNode("}" + suffix)]));
        return;
    }
    block.appendChild(jsonLine(depth, [...prefix, document.createTextNode(String(value) + suffix)]));
}

function renderValueInto(val: HTMLElement, value: unknown): void {
    const inline = inlineValueNode(value);
    if (inline) {
        val.appendChild(inline);
        return;
    }
    const block = document.createElement("div");
    block.className = "arg-json";
    appendValueLines(block, value, 0);
    val.appendChild(block);
}

function renderGenericArgs(ctx: ToolRenderContext, args: unknown): void {
    const bubble = ctx.bubble;
    const host = bubble.querySelector(".tool-args") as HTMLElement | null;
    if (!host) return;
    host.innerHTML = "";
    if (args === undefined || args === null) return;
    if (typeof args !== "object" || Array.isArray(args)) {
        const row = document.createElement("div");
        row.className = "arg-row arg-row-root fold-unit";
        const val = document.createElement("span");
        val.className = "arg-val";
        renderValueInto(val, args);
        row.appendChild(val);
        host.appendChild(row);
        refold(bubble);
        return;
    }
    const entries = Object.entries(args as Record<string, unknown>);
    if (!entries.length) {
        host.textContent = "(无参数)";
        return;
    }
    for (const [k, v] of entries) {
        const row = document.createElement("div");
        row.className = "arg-row fold-unit"; // 顶层字段 = 折叠单元

        const key = document.createElement("span");
        key.className = "arg-key";
        key.textContent = k;

        const val = document.createElement("span");
        val.className = "arg-val";
        renderValueInto(val, v);

        row.append(key, val);
        host.appendChild(row);
    }
    refold(bubble);
}

export const defaultRenderer: ToolRenderer = {
    name: "default",
    pendingArgsLabel: "正在生成参数…",
    renderArgs: renderGenericArgs,
    renderResult(ctx, parts, isError, streaming) {
        renderGenericResultParts(ctx.bubble, parts, !!isError, !!streaming, ctx.tool);
    },
    renderDetails(ctx, details) {
        renderDiffDetails(ctx.bubble, details);
    },
};
