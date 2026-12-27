/**
 * 工具渲染器契约
 *
 * 每个工具一个 ToolRenderer；未注册的工具自动走 defaultRenderer。
 * renderer 可以只覆盖自己关心的阶段，其余阶段自动回落到 defaultRenderer。
 */
export interface ToolRenderContext {
    bubble: HTMLElement;
    tool: string;
    setMeta(content: string | HTMLElement[]): void;
    showRaw(raw: string, note?: string): void;
    rawArgs(fallback: unknown): string;
    refold(): void;
    setState(state: string): void;
}

export interface ToolRenderer {
    readonly name: string;
    /** 参数生成中的占位文案（默认：正在生成参数…） */
    readonly pendingArgsLabel?: string;
    renderArgs?(ctx: ToolRenderContext, args: unknown): void;
    renderResult?(ctx: ToolRenderContext, parts: unknown[], isError: boolean, streaming: boolean): void;
    renderDetails?(ctx: ToolRenderContext, details: unknown): void;
}
