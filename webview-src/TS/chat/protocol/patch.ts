/**
 * protocol/patch.ts - ChatPatch 分发入口（按领域 handler 依次尝试，命中即止）
 */
import type { ChatPatch } from "../../back-type.js";
import { handleBubblePatch } from "./patches/bubbles.js";
import { handleToolPatch } from "./patches/tools.js";
import { handleMiscPatch } from "./patches/misc.js";
export { isUserStartBubble } from "./rules.js";

export function applyPatch(patch: ChatPatch): void {
    if (handleBubblePatch(patch)) return;
    if (handleToolPatch(patch)) return;
    handleMiscPatch(patch);
}
