/**
 * bash - 终端命令行参数 + 输出（ANSI / 折叠行 + >>>>> 分隔）
 */
import type { ToolRenderer } from "../types.js";
import { commandLines } from "../../term-lines.js";
import { highlightShellInto } from "../../highlight.js";
import { ui } from "../../state.js";
import { refold } from "../dom-helpers.js";
import { renderGenericResultParts } from "../result-render.js";

function renderBashCall(bubble: HTMLElement, args: unknown): void {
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
    const lines = commandLines(cmd);
    lines.forEach((text, i) => {
        const line = document.createElement("div");
        line.className = i === 0 ? "term-line" : "term-line term-cont";
        if (i === 0) {
            const prompt = document.createElement("span");
            prompt.className = "term-prompt";
            prompt.textContent = (ui.cwdShort || "~") + " ❯";
            line.appendChild(prompt);
        }
        const code = document.createElement("span");
        code.className = "term-cmd";
        code.textContent = text;
        line.appendChild(code);
        host.appendChild(line);

        void highlightShellInto(code, text); // 异步上色,失败保持纯文本
    });
    // B38:摘要行的命令主体由[宿主]解析后推来(见 showCmdChips)
    refold(bubble);
}

export const bashRenderer: ToolRenderer = {
    name: "bash",
    pendingArgsLabel: "正在生成命令…",
    renderArgs(ctx, args) {
        renderBashCall(ctx.bubble, args);
    },
    renderResult(ctx, parts, isError, streaming) {
        renderGenericResultParts(ctx.bubble, parts, !!isError, !!streaming, "bash");
    },
};
