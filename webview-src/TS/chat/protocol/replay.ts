/**
 * protocol/replay.ts - 快照重放、配置变化重画、agentState 的协议处理
 */
import { messagesEl } from "../dom.js";
import { ui } from "../state.js";
import { post } from "../../post.js";
import { refreshForkButtons, removePending, showPending } from "../bubbles.js";
import { clearQueueing } from "../inserting.js";
import { renderNotices, resetNotices } from "../noticeboard.js";
import { resetLiveEstimates } from "../live-estimates.js";
import { setStatusSnapshot } from "../ext-status.js";
import { renderSnapshotBubbles } from "../snapshot-render.js";
import { setAgentState, syncPadding } from "../input.js";
import type { BackMsg } from "../../back-type.js";
import { decideReplay, replayStyleKey, shouldFinalizeSnapshot } from "./rules.js";
import { cmdCache } from "./state.js";

export type Snapshot = BackMsg<"snapshot">["payload"];

/**
 * 最近一次快照(改配置要重画时用 )
 * ⚠️ 必须显式 = null: requestReplayForConfig 靠 `=== null` 判断"还没收到过快照",
 *    undefined 会让它直接进 replaySnapshot(undefined) → 首屏就抛错
 */
let lastSnapshot: Snapshot | null = null;
/** 重放待办:正在流式输出时改配置 → 延到空闲再重做 */
let replayPending = false;
/** 快照轮次:旧渐进重放的收尾回调不能碰到新快照的 DOM */
let snapshotSeq = 0;
/** 任务是否在跑(流式输出中)*/
let agentBusy = false;
/** 上次应用样式变量时参与"是否需要整页重画"的键（状态栏/展开方式等纯实时项不算） */
let lastReplayKey = "";

/**
 * 按[最新配置]重画已渲染内容
 * 配置变化时：无快照跳过；流式中延后到 agent_settled；空闲时向宿主请求最新快照
 * （不能用本地 lastSnapshot 重放，那会把界面打回旧会话/旧状态）
 */
export function requestReplayForConfig(): void {
    const decision = decideReplay(lastSnapshot !== null, agentBusy);
    if (decision === "skip") return;
    if (decision === "defer") {
        replayPending = true;
        return;
    }
    post({ kind: "requestSnapshot" });
}

/** 记录一次 styleVars 并检测是否需要重画（纯实时项不算结构变化） */
export function trackStyleVarsForReplay(vars: Record<string, string>): void {
    const key = replayStyleKey(vars);
    if (lastReplayKey && key !== lastReplayKey) requestReplayForConfig();
    lastReplayKey = key;
}

/**
 * 全量重放(webview 重建 / 视图重开时)
 * @param opts.keepNotices 保留现有通知(改配置重画时用 )
 *                         不传 = 用快照里的通知重建(webview 重建时 )
 * @returns Promise = 长快照正在渐进加载(先尾后头); null = 已完成
 */
export function replaySnapshot(
    payload: Snapshot,
    opts?: { keepNotices: boolean },
): Promise<void> | null {
    lastSnapshot = payload; // 记住它:改配置时要靠它重画
    const snap = payload;

    messagesEl.innerHTML = "";
    resetLiveEstimates();
    setStatusSnapshot(snap.statuses ?? []);
    ui.bubble = null;
    ui.pendingEl = null; // 重建后不保留旧占位引用
    ui.lastThinkBubble = null;
    // 通知(默认从快照重建;改配置重画时保留现有 )
    if (opts?.keepNotices) {
        renderNotices();
    } else {
        resetNotices(snap.notices);
    }

    return renderSnapshotBubbles(snap.bubbles, cmdCache);
}

/** 处理 snapshot 消息：序列号保护旧渐进加载的收尾，完成后补分叉刀/清队列/同步留白/滚底 */
export function handleSnapshotPayload(payload: Snapshot): void {
    const seq = ++snapshotSeq;
    const finish = (): void => {
        if (!shouldFinalizeSnapshot(seq, snapshotSeq)) return;
        refreshForkButtons();
        clearQueueing();
        syncPadding();
        if (ui.autoScroll) messagesEl.scrollTop = messagesEl.scrollHeight;
    };
    const loading = replaySnapshot(payload);
    if (loading) void loading.then(finish);
    else finish();
}

/** 处理 agentState：working 显示占位；idle 清 userAborted 并执行延后的配置重画 */
export function handleAgentState(state: "working" | "idle"): void {
    setAgentState(state);
    agentBusy = state === "working";
    if (state === "working") {
        showPending();
    } else {
        // 任务彻底结束(settled 一定晚于 auto_retry_end )→ 清中断标志
        ui.userAborted = false;
        removePending();
        // 流式期间积压的“配置重放”现在可以做了
        if (replayPending) {
            replayPending = false;
            requestReplayForConfig();
        }
    }
}

