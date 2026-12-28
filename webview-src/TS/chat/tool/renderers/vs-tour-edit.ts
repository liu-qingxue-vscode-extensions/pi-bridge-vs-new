/**
 * vs_tour_edit - 剧本卡片渲染（与 vs_tour_create 共用 tour-tool）
 */
import type { ToolRenderer } from "../types.js";
import { createTourToolRenderer } from "./tour-tool.js";

export const vsTourEditRenderer: ToolRenderer = createTourToolRenderer("vs_tour_edit", "正在修改剧本…");
