/**
 * bash - 终端命令行参数 + 输出（ANSI / 折叠行 + >>>>> 分隔）
 */
import type { ToolRenderer } from "../types.js";
import { commandLines } from "../../term-lines.js";
import { highlightLines, highlightShellInto } from "../../highlight.js";
import { scheduleHighlight } from "../../render-kit.js";
import { ui } from "../../state.js";
import { refold } from "../dom-helpers.js";
import { renderGenericResultParts } from "../result-render.js";
import { splitPythonHeredocLines } from "../../bash-heredoc.js";

const displayLines = new WeakMap<HTMLElement, string[]>();

function renderBashCall(bubble: HTMLElement, args: unknown, splitLines?: string[]): void {
    const host = bubble.querySelector(".tool-args") as HTMLElement | null;
    if (!host) return;
    host.innerHTML = "";

    const cmd = (args as { command?: unknown } | null)?.command;
    if (typeof cmd !== "string") {
        // 兜底:形状不对就退回纯 JSON
        host.textContent = JSON.stringify(args ?? null, null, 2);
        return;
    }

    // 多行命令(heredoc / 重定向 / 脚本)按[行]拆成多个折叠单元:
    //   以前整段 = 1 个单元 → 折叠规则只能整块裁(头尾行说不上话)
    //   现在每行 1 个单元: bash:1:0 收起只剩第一行; bash:1:1 能把收尾的 EOF 留住
    const lines = splitLines && splitLines.length ? splitLines : commandLines(cmd);
    const blocks = splitPythonHeredocLines(lines);
    let first = true;
    for (const block of blocks) {
        if (block.kind === "python") {
            // 逐行上报折叠单元：每个脚本行 = 一个 .term-line，折叠器可按行裁头尾
            const codeBlock = document.createElement("div");
            codeBlock.className = "term-code-block";
            const codeLines = block.code.split("\n");
            const targets: HTMLElement[] = [];
            codeLines.forEach((lineText, idx) => {
                const row = document.createElement("div");
                row.className = "term-line term-code-line";
                const ln = document.createElement("span");
                ln.className = "term-code-ln";
                ln.textContent = String(idx + 1);
                const src = document.createElement("span");
                src.className = "term-code-src";
                src.textContent = lineText || " ";
                row.append(ln, src);
                codeBlock.appendChild(row);
                targets.push(src);
            });
            host.appendChild(codeBlock);
            first = false;
            void highlightLines(block.code, "python").then((res) => {
                if (!res || res.lines.length !== codeLines.length) return;
                if (res.color) codeBlock.style.color = res.color;
                targets.forEach((el, i) => {
                    el.innerHTML = res.lines[i] ?? "";
                });
            });
            continue;
        }
        const line = document.createElement("div");
        line.className = first ? "term-line" : "term-line term-cont";
        if (first) {
            const prompt = document.createElement("span");
            prompt.className = "term-prompt";
            prompt.textContent = (ui.cwdShort || "~") + " ❯";
            line.appendChild(prompt);
        }
        const code = document.createElement("span");
        code.className = "term-cmd";
        code.textContent = block.text;
        line.appendChild(code);
        host.appendChild(line);

        void highlightShellInto(code, block.text); // 异步上色,失败保持纯文本
        first = false;
    }
    scheduleHighlight();
    // B38:摘要行的命令主体由[宿主]解析后推来(见 showCmdChips)
    refold(bubble);
}

export const bashRenderer: ToolRenderer = {
    name: "bash",
    pendingArgsLabel: "正在生成命令…",
    prepare(ctx, data) {
        if (Array.isArray(data.commandLines) && data.commandLines.length) {
            displayLines.set(ctx.bubble, data.commandLines);
        } else {
            displayLines.delete(ctx.bubble);
        }
    },
    renderArgs(ctx, args) {
        renderBashCall(ctx.bubble, args, displayLines.get(ctx.bubble));
    },
    renderResult(ctx, parts, isError, streaming) {
        renderGenericResultParts(ctx.bubble, parts, !!isError, !!streaming, "bash");
    },
};
