/**
 * 工具渲染器契约
 *
 * 每个工具一个 ToolRenderer；未注册的工具自动走 defaultRenderer。
 * renderer 可以只覆盖自己关心的阶段，其余阶段自动回落到 defaultRenderer。
 */
import type { ToolData } from "../../back-type.js";

export interface ToolAction {
    id: string;
    label: string;
    title: string;
    onClick(): void;
}

export interface ToolRenderContext {
    bubble: HTMLElement;
    tool: string;
    setMeta(content: string | HTMLElement[]): void;
    setTitle(label: string): void;
    showRaw(raw: string, note?: string): void;
    rawArgs(fallback: unknown): string;
    refold(): void;
    setState(state: string): void;
}

export interface ToolRenderer {
    readonly name: string;
    /** 参数生成中的占位文案（默认：正在生成参数…） */
    readonly pendingArgsLabel?: string;
    /** 每次 fill 的最先预处理（例如 wrapper 读取整个 patch 决定透渲染目标） */
    prepare?(ctx: ToolRenderContext, data: ToolData): void;
    /** 顶栏动作按钮（在通用「编辑器」按钮之后；按需返回） */
    actions?(ctx: ToolRenderContext, data: ToolData): ToolAction[];
    renderArgs?(ctx: ToolRenderContext, args: unknown): void;
    renderResult?(ctx: ToolRenderContext, parts: unknown[], isError: boolean, streaming: boolean): void;
    renderDetails?(ctx: ToolRenderContext, details: unknown): void;
}
