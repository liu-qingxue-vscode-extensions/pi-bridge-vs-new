/**
 * grep - 顶部搜索路径 + 两列结果表（文件:行号按钮可跳转 / 内容横向滚动）
 */
import type { ToolRenderer, ToolRenderContext } from "../types.js";
import { isPathInsideWorkspace, optimizeDisplayPath } from "../../../display-optimizer.js";
import { textOf } from "../file-render.js";
import { ensureResultHost, refold } from "../dom-helpers.js";
import { renderGenericResultParts } from "../result-render.js";
import { scrollToBottom } from "../../bubbles.js";
import { ui } from "../../state.js";
import { post } from "../../../post.js";
import { parseGrepOutput } from "../grep-parse.js";

function searchPathOf(args: unknown): string {
    if (args && typeof args === "object") {
        const p = (args as { path?: unknown }).path;
        if (typeof p === "string" && p.trim()) return p;
    }
    return ".";
}

function strArg(args: unknown, key: string): string {
    if (!args || typeof args !== "object") return "";
    const v = (args as Record<string, unknown>)[key];
    return typeof v === "string" ? v : "";
}

function boolArg(args: unknown, key: string): boolean {
    if (!args || typeof args !== "object") return false;
    return (args as Record<string, unknown>)[key] === true;
}

function showPathMeta(ctx: ToolRenderContext, args: unknown): void {
    const searchPath = searchPathOf(args);
    ctx.bubble.dataset.grepBase = searchPath;
    ctx.bubble.dataset.grepCwd = ui.cwd;
    ctx.setMeta("📄 " + optimizeDisplayPath(searchPath, ui.cwd));
    const call = ctx.bubble.querySelector<HTMLElement>(".tool-call");
    if (call) call.hidden = true;
}

function buildTable(ctx: ToolRenderContext, parsed: ReturnType<typeof parseGrepOutput>): void {
    const bubble = ctx.bubble;
    const host = ensureResultHost(bubble);
    host.classList.remove("error");
    const body = host.querySelector(".result-body") as HTMLElement;
    body.innerHTML = "";

    const wrap = document.createElement("div");
    wrap.className = "grep-table-wrap";
    const table = document.createElement("table");
    table.className = "grep-table";
    const tbody = document.createElement("tbody");
    const base = bubble.dataset.grepBase ?? ".";
    const cwd = bubble.dataset.grepCwd ?? ui.cwd;

    for (const row of parsed.rows) {
        const tr = document.createElement("tr");
        tr.className = row.context ? "grep-row fold-unit is-context" : "grep-row fold-unit";

        const loc = document.createElement("td");
        loc.className = "grep-loc";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "grep-jump";
        btn.textContent = `${row.file}:${row.line}:`;
        btn.title = `在编辑器中打开 ${row.file}:${row.line}`;
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            post({ kind: "openFileAtLine", file: row.file, line: row.line, base, cwd });
        });
        loc.appendChild(btn);

        const content = document.createElement("td");
        content.className = "grep-content";
        content.textContent = row.text;

        tr.append(loc, content);
        tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    body.appendChild(wrap);

    if (parsed.notes.trim()) {
        const note = document.createElement("div");
        note.className = "grep-note";
        note.textContent = parsed.notes;
        body.appendChild(note);
    }
    refold(bubble);
    scrollToBottom();
}

export const grepRenderer: ToolRenderer = {
    name: "grep",
    actions(_ctx, data) {
        const pattern = strArg(data.args, "pattern");
        if (!pattern) return [];
        const searchPath = searchPathOf(data.args);
        if (!isPathInsideWorkspace(searchPath, ui.cwd, ui.workspaceRoots)) return [];
        return [{
            id: "grepFindInFiles",
            label: "查找",
            title: "在文件中查找（Ctrl+Shift+F）",
            onClick: () => {
                post({
                    kind: "grepFindInFiles",
                    pattern,
                    path: searchPath,
                    glob: strArg(data.args, "glob"),
                    ignoreCase: boolArg(data.args, "ignoreCase"),
                    literal: boolArg(data.args, "literal"),
                    cwd: ui.cwd,
                });
            },
        }];
    },
    renderArgs(ctx, args) {
        showPathMeta(ctx, args);
        ctx.refold();
    },
    renderResult(ctx, parts, isError, streaming) {
        if (isError) {
            renderGenericResultParts(ctx.bubble, parts, true, streaming, "grep");
            return;
        }
        const text = textOf(parts);
        const parsed = parseGrepOutput(text);
        if (!parsed.rows.length) {
            // 没有匹配行：直接显示原文（如 No matches found）
            renderGenericResultParts(ctx.bubble, parts, false, streaming, "grep");
            return;
        }
        buildTable(ctx, parsed);
    },
};
