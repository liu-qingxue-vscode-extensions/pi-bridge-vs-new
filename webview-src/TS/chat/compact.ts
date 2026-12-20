/**
 * compact.ts - 压缩上下文(B22):按钮 + 压缩气泡
 *
 * [为什么需要"压缩"?]
 *   上下文窗口是有限的 聊久了必然装不下
 *   压缩 = 让 LLM 把前面的历史[总结成一段]然后丢掉原文
 *
 * [三种触发原因(实测自 pi 源码 agent-session.js )]
 *   manual    → 用户点了按钮 (本模块的按钮 )
 *   threshold → [提前预防]上下文用量到了阈值就自动压 不打断任何东西
 *   overflow  → [已经出事了]AI 的一次响应超窗口失败 / 被 maxTokens 截断
 *               pi 的救场:剔除那条坏消息 → 压缩 → [自动重试一次]
 *               → 用户的 prompt 不会丢 会重跑
 *               → 重试还失败才带 errorMessage(这时才是真失败 )
 *
 * [气泡为什么不进快照?]
 *   和重连提示同理 :它是[过程事件]不进会话文件
 *   → webview 重建后自然消失 语义天然对齐
 */
import { btnCompact, messagesEl } from "./dom.js";
import { ui } from "./state.js";
import { scrollToBottom } from "./bubbles.js";
import { post } from "../post.js";
import { setCompactionBusy } from "./input.js";
import { CompactionReason } from "../../../pub-type/backend-chat-msg/compaction.js";
import { PatchOf } from "../back-type.js";
/** 三种原因的中文说法 */
const REASON_TEXT: Record<CompactionReason, string> = {
    manual: "手动触发",
    threshold: "上下文接近上限(自动预防)",
    overflow: "上一次响应超窗口(自动救场)",
};

/** 点按钮 → 只发意图(转圈/气泡只由 pi 事件驱动, 取消确认时界面不会假忙) */
export function setupCompact(): void {
    btnCompact.addEventListener("click", () => {
        post({ kind: "compact" });
    });
}

/** 兜底定时器: 万一没收到 compaction_end(pi 崩溃等) → 最多转 5 分钟后恢复 */
let spinnerFallbackTimer: number | undefined;

function clearSpinnerFallback(): void {
    if (spinnerFallbackTimer !== undefined) {
        window.clearTimeout(spinnerFallbackTimer);
        spinnerFallbackTimer = undefined;
    }
}

function armSpinnerFallback(): void {
    clearSpinnerFallback();
    spinnerFallbackTimer = window.setTimeout(() => {
        spinnerFallbackTimer = undefined;
        btnCompact.classList.remove("spinning");
        setCompactionBusy(false);
    }, 5 * 60_000);
}

/** 拿到(或新建)本次压缩的气泡 - 同一批压缩复用同一个气泡 */
function ensureBubble(): HTMLElement {
    let el = ui.compactBubbleEl;
    if (!el || el.dataset.done === "true") {
        const wrap = document.createElement("div");
        wrap.className = "bubble-wrap notice";
        el = document.createElement("div");
        el.className = "bubble notice compact";
        el.dataset.done = "false";
        wrap.appendChild(el);
        messagesEl.appendChild(wrap);
        ui.compactBubbleEl = el;
        scrollToBottom();
    }
    return el;
}

/** 压缩开始 → 建气泡「正在压缩上下文...」 */
export function showCompactionStart(reason: CompactionReason): void {
    const el = ensureBubble();
    el.classList.remove("failed", "ok");
    el.dataset.done = "false";
    const why = REASON_TEXT[reason];
    el.textContent = `正在压缩上下文...(${why})`;
    btnCompact.classList.add("spinning");
    setCompactionBusy(true);
    armSpinnerFallback();
    scrollToBottom();
}

type CompactionEndData = PatchOf<"compactionEnd">["payload"]
/**
 * 压缩结束 → 原地改成结果
 *
 * 四种结局:
 *   aborted         → 被中断(点了中断按钮 / 手动取消 )
 *   errorMessage    → 真失败(overflow 救场重试也失败了 )
 *   willRetry       → 完成了,正在重试刚才那次请求
 *   else            → 正常完成 显示省了多少 token
 */
export function showCompactionEnd(p: CompactionEndData): void {
    clearSpinnerFallback();
    btnCompact.classList.remove("spinning");
    setCompactionBusy(false);
    const el = ensureBubble();
    el.dataset.done = "true";

    const fmt = (n?: number) =>
        typeof n === "number" ? (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n)) : "?";

    if (p.errorMessage) {
        // 真失败(最重的一种 )
        el.classList.add("failed");
        el.textContent = `压缩失败:${p.errorMessage}`;
        return;
    }
    if (p.aborted) {
        el.textContent = "压缩被中断";
        return;
    }
    el.classList.add("ok");
    const saved =
        typeof p.tokensBefore === "number" && typeof p.tokensAfter === "number"
            ? ` ${fmt(p.tokensBefore)} → ${fmt(p.tokensAfter)} tokens `
            : "";
    const retry = p.willRetry ? " 正在重试刚才那次请求..." : "";
    el.textContent = `压缩完成${saved}${retry}`;
}
