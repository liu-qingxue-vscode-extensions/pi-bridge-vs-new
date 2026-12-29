/**
 * protocol/patches/tools.ts - 工具类 ChatPatch 处理器
 *
 * toolStart / toolArgs / toolEnd / toolResult / toolExecStart / toolExecUpdate / toolExecEnd
 */
import { ui } from "../../state.js";
import { removePending } from "../../bubbles.js";
import { markThinkDone } from "../../thinking.js";
import {
    appendToolArgsRaw,
    createToolBubble,
    fillToolBubble,
    showToolArgsPending,
    showToolArgsRaw,
} from "../../tool/index.js";
import {
    liveToolArgs,
    liveToolEnd,
    liveToolResult,
    liveToolStart,
} from "../../live-estimates.js";
import { cmdSummaryFor, findTool } from "../state.js";
import { createLogger } from "../../../log.js";
import type { ChatPatch } from "../../../back-type.js";

const log = createLogger("chat/protocol/tools");

export function handleToolPatch(patch: ChatPatch): boolean {
    switch (patch.kind) {
        case "toolStart": {
            // 工具调用开始 = 思考阶段结束（兜底封口）
            markThinkDone();
            removePending();
            const b = createToolBubble(patch.callId, patch.name);
            // B39:命令摘要是先到的(重放时)→ 从常驻表补填
            //   常驻表:气泡会因配置变化[重画]摘要必须能补回来
            fillToolBubble(b, {
                executing: true,
                ...cmdSummaryFor(patch.callId),
            });
            showToolArgsPending(b, patch.name);
            liveToolStart(b.parentElement, patch.callId, patch.name);
            return true;
        }

        case "toolArgs": {
            liveToolArgs(patch.callId, patch.text);
            // 参数生成阶段只缓存原文并显示占位，不把裸 JSON 打到界面上
            //   并行工具调用时 ui.bubble 可能已经指向后面那个工具 → 必须按 callId 找回自己的气泡
            const bubble = (patch.callId ? findTool(patch.callId) : null) ?? ui.bubble;
            if (bubble) appendToolArgsRaw(bubble, patch.text);
            return true;
        }

        case "toolEnd": {
            liveToolEnd(patch.callId, patch.args.args);
            // 参数拼完 → 统一走填充入口（按 callId 找自己的气泡）
            const bubble = (patch.callId ? findTool(patch.callId) : null) ?? ui.bubble;
            if (!bubble) return true;
            const host = bubble.querySelector<HTMLElement>(".tool-args");
            const raw = host?.dataset.raw ?? "";
            const args = patch.args.args;
            if (args === undefined || args === null) {
                showToolArgsRaw(
                    bubble,
                    raw,
                    raw ? "没有收到解析后的参数，以下为原始内容：" : "没有收到解析后的参数",
                );
                return true;
            }
            try {
                fillToolBubble(bubble, patch.args);
            } catch (err) {
                log.warn(`工具参数渲染失败(${bubble.dataset.tool ?? "?"}): ${String(err)}`);
                showToolArgsRaw(bubble, raw || JSON.stringify(args), "渲染失败，以下为原始内容：");
            }
            return true;
        }

        case "toolResult": {
            liveToolResult(patch.callId, patch.args.resultParts);
            // 结果在另一条消息里 → 按 callId 找回工具气泡
            const bubble = findTool(patch.callId);
            if (bubble) {
                fillToolBubble(bubble, {
                    ...patch.args,
                    executing: false,
                    ...cmdSummaryFor(patch.callId),
                });
            }
            return true;
        }

        case "toolExecStart": {
            const bubble = findTool(patch.callId);
            if (bubble) {
                fillToolBubble(bubble, {
                    executing: true,
                    ...cmdSummaryFor(patch.callId),
                });
            }
            return true;
        }

        case "toolExecUpdate": {
            // 执行中的实时输出(累积全文 → 整块替换 )
            const bubble = findTool(patch.callId);
            if (bubble) {
                fillToolBubble(bubble, {
                    ...patch.args,
                    executing: true,
                    ...cmdSummaryFor(patch.callId),
                });
            }
            return true;
        }

        case "toolExecEnd": {
            const bubble = findTool(patch.callId);
            if (bubble) {
                // B39:details(edit 的 patch)+ 状态 ⇒ 一次填完
                fillToolBubble(bubble, {
                    ...patch.args,
                    executing: false,
                    ...cmdSummaryFor(patch.callId),
                });
            }
            return true;
        }

        default:
            return false;
    }
}
