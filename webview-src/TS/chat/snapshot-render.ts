/**
 * snapshot-render.ts - 全量快照回放渲染(支持长历史"先尾后头"分批加载)
 *
 * [为什么要分批?]
 *   完整历史可能有上百条消息/工具块, 同步从第 0 条画到最后会把主线程占住一大段
 *   ⇒ 用户先看到空白/卡住, 然后整屏一起蹦出来。
 *
 * [策略]
 *   1. 短快照(<= 阈值)照旧同步一次画完(不引入额外异步)
 *   2. 长快照: 先只渲染[尾部]并滚到底部 → 让用户立刻看到最新内容;
 *      然后从尾部往头部按块[前插]更早的内容, 每块之间让出一次绘制;
 *      整个过程若用户没往上翻, 视口持续钉在最底部; 用户主动往上翻则不打扰
 *
 * [取消]每次 renderSnapshotBubbles 生成新 token; 旧任务在下一次让出后自查退出
 */
import { messagesEl } from "./dom.js";
import { ui } from "./state.js";
import { cmdLinesCache } from "./protocol/state.js";
import { createBubble } from "./bubbles.js";
import { appendMarkdown, finishMarkdown } from "./markdown.js";
import { beginCodeFitBatch, endCodeFitBatch } from "./code-fit.js";
import { createThinkingBubble } from "./thinking.js";
import { createToolBubble, fillToolBubble } from "./tool/index.js";
import { createCompactionBubbleSnapshot } from "./compact-bubble.js";
import { createCustomBubble } from "./custom-bubble.js";
import { clearProposalOutcomes } from "./proposal-outcome.js";
import { createSystemBubble } from "./system-bubble.js";
import { updateStatusBar } from "./topbar.js";
import { setWrapEstimate } from "./estimate-display.js";
import { computeSnapshotFallback } from "./snapshot-estimates.js";
import { createUsageBubble, hasUsageData } from "./usage-bubble.js";
import type { EstimateData } from "../../../pub-type/backend-chat-msg/estimate.js";
import { syncPadding } from "./input.js";
import { createLogger } from "../log.js";
import { BackMsg } from "../back-type.js";
import {
    findCompactedSplitIndex,
    nextScrollAfterPrepend,
    planSnapshotLoad,
} from "./snapshot-render/rules.js";

const log = createLogger("chat/snapshot");
type Snapshot = BackMsg<"snapshot">["payload"];
type Bubble = Snapshot["bubbles"][number];

let replayToken = 0;

function nextPaint(): Promise<void> {
    return new Promise((resolve) => {
        if (document.visibilityState === "visible" && typeof requestAnimationFrame === "function") {
            requestAnimationFrame(() => setTimeout(resolve, 0));
        } else {
            setTimeout(resolve, 0);
        }
    });
}

/**
 * 把 [from, to) 这一段气泡按顺序渲染到 messagesEl 末尾, 再整体摘成 DocumentFragment
 *   (现有各气泡创建函数都是"append 到 messagesEl" ⇒ 建完摘走即可用于前插)
 */
function renderRange(
    bubbles: Bubble[],
    from: number,
    to: number,
    splitIndex: number,
    cmdCache: Map<string, string[]>,
    fallback: Array<Array<EstimateData | null>>,
): DocumentFragment {
    const startNodeCount = messagesEl.childNodes.length;
    for (let i = from; i < to; i++) {
        const bubble = bubbles[i];
        const compacted = bubble.compacted === true;
        ui.role = bubble.role;

        // 标记已压缩区段(打在 wrapper 上, 让块间距背景也着色)
        const mark = <T extends HTMLElement | null>(el: T): T => {
            if (el && compacted) {
                const wrap = el.classList.contains("bubble-wrap") ? el : el.parentElement;
                (wrap ?? el).classList.add("compacted");
            }
            return el;
        };

        if (i === splitIndex) {
            const hr = document.createElement("div");
            hr.className = "compacted-split";
            hr.textContent = "- 以上是已被压缩的历史(pi 已不记得原文)-";
            messagesEl.appendChild(hr);
        }

        // 用户消息: 整条就是一个 user 气泡
        if (bubble.role === "user") {
            const el = mark(createBubble("user"));
            el.textContent = bubble.blocks.map((x) => x.text ?? "").join("");
            setWrapEstimate(el.parentElement, "user", bubble.blocks[0]?.estimate ?? fallback[i]?.[0]);
            ui.bubble = null;
            continue;
        }

        let last: HTMLElement | null = null;
        for (let bi = 0; bi < bubble.blocks.length; bi++) {
            const blk = bubble.blocks[bi];
            if (!blk) continue;
            const blockEstimate = blk.estimate ?? fallback[i]?.[bi] ?? null;
            if (blk.type === "compaction") {
                const comData = {
                    summary: blk.summary ?? "",
                    tokensBefore: blk.tokensBefore,
                    time: blk.time,
                };
                last = mark(createCompactionBubbleSnapshot(blk.compId ?? "", comData));
            } else if (blk.type === "tool") {
                last = mark(createToolBubble(blk.toolCallId || "", blk.toolName));
                fillToolBubble(last, {
                    ...blk,
                    commands: cmdCache.get(blk.toolCallId || ""),
                    commandLines: cmdLinesCache.get(blk.toolCallId || ""),
                });
                setWrapEstimate(last.parentElement, "tool", blockEstimate);
            } else if (blk.type === "custom") {
                last = mark(
                    createCustomBubble({
                        customType: blk.customType ?? "custom",
                        text: blk.text ?? "",
                        time: blk.time,
                        ...(blk.customDetails !== undefined ? { customDetails: blk.customDetails } : {}),
                    }),
                );
                setWrapEstimate(last, "custom", blockEstimate);
            } else if (blk.type === "system") {
                last = mark(
                    createSystemBubble({
                        time: blk.systemTime ?? null,
                        sections: blk.sections ?? {},
                        toolsAdded: blk.toolsAdded ?? [],
                        toolsRemoved: blk.toolsRemoved ?? [],
                    }),
                );
                setWrapEstimate(last, "system", blockEstimate);
            } else if (blk.type === "thinking") {
                if (!last || !last.classList.contains("thinking")) {
                    last = mark(createThinkingBubble("已思考"));
                }
                const body = last.querySelector<HTMLElement>(".think-body");
                if (body) appendMarkdown(body, blk.text ?? "");
                setWrapEstimate(last.parentElement, "thinking", blockEstimate);
            } else {
                if (!last || !last.classList.contains("text")) {
                    last = mark(createBubble("text"));
                }
                appendMarkdown(last, blk.text ?? "");
                setWrapEstimate(last.parentElement, "text", blockEstimate);
            }
            ui.bubble = last;
        }
        if (bubble.role === "assistant" && ui.showTokenSummary && hasUsageData(bubble.usage)) {
            createUsageBubble(bubble.usage, bubble.model, bubble.durationMs);
        }
    }

    const added = Array.from(messagesEl.childNodes).slice(startNodeCount);
    const frag = document.createDocumentFragment();
    for (const n of added) frag.appendChild(n);
    // 这一段的所有 markdown 气泡封尾(rich 重渲染公式等)
    frag.querySelectorAll<HTMLElement>(".bubble.text, .bubble.thinking .think-body").forEach(finishMarkdown);
    return frag;
}

function updateStatusFromBubbles(bubbles: Bubble[]): void {
    for (let i = bubbles.length - 1; i >= 0; i--) {
        const usage = bubbles[i].usage;
        if (usage) {
            updateStatusBar(usage, bubbles[i].model);
            break;
        }
    }
}

/**
 * 渲染一整份快照气泡
 * @returns null = 已同步完成; Promise = 长快照渐进加载中(全部插完后 resolve)
 */
export function renderSnapshotBubbles(
    bubbles: Bubble[],
    cmdCache: Map<string, string[]>,
): Promise<void> | null {
    const token = ++replayToken;
    clearProposalOutcomes();
    beginCodeFitBatch();
    const t0 = performance.now();
    const splitIndex = findCompactedSplitIndex(bubbles);
    const total = bubbles.length;
    const plan = planSnapshotLoad(total);
    const fallback = computeSnapshotFallback(bubbles, ui.modelPrices);

    // ── 短快照: 保持同步渲染 ──
    if (!plan.progressive) {
        const wasAuto = ui.autoScroll;
        ui.autoScroll = false; // 批量建 DOM 期间不让每次 createBubble 都滚一次
        const frag = renderRange(bubbles, 0, total, splitIndex, cmdCache, fallback);
        messagesEl.appendChild(frag);
        ui.autoScroll = wasAuto;
        ui.bubble = null;
        ui.role = bubbles.at(-1)?.role ?? "assistant";
        if (ui.autoScroll) messagesEl.scrollTop = messagesEl.scrollHeight;
        const t1 = performance.now();
        endCodeFitBatch(messagesEl);
        log.info(
            `⏱ replay 分段:建DOM ${(t1 - t0).toFixed(0)}ms · ` +
                `代码块宽度 ${(performance.now() - t1).toFixed(0)}ms(同步)`,
        );
        updateStatusFromBubbles(bubbles);
        return null;
    }

    // ── 长快照: 先尾部, 后头部, 持续底部锚定 ──
    const tailFrom = plan.tailFrom;
    ui.autoScroll = false; // 建块期间抑制内部 scrollToBottom
    const tailFrag = renderRange(bubbles, tailFrom, total, splitIndex, cmdCache, fallback);
    messagesEl.appendChild(tailFrag);
    ui.autoScroll = true; // 一次加载后默认看最新内容
    ui.bubble = null;
    ui.role = bubbles.at(-1)?.role ?? "assistant";
    messagesEl.scrollTop = messagesEl.scrollHeight;
    syncPadding();
    updateStatusFromBubbles(bubbles);
    const tTail = performance.now();

    const headRanges = plan.headRanges;
    log.info(
        `⏱ replay 分段:尾部 ${total - tailFrom}/${total} 条 ` +
            `${(tTail - t0).toFixed(0)}ms · 待加载头部 ${tailFrom} 条/${headRanges.length} 批`,
    );

    const run = async (): Promise<void> => {
        await nextPaint(); // 先让尾部画出来
        for (const r of headRanges) {
            if (token !== replayToken) return;
            const follow = ui.autoScroll;
            const prevTop = messagesEl.scrollTop;
            const prevHeight = messagesEl.scrollHeight;
            ui.autoScroll = false;
            const frag = renderRange(bubbles, r.from, r.to, splitIndex, cmdCache, fallback);
            messagesEl.insertBefore(frag, messagesEl.firstChild);
            if (follow) {
                // 用户在底部 → 继续钉在底部(最新内容保持可见)
                messagesEl.scrollTop = nextScrollAfterPrepend(
                    true, prevTop, messagesEl.scrollHeight, prevHeight, messagesEl.clientHeight,
                );
                ui.autoScroll = true;
            } else {
                // 用户已往上翻 → 保持他正在看的那段内容不跳
                messagesEl.scrollTop = nextScrollAfterPrepend(
                    false, prevTop, messagesEl.scrollHeight, prevHeight, messagesEl.clientHeight,
                );
                ui.autoScroll = false;
            }
            await nextPaint();
        }
        if (token !== replayToken) return;
        ui.bubble = null;
        ui.role = bubbles.at(-1)?.role ?? "assistant";
        endCodeFitBatch(messagesEl);
        syncPadding();
        if (ui.autoScroll) messagesEl.scrollTop = messagesEl.scrollHeight;
        log.info(
            `⏱ replay 全部完成: ${total} 条 · 总耗时 ${(performance.now() - t0).toFixed(0)}ms(尾先头后)`,
        );
    };
    return run();
}
