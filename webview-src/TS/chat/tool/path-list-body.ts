/**
 * path-list-body - ls / find 共用的两列路径列表渲染
 */
import type { ToolRenderContext } from "./types.js";
import { ensureResultHost, refold } from "./dom-helpers.js";
import { scrollToBottom } from "../bubbles.js";
import { buildLsRows, lsEntryTone, type LsParseResult } from "./ls-parse.js";

export function renderPathListBody(ctx: ToolRenderContext, parsed: LsParseResult): void {
    const bubble = ctx.bubble;
    const host = ensureResultHost(bubble);
    host.classList.remove("error");
    const body = host.querySelector(".result-body") as HTMLElement;
    body.innerHTML = "";

    if (parsed.entries.length) {
        const list = document.createElement("div");
        list.className = "ls-list";
        for (const row of buildLsRows(parsed.entries)) {
            // 折叠上报单位 = 一行（左右两格），不是单个条目
            const rowEl = document.createElement("div");
            rowEl.className = "ls-row fold-unit";
            for (const entry of [row.left, row.right]) {
                const cell = document.createElement("span");
                if (entry) {
                    cell.className = `ls-entry ls-tone-${lsEntryTone(entry)}`;
                    cell.textContent = entry.name;
                    cell.title = entry.name;
                } else {
                    cell.className = "ls-entry ls-placeholder";
                }
                rowEl.appendChild(cell);
            }
            list.appendChild(rowEl);
        }
        body.appendChild(list);
    }

    if (parsed.notes) {
        const note = document.createElement("div");
        note.className = "ls-note";
        note.textContent = parsed.notes;
        body.appendChild(note);
    }

    refold(bubble);
    scrollToBottom();
}
