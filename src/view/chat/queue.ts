/**
 * chat/queue - 插话/排队队列状态与发送
 *
 * 负责 queueItems 元数据、pi queue_update 对账、steer/follow_up 切换、清空与回填用户插话。
 * 发送统一走 prompt + streamingBehavior：扩展命令在 pi 中只有 prompt 才会立即执行。
 */
import type { InsertMode } from "../../../pub-type/frontend-msg.js";
import type { QueueItemView } from "../../../pub-type/backend-chat-msg/index.js";
import type { PiClient } from "../../pi/client.js";
import { readVscodeSetting } from "../settings/vscode-settings.js";
import { createVSLogger } from "../../logger.js";
import type { ChatPost } from "./chat-post.js";

const log = createVSLogger("chat-queue");

export type QueueDisposition = "queued" | "handled" | "started" | "unknown";

export interface ChatQueueDeps {
    pi: PiClient;
    post: ChatPost;
}

/** 队列元数据（pi 只存文本数组；这里维护每条来源/方式，供渲染与清空回填用户插话） */
export class ChatQueue {
    private items: QueueItemView[] = [];
    private nextId = 0;
    /** 自己改队列（clear_queue + 重发）期间忽略中间 queue_update（计数支持并发发送） */
    private mutationDepth = 0;

    constructor(private readonly deps: ChatQueueDeps) {}

    /** 配置里的插话默认方式（steer 快 / follow_up 慢） */
    private defaultInsertMode(): InsertMode {
        const raw = readVscodeSetting("pi-bridge.input.insertMode", "steer");
        return raw === "follow_up" ? "follow_up" : "steer";
    }

    /**
     * 发送排队消息（统一走 prompt + streamingBehavior，不用 steer/follow_up RPC）：
     *   · steer      → 当前轮次后立刻插话
     *   · follow_up  → 整个任务结束后再插
     *   · 扩展命令（/mode、/audit 等）在 pi 中只有 prompt 才会识别并立即执行；
     *     steer/follow_up 明确拒绝扩展命令。
     *   · 返回 disposition：queued=真的进队列；handled=命令被扩展直接消费；
     *     started=发送瞬间已经空闲并启动。
     */
    private async sendQueued(
        mode: InsertMode,
        message: string,
    ): Promise<{ ok: boolean; disposition: QueueDisposition }> {
        try {
            const streamingBehavior = mode === "follow_up" ? "followUp" : "steer";
            const r = await this.deps.pi.send({ type: "prompt", message, streamingBehavior });
            if (!r.success) {
                log.warn(`${mode} 未成功: ${r.error}`);
                return { ok: false, disposition: "unknown" };
            }
            let disposition: QueueDisposition = "unknown";
            if (r.command === "prompt") {
                const d = r.data;
                if (d.disposition === "queued" || d.disposition === "handled" || d.disposition === "started") {
                    disposition = d.disposition;
                }
            }
            return { ok: true, disposition };
        } catch (err) {
            log.warn(`${mode} 异常: ${errText(err)}`);
            return { ok: false, disposition: "unknown" };
        }
    }

    /** 把当前队列元数据推给前端（队列条渲染以此为准） */
    pushState(): void {
        this.deps.post("queueState", { items: this.items.map((x) => ({ ...x })) });
    }

    /** pi 的队列变化事件：按 pi 的数组同步（保留已有条目的来源/方式/id） */
    onQueueUpdate(steering: readonly string[], followUp: readonly string[]): void {
        if (this.mutationDepth > 0) return;
        const old = this.items.map((item) => ({ item, used: false }));
        const take = (mode: InsertMode, text: string): QueueItemView => {
            const hit = old.find((x) => !x.used && x.item.mode === mode && x.item.text === text);
            if (hit) {
                hit.used = true;
                return { ...hit.item };
            }
            return { id: ++this.nextId, text, mode, source: "external" };
        };
        this.items = [
            ...steering.map((t) => take("steer", t)),
            ...followUp.map((t) => take("follow_up", t)),
        ];
        this.pushState();
    }

    /**
     * 排队一条消息：
     *   · 普通文本 → 进 pi 队列并记入 queueItems；
     *   · 扩展命令（/mode 等）→ pi 立即执行（disposition=handled），
     *     不进入队列、不生成队列项目，避免出现永远不消失的假排队项。
     */
    async enqueue(text: string, source: "user" | "external"): Promise<void> {
        const mode = this.defaultInsertMode();
        this.mutationDepth++;
        let result: { ok: boolean; disposition: QueueDisposition } = { ok: false, disposition: "unknown" };
        try {
            result = await this.sendQueued(mode, text);
        } finally {
            this.mutationDepth--;
        }
        if (!result.ok) {
            if (source === "user") this.deps.post("insertToInput", { text });
            else log.warn(`外部命令排队失败: ${text.slice(0, 60)}`);
            return;
        }
        if (result.disposition === "handled" || result.disposition === "started") return;
        this.items.push({ id: ++this.nextId, text, mode, source });
        this.pushState();
    }

    /** 队列项右键：把指定 id 的那一条切换到另一种插话方式（clear_queue 后按新方式重发全部） */
    async switchMode(rawId: unknown, rawMode: unknown): Promise<void> {
        const id = typeof rawId === "number" && Number.isFinite(rawId) ? rawId : -1;
        const target: InsertMode = rawMode === "follow_up" ? "follow_up" : "steer";
        const item = this.items.find((x) => x.id === id);
        if (!item || item.mode === target || !this.deps.pi.isStarted()) return;
        this.mutationDepth++;
        try {
            const cleared = await this.deps.pi.send({ type: "clear_queue" });
            if (!cleared.success || cleared.command !== "clear_queue") return;
            item.mode = target;
            for (const e of this.items) {
                const r = await this.sendQueued(e.mode, e.text);
                if (!r.ok) log.warn(`切换插话方式重发失败: ${e.text.slice(0, 60)}`);
            }
        } catch (err) {
            log.warn(`切换插话方式异常: ${errText(err)}`);
        } finally {
            this.mutationDepth--;
            this.pushState();
        }
    }

    /**
     * 清空整个队列：
     *   · returnUser=true（右键清空 / 中断）→ 把所有未完成的用户插话按换行拼起来放回输入区；
     *   · 命令内容不返回输入区。
     */
    async clear(returnUser: boolean): Promise<void> {
        try {
            const userText = returnUser
                ? this.items
                      .filter((x) => x.source === "user")
                      .map((x) => x.text)
                      .join("\n")
                : "";
            // 本地 items 为空说明 pi 队列里没有排队项：跳过 clear_queue 往返，
            // 让“答完立刻中断”的 abort 尽快送到 pi（避免模型先跑起来）。
            if (this.items.length > 0 && this.deps.pi.isStarted()) {
                this.mutationDepth++;
                try {
                    const r = await this.deps.pi.send({ type: "clear_queue" });
                    if (!r.success || r.command !== "clear_queue") {
                        if (!r.success) log.warn(`清空队列失败: ${r.error}`);
                        return;
                    }
                } finally {
                    this.mutationDepth--;
                }
            }
            this.items = [];
            this.pushState();
            if (userText) this.deps.post("insertToInput", { text: userText });
        } catch (err) {
            log.warn(`清空队列异常: ${errText(err)}`);
        }
    }
}

function errText(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}
