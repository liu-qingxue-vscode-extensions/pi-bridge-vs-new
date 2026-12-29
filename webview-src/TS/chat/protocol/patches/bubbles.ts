/**
 * protocol/patches/bubbles.ts - 气泡类 ChatPatch 处理器
 *
 * 覆盖 startBubble / append / endBubble / retryNotice / systemBubble / customBubble /
 * compactionBubble / compactedMark / compactionStart / compactionEnd / thinkStart / thinkEnd。
 */
import { messagesEl } from "../../dom.js";
import { ui } from "../../state.js";
import { createBubble, removePending } from "../../bubbles.js";
import { appendSegment, endSegment } from "../../segments.js";
import { markThinkDone } from "../../thinking.js";
import { createCompactionBubbleSnapshot, fillCompactionBubble } from "../../compact-bubble.js";
import type { CompactionData } from "../../compact-bubble.js";
import { createCustomBubble } from "../../custom-bubble.js";
import { createSystemBubble } from "../../system-bubble.js";
import { appendStopNote, showRetryNotice } from "../../notices.js";
import { showCompactionEnd, showCompactionStart } from "../../compact.js";
import { updateStatusBar } from "../../topbar.js";
import { createUsageBubble, hasUsageData } from "../../usage-bubble.js";
import {
    liveAddInput,
    liveAppendBlock,
    liveFinalizeAssistant,
    liveStartAssistant,
} from "../../live-estimates.js";
import type { ChatPatch } from "../../../back-type.js";

export function handleBubblePatch(patch: ChatPatch): boolean {
    switch (patch.kind) {
        case "startBubble": {
            // 新一轮消息开始前，兜底封掉上一段未收到 thinking_end 的思考块
            markThinkDone();
            ui.role = patch.role;
            ui.bubble = null; // 等第一个段到来时再建
            if (patch.role === "assistant") liveStartAssistant();
            if (patch.role === "user" && patch.text) {
                // 你的消息:直接建一个 user 气泡(样式,对齐,宽度都靠 .bubble.user)
                const el = createBubble("user");
                el.textContent = patch.text;
                ui.bubble = el;
                liveAddInput(el.parentElement, "user", patch.text);
                // 占位三点要始终跟在最后 → 用户气泡插进来后把它挪回末尾
                //   (否则三点会跑到用户消息[上方],看着很奇怪 )
                if (ui.pendingEl) messagesEl.appendChild(ui.pendingEl);
            }
            return true;
        }

        case "append":
            appendSegment(patch.block, patch.text);
            liveAppendBlock(patch.block, ui.bubble?.parentElement, patch.text);
            return true;

        case "endBubble": {
            // 消息结束兜底：中断/异常/漏发 thinking_end 时也要封口思考块
            markThinkDone();
            // B29:这条消息的正文段结束 → 把 MD 尾块“封”掉
            endSegment();
            // 异常结束(截断/中断/出错)→ 在最后一条 AI 气泡底部补一行提示
            //   但"中断"且已有重试气泡时:由重试气泡负责显示"已中断"(不重复挂 )
            const stopReason = patch.stopReason;
            if (stopReason === "aborted" && ui.retryNoticeEl?.dataset.final !== "true") {
                // 重试气泡已经在讲了 → 什么都不做
            } else if (stopReason) {
                // 中断提示是诚实反馈：贴到上一条可见的 AI 气泡上（即使当前这条是空 aborted 消息）
                appendStopNote(stopReason);
            }
            // 注意:[不在这里]清 userAborted
            //   实测时序:aborted 先到,auto_retry_end 后到
            //   若在这里清,auto_retry_end 就会误判成"成功"
            //   清标志的时机 → agent_settled(任务彻底结束,必然晚于 auto_retry_end )
            if (patch.usage) {
                updateStatusBar(patch.usage, patch.model);
            }
            if (ui.role === "assistant") {
                liveFinalizeAssistant(patch.model);
                if (ui.showTokenSummary && hasUsageData(patch.usage)) {
                    createUsageBubble(patch.usage, patch.model, patch.durationMs);
                }
            }
            ui.bubble = null;
            return true;
        }

        case "retryNotice":
            showRetryNotice(patch.retryPatch);
            return true;

        case "systemBubble": {
            const sysWrap = createSystemBubble(patch.systemData);
            liveAddInput(sysWrap, "system", {
                sections: patch.systemData.sections,
                toolsAdded: patch.systemData.toolsAdded.map((t) => ({
                    description: t.description,
                    parameters: t.parameters,
                })),
                toolsRemoved: patch.systemData.toolsRemoved,
            });
            ui.bubble = null;
            return true;
        }

        case "customBubble": {
            const customWrap = createCustomBubble(patch.customData);
            liveAddInput(customWrap, "custom", patch.customData.text);
            ui.bubble = null;
            return true;
        }

        case "compactionBubble": {
            const compId = patch.compId;
            const data: CompactionData = patch.compactionData;
            // 同一 compId 再来一次就复用(幂等 重放时不重复建 )
            const exist = compId
                ? messagesEl.querySelector<HTMLElement>(`.bubble.compaction[data-comp-id="${compId}"]`)
                : null;
            const el = exist ?? createCompactionBubbleSnapshot(compId ?? "", data);
            fillCompactionBubble(el, data);
            return true;
        }

        case "compactedMark":
            // 完整历史模式的区段标记:状态在宿主 ChatState, 这里只等随后的 snapshot 重画
            return true;

        case "compactionStart":
            showCompactionStart(patch.payload.reason);
            return true;
        case "compactionEnd":
            showCompactionEnd(patch.payload);
            return true;

        case "thinkStart":
            // 新的思考阶段开始前，若上一个思考块尚未封口先封口
            markThinkDone();
            removePending();
            ui.thinkStartAt = Date.now();
            return true;

        case "thinkEnd":
            markThinkDone();
            ui.thinkStartAt = 0;
            return true;

        default:
            return false;
    }
}
