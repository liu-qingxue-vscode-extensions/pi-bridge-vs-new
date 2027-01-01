/**
 * app/wire-pi-events - pi 原始事件路由（调试板 / 状态 / 聊天 / 提案 / 剧本 / 交互）
 *
 * 保持原 main.ts 中的处理顺序：调试与状态观察 → 业务事件 → 交互消费 → ChatPatch。
 */
import * as vscode from "vscode";
import type { PiClient } from "../pi/client.js";
import type { Chat } from "../view/chat/index.js";
import type { ChatHost } from "../view/chat/host.js";
import type { ChatState } from "../view/chat/state.js";
import type { ChatStatus } from "../view/chat/status.js";
import type { InteractionHost } from "../view/interaction/host.js";
import type { SessionController } from "../view/session/controller.js";
import type { ProposalComments } from "../view/proposal-comments.js";
import type { ProposalTakeReview } from "../view/proposal-take-review.js";
import type { TourPlayer } from "../view/tour/player.js";
import type { ToursPanel } from "../view/tours/index.js";
import type { ToursActions } from "../view/tours/actions.js";
import type { DebugPanel } from "../view/debug/index.js";
import type { PiStateTracker } from "../view/chat/pi-state.js";
import { createNoticePatch, customMessagePatch, extractText, toChatPatch } from "../bridge/format-backend.js";
import { PROPOSAL_ENTRY_CUSTOM_TYPE, parseProposalPayload } from "../bridge/proposal.js";
import {
    PROPOSAL_RESET_ENTRY_CUSTOM_TYPE,
    PROPOSAL_TAKE_ENTRY_CUSTOM_TYPE,
    parseProposalTakeEntry,
} from "../bridge/proposal-take.js";
import { TOUR_PLAY_ENTRY_CUSTOM_TYPE, parseTourPlayEntry } from "../bridge/tour/index.js";
import { pushCmdSummaries } from "../bridge/cmd-summary.js";
import { interactionNotice, notifyAgentDone } from "../pi/notify.js";
import { CacheMissTracker, cacheMissNoticeText } from "../bridge/cache-miss.js";
import { findModelPrice, getModelPrices } from "../pi/model-limits.js";
import { compactHome } from "../utils/paths.js";
import { vsSettings } from "../vs-settings.js";
import { createVSLogger } from "../logger.js";

const log = createVSLogger("main");

export interface PiEventWiringDeps {
    pi: PiClient;
    debug: DebugPanel;
    piState: PiStateTracker;
    chat: Chat;
    chatHost: ChatHost;
    chatState: ChatState;
    status: ChatStatus;
    interaction: InteractionHost;
    sessions: SessionController;
    proposal: ProposalComments;
    takeReview: ProposalTakeReview;
    tourPlayer: TourPlayer;
    toursPanel: ToursPanel;
    toursActions: ToursActions;
    cwd: string;
}

export function wirePiEvents(deps: PiEventWiringDeps): void {
    const {
        pi,
        debug,
        piState,
        chat,
        chatHost,
        chatState,
        status,
        interaction,
        sessions,
        proposal,
        takeReview,
        tourPlayer,
        toursPanel,
        toursActions,
        cwd,
    } = deps;

    /** 自定义消息去重: 同类型+同内容 2 秒内视为同一条(两条事件通道只渲染一次) */
    const recentCustom = new Map<string, number>();
    const claimCustomRendered = (customType: unknown, content: unknown): boolean => {
        const now = Date.now();
        for (const [k, t] of recentCustom) {
            if (now - t > 5000) recentCustom.delete(k);
        }
        const key = `${typeof customType === "string" ? customType : "custom"}|${JSON.stringify(content)}`;
        const prev = recentCustom.get(key);
        if (prev !== undefined && now - prev < 2000) return false;
        recentCustom.set(key, now);
        return true;
    };

    /** 最近一条 assistant 正文（讨论回答回填用） */
    let lastAssistantText = "";
    /** cache miss 检测器：等价 pi TUI 的 detectCacheMiss（RPC 不直接给通知事件） */
    const cacheMiss = new CacheMissTracker((provider, model) => {
        const price = findModelPrice(getModelPrices(), model, provider);
        return price?.cacheRead;
    });

    pi.onEvent((event) => {
        debug.log(event);
        piState.onEvent(event);
        chatHost.onPiEvent(event);
        if (event.type === "pi_starting" || event.type === "pi_ready" || event.type === "pi_exit") {
            cacheMiss.reset();
        }
        if (event.type === "entry_appended") {
            cacheMiss.onEntry(event.entry);
        }
        if (event.type === "message_end" && event.message.role === "assistant") {
            const sr = event.message.stopReason;
            const miss = cacheMiss.onAssistantMessage(event.message);
            if (sr !== "aborted" && sr !== "error" && miss) {
                const text = cacheMissNoticeText(miss);
                if (text) chatState.apply(createNoticePatch(text, "warn"));
            }
        }
        if (event.type === "agent_start") lastAssistantText = "";
        if (event.type === "message_end" && event.message.role === "assistant") {
            const content = Object.getOwnPropertyDescriptor(event.message, "content")?.value;
            const text = extractText(content).trim();
            if (text) lastAssistantText = text;
        }
        // in-pi 扩展提交的单提案（不落盘；新提案覆盖旧提案）
        if (
            event.type === "entry_appended" &&
            event.entry.type === "custom" &&
            event.entry.customType === PROPOSAL_ENTRY_CUSTOM_TYPE
        ) {
            const data = Object.getOwnPropertyDescriptor(event.entry, "data")?.value;
            const payload = parseProposalPayload(data);
            if (payload) {
                if (!chatHost.requireInPi()) {
                    log.warn("in-pi 注入已关闭，忽略收到的提案条目");
                } else {
                    void (async () => {
                        await takeReview.supersede("被新的单提案顶掉");
                        const sessionFile = await sessions.resolveActiveSessionFile();
                        await proposal.show(payload, sessionFile);
                    })();
                }
            } else log.warn("收到 vs-proposal 自定义条目但数据不合法，已忽略");
        }
        // in-pi 提案监控 start/end 条目
        if (
            event.type === "entry_appended" &&
            event.entry.type === "custom" &&
            event.entry.customType === PROPOSAL_TAKE_ENTRY_CUSTOM_TYPE
        ) {
            const data = Object.getOwnPropertyDescriptor(event.entry, "data")?.value;
            const take = parseProposalTakeEntry(data);
            if (!take) {
                log.warn("收到 vs-proposal-take 自定义条目但数据不合法，已忽略");
            } else if (!chatHost.requireInPi()) {
                log.warn("in-pi 注入已关闭，忽略收到的提案监控条目");
            } else if (take.phase === "start") {
                if (takeReview.isActive()) void takeReview.supersede("被新的提案监控顶掉");
            } else {
                void (async () => {
                    const sessionFile = await sessions.resolveActiveSessionFile();
                    await proposal.supersede("被新的提案监控大提案顶掉");
                    await takeReview.showTake(data, sessionFile);
                })().catch((err) => log.error(`处理提案监控结束条目失败: ${err instanceof Error ? err.message : String(err)}`));
            }
        }
        // in-pi 扩展发来的剧本播放请求
        if (
            event.type === "entry_appended" &&
            event.entry.type === "custom" &&
            event.entry.customType === TOUR_PLAY_ENTRY_CUSTOM_TYPE
        ) {
            const data = Object.getOwnPropertyDescriptor(event.entry, "data")?.value;
            const payload = parseTourPlayEntry(data);
            if (!payload) {
                log.warn("收到 vs-tour-play 自定义条目但数据不合法，已忽略");
            } else if (!chatHost.requireInPi()) {
                log.warn("in-pi 注入已关闭，忽略收到的剧本播放请求");
            } else {
                void tourPlayer.playFromEntry(payload).then((r) => {
                    if (!r.ok && r.error) void vscode.window.showWarningMessage(`剧本播放失败: ${r.error}`);
                    if (toursPanel.isOpen()) void toursActions.refresh();
                });
            }
        }
        // 草稿仓库被 pi 命令重置：打断当前审核
        if (
            event.type === "entry_appended" &&
            event.entry.type === "custom" &&
            event.entry.customType === PROPOSAL_RESET_ENTRY_CUSTOM_TYPE
        ) {
            void takeReview.abortByReset();
        }
        // AI 完成一轮工作 → 提醒(off / vscode / system; 用户手动中断的不提醒)
        if (event.type === "agent_settled") {
            if (!event.aborted) {
                proposal.answerPendingDiscussion(lastAssistantText);
                takeReview.answerPendingDiscussion(lastAssistantText);
                const title = "pi 已完成工作";
                const body = cwd ? `工作目录 ${compactHome(cwd)}` : "任务已结束";
                notifyAgentDone(vsSettings.get("pi-bridge.notice.onAgentDone"), title, body, {
                    showVscode: (t, b) => void vscode.window.showInformationMessage(`${t} · ${b}`),
                });
            } else {
                proposal.abortPendingDiscussion();
                takeReview.abortPendingDiscussion();
            }
            lastAssistantText = "";
        }
        // 审核期间 AI 工具执行结束：检查是否产生新草稿提交（AI 修改工作区 → 审核中止）
        if (event.type === "tool_execution_end" && takeReview.isActive()) {
            const name = typeof event.toolName === "string" && event.toolName ? event.toolName : "tool";
            void takeReview.onToolExecutionEnd(name);
        }
        // bash 开跑 → 解析主体命令推给前端填摘要行(宿主侧做: 解析器不进前端包)
        if (event.type === "tool_execution_start" && event.toolName === "bash" && event.toolCallId) {
            const raw = event.args;
            const obj = raw && typeof raw === "object" ? (raw as { command?: unknown }) : null;
            if (typeof obj?.command === "string") {
                void pushCmdSummaries([{ callId: event.toolCallId, command: obj.command }], (kind, payload) => chat.post(kind, payload));
            }
        }
        // 压缩条目落盘 ⇒ 界面跟着塌缩(摘要 + 保留段), 否则界面与 pi 上下文脱节
        if (event.type === "entry_appended" && event.entry.type === "compaction") {
            void sessions.rebuildAfterCompaction();
        }
        // 自定义消息(custom_message)可能从两条路来:
        //   message_start(role=custom) 或 entry_appended(entry.type=custom_message)
        //   pi 版本不同可能只走其一/两者都发 → 按 类型+内容 2 秒内去重
        let suppressChatPatch = false;
        if (event.type === "message_start" && event.message.role === "custom") {
            const m = event.message;
            if (m.display === false || !claimCustomRendered(m.customType, m.content)) {
                suppressChatPatch = true;
            }
        } else if (event.type === "entry_appended" && event.entry.type === "custom_message") {
            const en = event.entry;
            if (en.display !== false && claimCustomRendered(en.customType, en.content)) {
                const entryDetails =
                    en && typeof en === "object" ? Object.getOwnPropertyDescriptor(en, "details")?.value : undefined;
                const p = customMessagePatch({
                    customType: en.customType,
                    content: en.content,
                    display: en.display,
                    timestamp: en.timestamp,
                    details: entryDetails,
                });
                if (p) chatState.apply(p);
            }
            suppressChatPatch = true;
        }
        // get_state 回执(启动握手 / 切会话 / 重载探针) → 用新缓存刷新显示
        if (event.type === "response" && event.success && event.command === "get_state") {
            status.syncFromPi();
        }
        status.onPiEvent(event);
        // 顶部状态行累计用量：assistant / toolResult 用量、压缩、缓存预热等变化后刷新
        const usageChanged =
            (event.type === "message_end" &&
                (event.message.role === "assistant" || event.message.role === "toolResult")) ||
            event.type === "compaction_end" ||
            (event.type === "entry_appended" &&
                (event.entry.type === "compaction" ||
                    event.entry.type === "branch_summary" ||
                    event.entry.type === "usage"));
        if (usageChanged) void sessions.refreshUsage(true);
        if (event.type === "queue_update") {
            chatHost.onQueueUpdate(event.steering, event.followUp);
        }
        // 需要回复的 extension_ui_request 走交互面板(返回 true = 已消费)
        if (interaction.handleEvent(event)) {
            if (event.type === "extension_ui_request") {
                const title = Object.getOwnPropertyDescriptor(event, "title")?.value;
                const message = Object.getOwnPropertyDescriptor(event, "message")?.value;
                const notice = interactionNotice(
                    event.method,
                    typeof title === "string" ? title : "",
                    typeof message === "string" ? message : "",
                );
                notifyAgentDone(
                    vsSettings.get("pi-bridge.notice.onAgentDone"),
                    notice.title,
                    notice.body,
                    { showVscode: (t, b) => void vscode.window.showInformationMessage(`${t} · ${b}`) },
                );
            }
            return;
        }
        if (suppressChatPatch) return;
        toChatPatch(event, (msg) => {
            if (msg.kind === "patch") {
                chatState.apply(msg.payload);
            } else if ("payload" in msg) {
                chat.postRaw(msg.kind, msg.payload);
            } else {
                chat.postRaw(msg.kind, undefined);
            }
        });
    });
}
