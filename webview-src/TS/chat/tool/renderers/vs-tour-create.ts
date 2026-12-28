/**
 * vs_tour_create - 剧本卡片渲染（与 vs_tour_edit 共用 tour-tool）
 */
import type { ToolRenderer } from "../types.js";
import { createTourToolRenderer } from "./tour-tool.js";

export { handleTourActionResult } from "./tour-tool.js";

export const vsTourCreateRenderer: ToolRenderer = createTourToolRenderer("vs_tour_create", "正在创建剧本…");
