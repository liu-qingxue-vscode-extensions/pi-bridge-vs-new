/**
 * system-bubble.ts - 系统上下文气泡（透明化展示 pi 注入的 role=system 消息）
 *
 * [它是什么]
 *   第一次会话时 pi 会把系统提示（sections + 工具声明）注入上下文；
 *   之后工具启闭/规则更新也会再发 system 消息。
 *   这里只做展示，不发回 pi，不改变任何状态。
 *
 * [形态]
 *   顶部/发生位置一个可折叠气泡：默认收起，只显示时间/章节数/工具增删；
 *   展开后可看各章节原文、新增工具的描述与参数 schema、被移除的工具名。
 */
import type { SystemContextData } from "../back-type.js";
import { messagesEl } from "./dom.js";
import { ui } from "./state.js";
import { createHead, makeActions, scrollToBottom } from "./bubbles.js";

function formatTime(iso: string | null): string {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleTimeString("zh-CN", { hour12: false });
}

function headText(data: SystemContextData): string {
    const parts = ["📜 系统上下文"];
    const time = formatTime(data.time);
    if (time) parts.push(time);
    const secCount = Object.keys(data.sections).length;
    if (secCount > 0) parts.push(`${secCount} 节`);
    if (data.toolsAdded.length > 0) parts.push(`+${data.toolsAdded.length} 工具`);
    if (data.toolsRemoved.length > 0) parts.push(`-${data.toolsRemoved.length} 工具`);
    return parts.join(" · ");
}

function schemaText(parameters: unknown): string {
    if (parameters === null || parameters === undefined) return "(无参数 schema)";
    try {
        return JSON.stringify(parameters, null, 2) ?? "(无参数 schema)";
    } catch {
        return "(参数 schema 无法序列化)";
    }
}

function buildBody(data: SystemContextData): HTMLElement {
    const body = document.createElement("div");
    body.className = "sys-body";

    const meta = document.createElement("div");
    meta.className = "sys-meta";
    meta.textContent = data.time ? `注入时间：${data.time}` : "系统上下文";
    body.appendChild(meta);

    for (const [name, text] of Object.entries(data.sections)) {
        const details = document.createElement("details");
        details.className = "sys-section";
        details.open = true;

        const summary = document.createElement("summary");
        summary.textContent = text === null ? `${name}（已移除）` : `${name} · ${text.length} 字`;
        details.appendChild(summary);

        const pre = document.createElement("pre");
        pre.className = "sys-section-text";
        pre.textContent = text ?? "（该章节已从系统提示中移除）";
        details.appendChild(pre);
        body.appendChild(details);
    }

    if (data.toolsAdded.length > 0) {
        const box = document.createElement("div");
        box.className = "sys-tools";
        const title = document.createElement("div");
        title.className = "sys-tools-title";
        title.textContent = `新增/更新工具（${data.toolsAdded.length}）`;
        box.appendChild(title);

        for (const tool of data.toolsAdded) {
            const details = document.createElement("details");
            details.className = "sys-tool";

            const summary = document.createElement("summary");
            const descLen = tool.description.length;
            const paramText = schemaText(tool.parameters);
            summary.textContent = `${tool.name} · 描述 ${descLen} 字 · schema ${paramText.length} 字`;
            details.appendChild(summary);

            const pre = document.createElement("pre");
            pre.className = "sys-tool-text";
            pre.textContent =
                (tool.description || "(无描述)") + "\n\n参数 JSON Schema:\n" + paramText;
            details.appendChild(pre);
            box.appendChild(details);
        }
        body.appendChild(box);
    }

    if (data.toolsRemoved.length > 0) {
        const removed = document.createElement("div");
        removed.className = "sys-removed";
        removed.textContent = `移除工具（${data.toolsRemoved.length}）：${data.toolsRemoved.join(", ")}`;
        body.appendChild(removed);
    }

    if (Object.keys(data.sections).length === 0 && data.toolsAdded.length === 0 && data.toolsRemoved.length === 0) {
        const empty = document.createElement("div");
        empty.className = "sys-meta";
        empty.textContent = "（本次系统消息没有可展示内容）";
        body.appendChild(empty);
    }

    return body;
}

/** 建系统上下文气泡（实时与快照共用） */
export function createSystemBubble(data: SystemContextData): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "bubble-wrap system";

    const div = document.createElement("div");
    div.className = "bubble system";
    div.dataset.open = "false"; // 默认收起，避免系统提示刷屏

    const toggle = (): void => {
        div.dataset.open = div.dataset.open === "true" ? "false" : "true";
    };
    const head = createHead(headText(data), toggle);
    head.querySelector(".head-label")?.classList.add("sys-label");

    const body = buildBody(data);

    div.appendChild(head);
    div.appendChild(body);
    wrap.appendChild(div);
    wrap.appendChild(makeActions(div));

    // 整块点击折叠：点在 sections/tools 的 details、pre、按钮上时不触发
    let downX = 0;
    let downY = 0;
    div.addEventListener("mousedown", (e) => {
        downX = e.clientX;
        downY = e.clientY;
    });
    div.addEventListener("click", (e) => {
        const t = e.target as HTMLElement | null;
        if (t?.closest("button, a, details, summary, pre")) return;
        if (Math.abs(e.clientX - downX) > 4 || Math.abs(e.clientY - downY) > 4) return;
        if (!window.getSelection()?.isCollapsed) return;
        toggle();
    });

    messagesEl.appendChild(wrap);
    scrollToBottom();
    return wrap;
}
