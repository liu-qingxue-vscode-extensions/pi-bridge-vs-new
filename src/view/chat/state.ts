/**
 * ChatState - 插件端的聊天状态(**权威状态**)
 *
 * [为什么权威状态在插件端,而不是 webview?]
 *   webview 在切走 tab 时可能被销毁 → 状态放里面会丢.
 *   webview 只是"显示器":状态在这里,重建时靠 snapshot() 重放.
 *
 * [数据流]
 *   pi 事件 → format-backend → ChatPatch → ChatState.apply()
 *        → onChange(ChatView.post) → webview 渲染
 *   webview 重建 → "ready" → snapshot() 重放全量
 *
 * [类型全部从 pub-type 派生]
 *   不在这里另写一份 Bubble / ChatPatch / ToolData ——
 *   pub-type 改了这里自动跟着变,对不上就编译错误。
 */
import type { ChatPatch } from "../../../pub-type/backend-chat-msg/patch.js";
import type { SnapBlock, ToolData } from "../../../pub-type/backend-chat-msg/tool-block.js";
import type { UiNotice } from "../../../pub-type/backend-chat-msg/snapshot.js";
import type { BackMsg } from "../../../pub-type/backend-msg.js";

/** 快照载荷(与推给前端的 snapshot 消息同形) */
export type SnapshotPayload = BackMsg<"snapshot">["payload"];
/** 一个气泡 / 一个块 —— 直接取自快照类型, 不手写 */
type Bubble = SnapshotPayload["bubbles"][number];

/** 把工具数据(ToolData)合并进一个块(ToolBlockFields 是块的超集) */
function mergeToolFields(block: SnapBlock, data: ToolData | undefined): void {
    if (!data) return;
    if (data.args !== undefined) block.args = data.args;
    if (data.resultParts !== undefined) block.resultParts = data.resultParts;
    if (data.resultIsError !== undefined) block.resultIsError = data.resultIsError;
    if (data.details !== undefined) block.details = data.details;
    if (data.partialParts !== undefined) block.partialParts = data.partialParts;
    if (data.executing !== undefined) block.executing = data.executing;
}

export class ChatState {
    /** 所有气泡(权威状态) */
    private readonly bubbles: Bubble[] = [];
    /** 通知环形缓冲(不进 bubbles → 独立存) */
    private readonly notices: UiNotice[] = [];
    /** 扩展 setStatus 状态：注册顺序固定 + 当前文本（null = 已清空） */
    private readonly statusOrder: string[] = [];
    private readonly statusTexts = new Map<string, string | null>();
    /** 通知环形缓冲上限(由配置 pi-bridge.notice.bufferSize 决定) */
    private noticeLimit = 50;
    /** 压缩块 id 序号 */
    private compSeq = 0;
    /** 完整历史模式下: 新气泡是否属于"已被压缩"区段(compactedMark 切换) */
    private compacted = false;

    /** 状态变化的订阅者(视图订阅它,把 patch 推给 webview) */
    private readonly listeners = new Set<(patch: ChatPatch) => void>();

    /** 订阅状态变化, 返回取消订阅函数 */
    onChange(listener: (patch: ChatPatch) => void): () => void {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }

    /** 全量快照(webview 重建时重放用); 通知 + 状态栏一起带出去 */
    snapshot(): SnapshotPayload {
        return {
            bubbles: this.bubbles,
            notices: this.notices,
            statuses: this.statusOrder.map((key) => ({ key, text: this.statusTexts.get(key) ?? null })),
        };
    }

    /** pi 进程重载后旧扩展状态失效（切会话不清，因为还是同一个 pi 进程） */
    clearStatuses(): void {
        this.statusOrder.length = 0;
        this.statusTexts.clear();
    }

    /** 清空全部气泡(pi 重启 / 切会话后调用) */
    reset(): void {
        this.bubbles.length = 0;
        this.compacted = false;
    }

    /** 设置通知容量(环形缓冲上限), 超出丢掉最旧的 */
    setNoticeLimit(n: number): void {
        if (!Number.isFinite(n) || n <= 0) return;
        this.noticeLimit = Math.floor(n);
        this.trimNotices();
    }

    /** 移除单条通知(前端点 ✕ 时由上层调用), 必须广播回前端 */
    removeNotice(id: number): void {
        const i = this.notices.findIndex((n) => n.id === id);
        if (i < 0) return;
        this.notices.splice(i, 1);
        this.emit({ kind: "noticeRemove", id });
    }

    /** 清空全部通知(面板头部的"清空"按钮) */
    clearNotices(): void {
        this.notices.length = 0;
    }

    /** 环形缓冲裁剪: 超过上限就丢最早的 */
    private trimNotices(): void {
        while (this.notices.length > this.noticeLimit) this.notices.shift();
    }

    /** 按 callId 在所有气泡里找工具块 */
    findToolBlock(callId: string): SnapBlock | undefined {
        for (const bubble of this.bubbles) {
            for (const blk of bubble.blocks) {
                if (blk.type === "tool" && blk.toolCallId === callId) return blk;
            }
        }
        return undefined;
    }

    /** 按 compId 找压缩块(送去编辑器用) */
    findCompactionBlock(compId: string): SnapBlock | undefined {
        for (const bubble of this.bubbles) {
            for (const blk of bubble.blocks) {
                if (blk.type === "compaction" && blk.compId === compId) return blk;
            }
        }
        return undefined;
    }

    /** 统一入口: 应用一条渲染指令(format 层翻译后由上层调用) */
    apply(patch: ChatPatch): void {
        this.applyToState(patch);
        this.emit(patch);
    }

    /**
     * 静默应用(只更新权威状态, 不广播 patch)
     *   用于历史重放: 重建完直接推 snapshot 全量, 避免同一批历史被 patch 流 + snapshot 渲染两遍
     */
    applySilent(patch: ChatPatch): void {
        this.applyToState(patch);
    }

    private applyToState(patch: ChatPatch): void {
        switch (patch.kind) {
            case "startBubble": {
                // 用户消息可能自带内容 → 包成一个 text 块; AI 一般空串靠后续 append
                const userBlock =
                    patch.text !== "" || patch.estimate !== undefined
                        ? [{ type: "text" as const, text: patch.text, ...(patch.estimate !== undefined ? { estimate: patch.estimate } : {}) }]
                        : [];
                this.bubbles.push({
                    role: patch.role,
                    blocks: userBlock,
                    done: false,
                    ...(this.compacted ? { compacted: true } : {}),
                });
                break;
            }

            case "append": {
                const last = this.bubbles.at(-1);
                if (!last) return;
                // 已封口却还有增量 → 重新打开(时序问题,旧注释里有实测说明)
                last.done = false;
                const lastBlock = last.blocks.at(-1);
                const est = patch.estimate !== undefined ? { estimate: patch.estimate } : {};
                if (lastBlock && lastBlock.type === patch.block) {
                    lastBlock.text = (lastBlock.text ?? "") + patch.text;
                    if (patch.estimate !== undefined) {
                        const prev = lastBlock.estimate;
                        if (prev && patch.estimate) {
                            const sum = (a: number | null, b: number | null): number | null =>
                                a === null && b === null ? null : (a ?? 0) + (b ?? 0);
                            lastBlock.estimate = {
                                input: sum(prev.input, patch.estimate.input),
                                output: sum(prev.output, patch.estimate.output),
                                thinking: sum(prev.thinking, patch.estimate.thinking),
                                cost: sum(prev.cost, patch.estimate.cost),
                            };
                        } else {
                            lastBlock.estimate = patch.estimate;
                        }
                    }
                } else {
                    last.blocks.push({ type: patch.block, text: patch.text, ...est });
                }
                break;
            }

            case "endBubble": {
                const last = this.bubbles.at(-1);
                if (!last) break;
                // 精确暂停（turn_end abort）会带出一条空的 aborted assistant 消息：
                // 没有任何块且是中断 → 不算一条真实气泡，直接移除，避免污染快照/历史
                if (last.role === "assistant" && last.blocks.length === 0 && patch.stopReason === "aborted") {
                    this.bubbles.pop();
                    break;
                }
                // 用量 / 模型名不受封口判断影响(重试时可能多条 message_end 连续到)
                if (patch.usage) last.usage = patch.usage;
                if (patch.model) last.model = patch.model;
                if (typeof patch.durationMs === "number") last.durationMs = patch.durationMs;
                if (!last.done) last.done = true;
                break;
            }

            // ===== 工具气泡生命周期 =====
            case "toolStart": {
                const last = this.bubbles.at(-1);
                if (!last || last.done) return;
                last.blocks.push({
                    type: "tool",
                    text: "",
                    toolName: patch.name,
                    toolCallId: patch.callId,
                    toolDone: false,
                    argsText: "",
                });
                break;
            }

            case "toolArgs": {
                const blk = this.bubbles.at(-1)?.blocks.at(-1);
                if (blk?.type !== "tool") return;
                blk.argsText = (blk.argsText ?? "") + patch.text;
                break;
            }

            case "toolEnd": {
                const blk = this.bubbles.at(-1)?.blocks.at(-1);
                if (blk?.type !== "tool") return;
                blk.toolDone = true;
                mergeToolFields(blk, patch.args);
                if (patch.estimate !== undefined) blk.estimate = patch.estimate;
                break;
            }

            case "toolResult": {
                const blk = this.findToolBlock(patch.callId);
                if (!blk) return;
                mergeToolFields(blk, patch.args);
                if (patch.estimate !== undefined) blk.estimate = patch.estimate;
                break;
            }

            case "toolExecStart": {
                const blk = this.findToolBlock(patch.callId);
                if (!blk) return;
                mergeToolFields(blk, patch.args);
                blk.executing = true;
                break;
            }

            case "toolExecUpdate": {
                const blk = this.findToolBlock(patch.callId);
                if (!blk) return;
                mergeToolFields(blk, patch.args);
                blk.executing = true;
                break;
            }

            case "toolExecEnd": {
                const blk = this.findToolBlock(patch.callId);
                if (!blk) return;
                mergeToolFields(blk, patch.args);
                blk.executing = false;
                break;
            }

            // 思考边界 / 重连提示 / 压缩过程: 不改状态, 只转发给前端
            case "thinkStart":
            case "thinkEnd":
            case "retryNotice":
            case "retryNoticeTrue":
            case "retryNoticeFalse":
            case "compactionStart":
            case "compactionEnd":
                break;

            // 系统上下文消息: 是历史的一部分 → 进 bubbles
            case "systemBubble": {
                const sd = patch.systemData;
                this.bubbles.push({
                    role: "system",
                    blocks: [{
                        type: "system",
                        systemTime: sd.time,
                        sections: sd.sections,
                        toolsAdded: sd.toolsAdded,
                        toolsRemoved: sd.toolsRemoved,
                        ...(patch.estimate !== undefined ? { estimate: patch.estimate } : {}),
                    }],
                    done: true,
                    ...(this.compacted ? { compacted: true } : {}),
                });
                break;
            }

            // 自定义消息(扩展注入): 是历史的一部分 → 进 bubbles
            case "customBubble": {
                const cd = patch.customData;
                this.bubbles.push({
                    role: "custom",
                    blocks: [{
                        type: "custom",
                        customType: cd.customType,
                        text: cd.text,
                        time: cd.time,
                        ...(cd.customDetails !== undefined ? { customDetails: cd.customDetails } : {}),
                        ...(patch.estimate !== undefined ? { estimate: patch.estimate } : {}),
                    }],
                    done: true,
                    ...(this.compacted ? { compacted: true } : {}),
                });
                break;
            }

            // 完整历史模式: 切换后续气泡的"已压缩"标注
            case "compactedMark": {
                this.compacted = patch.on;
                break;
            }

            // 压缩结果: 是历史的一部分 → 进 bubbles
            case "compactionBubble": {
                const compId = patch.compId ?? `c${this.compSeq++}`;
                this.bubbles.push({
                    role: "compaction",
                    blocks: [{
                        type: "compaction",
                        summary: patch.compactionData.summary,
                        tokensBefore: patch.compactionData.tokensBefore,
                        time: patch.compactionData.time,
                        compId,
                    }],
                    done: true,
                    ...(this.compacted ? { compacted: true } : {}),
                });
                break;
            }

            // 扩展 setStatus：有内容才注册（空文本不占位）；已注册项清空保留顺序位置
            case "extStatus": {
                const known = this.statusOrder.includes(patch.key);
                if (patch.text === null || patch.text === "") {
                    if (known) this.statusTexts.set(patch.key, null);
                    break;
                }
                if (!known) this.statusOrder.push(patch.key);
                this.statusTexts.set(patch.key, patch.text);
                break;
            }

            // 通知: id / time 已由产生方(format 层)给齐 → 直接入环形缓冲
            case "notice": {
                this.notices.push(patch.uiNotice);
                this.trimNotices();
                break;
            }

            case "noticeRemove": {
                const i = this.notices.findIndex((n) => n.id === patch.id);
                if (i >= 0) this.notices.splice(i, 1);
                break;
            }

            default: {
                // 穷尽性守卫: pub-type 新增 patch kind 时这里编译报错
                const never: never = patch;
                return never;
            }
        }
    }

    private emit(patch: ChatPatch): void {
        for (const listener of this.listeners) listener(patch);
    }
}
