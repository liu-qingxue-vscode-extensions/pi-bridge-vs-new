/**
 * dom-helpers - 工具气泡的公共 DOM 操作（meta / 兜底 / 折叠 / 结果宿主 / 状态 / 命令摘要）
 */
import { applyBashFold, applyFold } from "../tool-fold.js";
import { fitCodeBlocks } from "../code-fit.js";
import { LEVEL_COLOR, levelOf } from "../cmd-levels.js";

/** 工具气泡当前生效的渲染工具名（wrapper 透渲染时指向被包装工具） */
export function effectiveTool(bubble: HTMLElement): string {
    return bubble.dataset.renderTool || bubble.dataset.tool || "";
}

/** 改顶栏工具名（wrapper 透渲染用，如 vs_propose_single[vs_pause]） */
export function setToolTitle(bubble: HTMLElement, label: string): void {
    const el = bubble.querySelector<HTMLElement>(".head-label");
    if (el) el.textContent = "🔧 " + label;
}

/** 写摘要行(字符串 或 一串元素 空则不占高度)*/
export function setToolMeta(bubble: HTMLElement, content: string | HTMLElement[]): void {
    const el = bubble.querySelector(".tool-meta") as HTMLElement | null;
    if (!el) return;
    el.textContent = "";
    if (typeof content === "string") {
        el.textContent = content;
        if (content) el.title = content;
        return;
    }
    for (const c of content) el.appendChild(c);
}

/**
 * 按折叠规则重画内容区(每次渲染后调 幂等)
 * .fold-unit = 固定单元(命令行 / 参数行).part-text 自己管行级裁剪
 */
export function refold(bubble: HTMLElement): void {
    const wrap = bubble.closest(".bubble-wrap");
    const hoverOpen = wrap instanceof HTMLElement && wrap.dataset.hoverOpen === "true";
    const collapsed = bubble.dataset.open !== "true" && !hoverOpen;
    const body = (bubble.querySelector(".tool-body") as HTMLElement | null) ?? bubble;
    body.classList.toggle("fold-collapsed", collapsed);
    const tool = effectiveTool(bubble);
    if (tool === "bash") {
        // bash: 命令行行 + 输出行 = 一条整体行序列(命令和结果都在同一个块里裁头尾)
        applyBashFold(body, tool, collapsed);
    } else {
        applyFold(body, tool, collapsed);
    }
    // B41:代码块过宽就缩字号(收起版和展开版都要量 两者的宽度不同)
    fitCodeBlocks(body);
}

/** 参数渲染兜底：把原始内容打出来，避免白屏/静默失败 */
export function showToolArgsRaw(bubble: HTMLElement, raw: string, note = "参数渲染失败，以下为原始内容："): void {
    const call = bubble.querySelector<HTMLElement>(".tool-call");
    if (call) call.hidden = false;
    const host = bubble.querySelector<HTMLElement>(".tool-args");
    if (!host) return;
    host.textContent = "";
    const noteEl = document.createElement("div");
    noteEl.className = "tool-args-fallback-note";
    noteEl.textContent = note;
    const pre = document.createElement("pre");
    pre.className = "tool-args-raw";
    pre.textContent = raw;
    host.append(noteEl, pre);
    refold(bubble);
}

/** 在工具气泡上[取得或创建]结果区(含可折叠头部) */
export function ensureResultHost(bubble: HTMLElement): HTMLElement {
    let host = bubble.querySelector(".tool-result") as HTMLElement | null;
    if (host) return host;
    host = document.createElement("div");
    host.className = "tool-result";

    // B38:不再建"结果"折叠头 折叠统一由顶栏控(见 refold)
    const body = document.createElement("div");
    body.className = "result-body";

    host.appendChild(body);
    // 必须加进 .tool-body(直接加在 .bubble 上会跑到 padding 之外 )
    (bubble.querySelector(".tool-body") || bubble).appendChild(host);
    return host;
}

/** 工具状态:转圈(running)/ 勾(ok)/ 叉(error) */
export function setToolState(bubble: HTMLElement, state: string): void {
    let el = bubble.querySelector(".tool-state") as HTMLElement | null;
    if (!el) {
        el = document.createElement("span");
        el.className = "tool-state";
        const toggle = bubble.querySelector(".head-toggle");
        if (toggle) toggle.appendChild(el);
    }
    el.className = "tool-state " + state;
    el.textContent = state === "running" ? "" : state === "error" ? "" : "";
}

/** 填摘要行:命令主体(等级色 + emoji)
 * 命令数组由宿主用 bash-parser 解析好推来 前端不碰语法
 */
export function showCmdChips(bubble: HTMLElement, commands: string[]): void {
    if (!commands.length) return;
    setToolMeta(
        bubble,
        commands.map((name) => {
            const { level, emoji } = levelOf(name);
            const span = document.createElement("span");
            span.className = "cmd-chip";
            span.style.color = LEVEL_COLOR[level];
            span.textContent = `${emoji} ${name}`;
            span.title = `${name}(${level})`;
            return span;
        }),
    );
}
