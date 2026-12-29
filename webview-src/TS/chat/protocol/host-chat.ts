/**
 * protocol/host-chat.ts - 聊天流/交互/工具摘要/队列类宿主消息处理器
 *
 * railCommands / proposalList / cmdSummary / agentState / snapshot / patch /
 * interactionHint / focusInput / insertToInput / sendText / queueState /
 * toggleNotices / sessionTitle / noticesCleared
 */
import { inputEl } from "../dom.js";
import { refreshForkButtons } from "../bubbles.js";
import { setQueue } from "../inserting.js";
import { renderProposalList } from "../proposal-panel.js";
import { showInteractionHint } from "../ui-request.js";
import { setSessionTitle } from "../sessions.js";
import { setRailCommands } from "../cmdrail.js";
import { fillToolBubble } from "../tool/index.js";
import { handleTourActionResult } from "../tool/renderers/vs-tour-create.js";
import { handleTranslateResult } from "../thinking/translate.js";
import { autoGrow, syncPadding } from "../input.js";
import { clearNotices, setExpanded } from "../noticeboard.js";
import { post } from "../../post.js";
import { createLogger } from "../../log.js";
import { findTool, cacheCmdSummary } from "./state.js";
import { applyPatch, isUserStartBubble } from "./patch.js";
import { handleAgentState, handleSnapshotPayload } from "./replay.js";
import { appendInputText } from "./rules.js";
import type { BackendMessage } from "../../back-type.js";

const log = createLogger("chat/host-chat");

export function handleChatHost(msg: BackendMessage): boolean {
    switch (msg.kind) {
        // B32:宿主推来整份自由按钮列表
        //   消息名[故意不叫 commands](踩过 )
        //     slash-menu 的命令补全列表才叫 commands
        //     switch 遇到第一个匹配就执行 同名会把斜杠菜单那个 case 挡死
        case "railCommands":
            setRailCommands(msg.payload);
            return true;
        // 提案:宿主从 entry_appended 里拿到的(in-pi 扩展写的)
        case "proposalList": {
            const p = msg.payload;
            try {
                renderProposalList(p.items, p.autoContinue);
                log.info(`[proposal] 面板更新:${p?.items?.length ?? 0} 个`);
            } catch (err) {
                log.error(`[proposal] 面板渲染失败: ${String(err)}`);
            }
            return true;
        }
        // B38:宿主解析好的命令主体 → 填摘要行
        case "cmdSummary": {
            const id = msg.payload.callId;
            const cmd = msg.payload.commands;
            const commandLines = msg.payload.commandLines;
            if (cacheCmdSummary(id, cmd, commandLines)) {
                // B39:气泡在就填;不在也没关系(下次建/重画气泡时会从常驻表补)
                const b = findTool(id);
                if (b) {
                    fillToolBubble(b, {
                        commands: cmd,
                        ...(commandLines ? { commandLines } : {}),
                    });
                }
            }
            return true;
        }
        case "agentState":
            handleAgentState(msg.payload);
            return true;
        case "snapshot":
            handleSnapshotPayload(msg.payload);
            return true;
        case "patch": {
            applyPatch(msg.payload);
            // 只有"新用户气泡出现"时才需要给上一组 AI 补分叉刀
            //   (以前每个流式 delta 都全量扫 .bubble-wrap ⇒ 长会话流式非常卡)
            if (isUserStartBubble(msg.payload) && refreshForkButtons()) {
                syncPadding();
            }
            return true;
        }
        // 侧栏交互提示(B26):完整问答已搬到编辑器面板
        case "interactionHint":
            showInteractionHint(msg.payload);
            return true;
        // B26:交互面板关闭后,焦点回到输入框
        case "setInputText":
            inputEl.value = msg.payload?.text ?? "";
            autoGrow();
            inputEl.focus();
            return true;
        case "focusInput":
            inputEl.focus();
            return true;
        // 宿主让前端做的两个动作(B25)
        case "insertToInput": {
            const text = msg.payload?.text;
            inputEl.value = appendInputText(inputEl.value, text);
            autoGrow();
            inputEl.focus();
            return true;
        }
        case "sendText": {
            const t = msg.payload.text;
            if (!t) return true;
            // 命令容器/技能面板来的外部发送：逐条排队，不和用户输入单例合并
            post({ kind: "externalPrompt", text: t });
            return true;
        }
        case "queueState":
            // 宿主维护的队列元数据（含来源/方式）→ 队列条渲染
            setQueue(msg.payload?.items ?? []);
            return true;
        case "toggleNotices":
            setExpanded();
            return true;
        case "sessionTitle":
            // 按钮行中间的当前会话名(含动态字号 )
            setSessionTitle(msg.payload);
            return true;
        case "noticesCleared":
            clearNotices();
            return true;
        case "tourActionResult":
            handleTourActionResult(msg.payload);
            return true;
        case "translateResult":
            handleTranslateResult(msg.payload);
            return true;
        default:
            return false;
    }
}
