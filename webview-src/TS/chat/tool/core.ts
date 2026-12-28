/**
 * tool/core - 工具气泡骨架与统一填充入口
 *
 * 气泡结构：
 *   · 外框四条边 = 一个气泡
 *   · 上半 .tool-call   调用参数（具体渲染交给 ToolRenderer.renderArgs）
 *   · 摘要行 .tool-meta 路径/命令等（渲染器自己填）
 *   · 下半 .tool-result 结果（ToolRenderer.renderResult / renderDetails）
 *
 * 实时流和 snapshot 都只走 fillToolBubble；工具渲染器从 registry 按 tool 名查找，
 * 找不到则用 defaultRenderer（通用键值对 + 通用结果）兜底。
 */
import type { ToolData } from "../../back-type.js";
import { messagesEl } from "../dom.js";
import { ui } from "../state.js";
import { createHead, enableBlockToggle, makeActions, scrollToBottom } from "../bubbles.js";
import { toggleBlockOpen } from "../hover-expand.js";
import { showContextMenu } from "../context-menu.js";
import { createLogger } from "../../log.js";
import { post } from "../../post.js";
import { refold, setToolMeta, setToolState, setToolTitle, showCmdChips, showToolArgsRaw } from "./dom-helpers.js";
import { getDefaultToolRenderer, getToolRenderer } from "./registry.js";
import type { ToolRenderContext } from "./types.js";
import "./renderers/index.js"; // 注册内置渲染器
const log = createLogger("chat/tool");
/** B41:把工具块送去编辑器的按钮文字(用户定的:不用图标 - 图标的语义说不清)*/
const TEXT_OPEN = "编辑器";

/** 新建工具气泡(外框 + 上半调用 + 下半结果占位) */
export function createToolBubble(callId: string, toolName?: string): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "bubble-wrap tool";

    const div = document.createElement("div");
    div.className = "bubble tool";
    div.dataset.callId = callId;
    div.dataset.tool = toolName ?? "";
    div.dataset.open = ui.defaultToolCollapsed ? "false" : "true";

    // 折叠头:左=工具名串 右=操作区
    const head = createHead("🔧 " + (toolName || "tool"), () => toggleTool(div));

    // B41:把内容送去左边的编辑器区显示(按钮 + 右键两个入口)
    const open = (): void => {
        // 前端这里 vscode 必须来自 vscode-api(曾经漏了 import ⇒ 点击静默失败)
        log.info(`送去编辑器:callId=${callId} tool=${toolName || "?"}`);
        post({ kind: "openInEditor", callId });
    };
    const actions = head.querySelector(".head-actions");
    if (actions) {
        const openBtn = document.createElement("button");
        openBtn.className = "head-action";
        openBtn.dataset.toolAction = "editor";
        openBtn.title = "在编辑器中打开";
        openBtn.textContent = TEXT_OPEN;
        openBtn.addEventListener("click", (e) => {
            e.stopPropagation(); // 别把点击传给顶栏(否则顺手折叠了)
            open();
        });
        actions.appendChild(openBtn);
    }
    div.addEventListener("contextmenu", (e) => {
        showContextMenu(e, [
            { label: "在编辑器中打开", onClick: open },
            {
                label: "复制内容",
                onClick: () => {
                    const t = (div.querySelector(".tool-body") as HTMLElement | null)?.innerText ?? "";
                    void navigator.clipboard.writeText(t);
                },
            },
        ]);
    });

    // B38:整块点击 = 折叠/展开(与思考气泡共用同一套判断)
    enableBlockToggle(div, () => toggleTool(div));

    // 内容体(可折叠):上半调用参数 · 下半结果(结果可能晚到,用 callId 填回)
    const body = document.createElement("div");
    body.className = "tool-body";
    const call = document.createElement("div");
    call.className = "tool-call";
    const args = document.createElement("div");
    args.className = "tool-args";
    call.appendChild(args);
    body.appendChild(call);

    // B38:摘要行(顶栏下面一行 各渲染器自己填 空则不占高度)
    const meta = document.createElement("div");
    meta.className = "tool-meta";
    div.appendChild(head);
    div.appendChild(meta);
    div.appendChild(body);
    wrap.appendChild(div);
    // 悬停展开统一逻辑触发时重算折叠状态
    wrap.addEventListener("pi-hover-expand", () => refold(div));
    // 动作区(用户实测报的:工具气泡也要有克隆/分叉 )
    wrap.appendChild(makeActions(div));
    messagesEl.appendChild(wrap);
    ui.bubble = div;
    scrollToBottom();
    return div;
}

/** 折叠 / 展开(顶栏按钮 + 整块点击共用) */
function toggleTool(bubble: HTMLElement): void {
    toggleBlockOpen(bubble);
    refold(bubble);
}

/** 工具参数生成中的占位文案 */
function pendingArgsLabel(toolName: string): string {
    const renderer = getToolRenderer(toolName);
    return renderer.pendingArgsLabel ?? getDefaultToolRenderer().pendingArgsLabel ?? "正在生成参数…";
}

/** 工具参数还在流式生成：只显示占位，不显示原始 JSON */
export function showToolArgsPending(bubble: HTMLElement, toolName?: string): void {
    const host = bubble.querySelector<HTMLElement>(".tool-args");
    if (!host) return;
    host.dataset.raw = "";
    host.textContent = "";
    const pending = document.createElement("div");
    pending.className = "tool-args-pending";
    pending.textContent = pendingArgsLabel(toolName ?? bubble.dataset.tool ?? "");
    host.appendChild(pending);
}

/** 收集参数流(只缓存原文，等 toolEnd 解析后才渲染) */
export function appendToolArgsRaw(bubble: HTMLElement, text: string): void {
    const host = bubble.querySelector<HTMLElement>(".tool-args");
    if (!host) return;
    host.dataset.raw = (host.dataset.raw || "") + text;
}

function createContext(bubble: HTMLElement): ToolRenderContext {
    return {
        bubble,
        tool: bubble.dataset.tool ?? "",
        setMeta: (content) => setToolMeta(bubble, content),
        setTitle: (label) => setToolTitle(bubble, label),
        showRaw: (raw, note) => showToolArgsRaw(bubble, raw, note),
        rawArgs: (fallback) => {
            const raw = bubble.querySelector<HTMLElement>(".tool-args")?.dataset.raw;
            return raw ?? JSON.stringify(fallback ?? null);
        },
        refold: () => refold(bubble),
        setState: (state) => setToolState(bubble, state),
    };
}

/** 更新渲染器自定义的顶栏按钮（保留通用「编辑器」按钮；无动作则不显示） */
function updateRendererActions(
    bubble: HTMLElement,
    ctx: ToolRenderContext,
    renderer: ReturnType<typeof getToolRenderer>,
    data: ToolData,
): void {
    const container = bubble.querySelector(".head-actions");
    if (!container) return;
    container.querySelectorAll("[data-renderer-action]").forEach((el) => el.remove());
    const actions = renderer.actions?.(ctx, data) ?? [];
    for (const action of actions) {
        const btn = document.createElement("button");
        btn.className = "head-action";
        btn.dataset.rendererAction = action.id;
        btn.textContent = action.label;
        btn.title = action.title;
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            action.onClick();
        });
        container.appendChild(btn);
    }
}

/** 气泡 → 数据(弱引用:气泡销毁自动回收)*/
const toolDataMap = new WeakMap<HTMLElement, ToolData>();

/** 取一个气泡当前的数据(调试用)*/
export function getToolData(bubble: HTMLElement): ToolData | undefined {
    return toolDataMap.get(bubble);
}

/**
 * B39:工具气泡的[唯一]填充入口
 *
 * 实时 patch 流和 snapshot 全量重放都调这里；内部按 tool 名分派给对应的
 * ToolRenderer，某阶段没实现则回落到 defaultRenderer 的裸渲染。
 * 各阶段渲染器都是幂等的；undefined 字段忽略，不会清掉已有的值。
 */
export function fillToolBubble(bubble: HTMLElement, patch: ToolData): void {
    const data: ToolData = { ...toolDataMap.get(bubble) };
    for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined) (data as Record<string, unknown>)[k] = v;
    }
    toolDataMap.set(bubble, data);

    const ctx = createContext(bubble);
    const fallback = getDefaultToolRenderer();
    // 前置判断：工具调用本身失败（参数/执行错误不区分）→ 整块退回默认渲染器
    const useDefault = data.resultIsError === true;
    const renderer = useDefault ? fallback : getToolRenderer(ctx.tool);
    if (useDefault) {
        const call = bubble.querySelector<HTMLElement>(".tool-call");
        if (call) call.hidden = false;
        if (bubble.dataset.renderTool) {
            delete bubble.dataset.renderTool;
            setToolTitle(bubble, ctx.tool);
        }
        setToolMeta(bubble, "");
    }
    // 预处理：wrapper 等渲染器可先读完整 patch（args/details）再决定后续阶段
    renderer.prepare?.(ctx, data);
    // 顶栏动作（如 grep 的「在文件中查找」）
    updateRendererActions(bubble, ctx, renderer, data);

    // ── 顺序有讲究 ──
    // ① 摘要行(只要有就画 与其它字段无关)
    if (data.commands) showCmdChips(bubble, data.commands);
    // ② 参数
    if (data.args !== undefined) {
        const render = renderer.renderArgs ?? fallback.renderArgs;
        if (render) render(ctx, data.args);
    }
    // ③ 结果(最终结果优先于流式内容)
    const parts = data.resultParts ?? data.partialParts;
    if (parts !== undefined) {
        const isError = data.resultIsError === true;
        const streaming = data.resultParts === undefined;
        const render = renderer.renderResult ?? fallback.renderResult;
        if (render) render(ctx, parts, isError, streaming);
    }
    // ④ diff(必须在 ③ 之后:它清掉 result-body 并打 hasDiff 标记挡住后续覆盖)
    if (data.details !== undefined) {
        const render = renderer.renderDetails ?? fallback.renderDetails;
        if (render) render(ctx, data.details);
    }
    // ⑤ 状态
    if (
        data.resultIsError !== undefined ||
        data.executing !== undefined ||
        data.resultParts !== undefined ||
        data.partialParts !== undefined
    ) {
        setToolState(bubble, data.resultIsError ? "error" : data.executing ? "running" : "ok");
    }
}
