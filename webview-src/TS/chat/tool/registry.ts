/**
 * registry - 工具渲染器注册表；没有注册的工具走 defaultRenderer
 */
import type { ToolRenderer } from "./types.js";
import { defaultRenderer } from "./renderers/default.js";

const renderers = new Map<string, ToolRenderer>();

export function registerToolRenderer(renderer: ToolRenderer): void {
    renderers.set(renderer.name, renderer);
}

export function getToolRenderer(name: string): ToolRenderer {
    return renderers.get(name) ?? defaultRenderer;
}

export function getDefaultToolRenderer(): ToolRenderer {
    return defaultRenderer;
}
