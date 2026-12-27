/**
 * session/replay - 会话历史重放、压缩后重建与历史模式切换
 *
 * 只负责读会话文件/RPC 取消息 → 块级估算 → ChatState.applySilent / snapshot。
 */
import * as fs from "node:fs";
import type { PiClient } from "../../pi/client.js";
import type { ChatState } from "../chat/state.js";
import type { ChatStatus } from "../chat/status.js";
import type { SessionStore } from "../../pi/session-store.js";
import type { EstimateCacheService } from "./estimate-cache.js";
import { messagesToPatches, type ReplayMessage } from "../../bridge/replay.js";
import { computeReplayEstimates } from "../../bridge/replay-estimate.js";
import { emptySessionUsage, readSessionFile } from "../../bridge/session-file.js";
import { bashCallsOfMessages, pushCmdSummaries } from "../../bridge/cmd-summary.js";
import { getModelPrices } from "../../pi/model-limits.js";
import { compactHome } from "../../utils/paths.js";
import type { ChatPost } from "../chat/chat-post.js";
import { createVSLogger } from "../../logger.js";

const log = createVSLogger("session-replay");

export interface SessionReplayDeps {
    pi: PiClient;
    chatState: ChatState;
    postChat: ChatPost;
    status: ChatStatus;
    store: SessionStore;
    estimateCache: EstimateCacheService;
    fullHistory: () => boolean;
    /** 当前界面显示的会话文件变了（null=空会话/无会话）→ 用于恢复该会话的提案卡片 */
    onSessionDisplayed?: (sessionPath: string | null) => void;
}

export class SessionReplay {
    constructor(private readonly deps: SessionReplayDeps) {}

    /**
     * 重放会话历史
     *   · 有路径且文件存在 → 直接读文件(零子进程, 也最完整: 压缩结构只有文件里有)
     *   · 无路径 → 用 pi 状态缓存里的 sessionFile(没有才问一次 get_state)
     */
    async replay(sessionPath?: string): Promise<void> {
        let messages: ReplayMessage[] | null = null;
        let cachePath: string | null = sessionPath ?? null;

        if (sessionPath) this.deps.store.setRenderedFile(sessionPath);

        if (sessionPath && fs.existsSync(sessionPath)) {
            const data = readSessionFile(sessionPath, { raw: this.deps.fullHistory() });
            messages = data.messages;
            this.deps.status.showSessionLive(data.live, sessionPath);
            this.deps.postChat("sessionUsage", { usage: data.usage, live: false });
            this.rememberFullRead(sessionPath, data.live.name, messages);
            log.info(`重放历史(读文件): ${messages.length} 条 [${compactHome(sessionPath)}]`);
        }

        if (messages === null) {
            if (this.deps.pi.isStarted()) {
                try {
                    await this.deps.pi.send({ type: "get_state" });
                } catch (err) {
                    log.warn(`replay 取最新状态失败: ${errText(err)}`);
                }
            }
            const file = this.deps.pi.getStateSnapshot()?.sessionFile;
            if (file && fs.existsSync(file)) {
                cachePath = file;
                const data = readSessionFile(file, { raw: this.deps.fullHistory() });
                messages = data.messages;
                this.deps.status.showSessionLive(data.live, file);
                this.deps.postChat("sessionUsage", { usage: data.usage, live: false });
                this.rememberFullRead(file, data.live.name, messages);
                this.deps.store.setRenderedFile(file);
                log.info(`重放历史(读文件): ${messages.length} 条 [${compactHome(file)}]`);
            }
        }

        if (messages === null && this.deps.pi.isStarted()) {
            try {
                const resp = await this.deps.pi.send({ type: "get_messages" });
                if (resp.success && resp.command === "get_messages") {
                    messages = resp.data.messages;
                    log.info(`重放历史(RPC): ${messages.length} 条`);
                }
            } catch (err) {
                log.warn(`重放历史(RPC)失败: ${errText(err)}`);
            }
        }

        const shown = cachePath ?? this.deps.store.getRenderedFile() ?? this.deps.pi.getStateSnapshot()?.sessionFile ?? null;
        if (!messages || messages.length === 0) {
            log.debug("会话没有历史消息");
            this.deps.postChat("sessionUsage", { usage: emptySessionUsage(), live: false });
            this.deps.onSessionDisplayed?.(shown);
            return;
        }
        const estimates = computeReplayEstimates(messages, {
            sessionPath: cachePath,
            store: this.deps.estimateCache.store,
            prices: getModelPrices(),
        });
        for (const patch of messagesToPatches(messages, estimates)) this.deps.chatState.applySilent(patch);
        void pushCmdSummaries(bashCallsOfMessages(messages), this.deps.postChat);
        this.deps.onSessionDisplayed?.(shown);
    }

    /**
     * 压缩条目落盘(entry_appended compaction) ⇒ 重建会话界面
     */
    async rebuildAfterCompaction(): Promise<void> {
        let file = this.deps.store.getRenderedFile() ?? this.deps.pi.getStateSnapshot()?.sessionFile ?? null;
        if (!file && this.deps.pi.isStarted()) {
            try {
                const r = await this.deps.pi.send({ type: "get_state" });
                if (r.success && r.command === "get_state") file = r.data.sessionFile ?? null;
            } catch (err) {
                log.warn(`压缩重建取会话路径失败: ${errText(err)}`);
            }
        }
        if (!file || !fs.existsSync(file)) {
            log.warn(
                `压缩完成但找不到会话文件(界面无法塌缩, 重开会话可恢复): ` +
                    `${file ? compactHome(file) : "无路径"}`,
            );
            return;
        }
        this.deps.store.setRenderedFile(file);
        log.info(`压缩落盘 ⇒ 重建会话界面: ${compactHome(file)}`);
        this.deps.chatState.reset();
        await this.replay(file);
        this.deps.chatState.clearNotices();
        this.deps.postChat("noticesCleared");
        this.deps.postChat("snapshot", this.deps.chatState.snapshot());
    }

    /** 配置开关切换了("渲染完整历史" on/off) → 按新模式重画界面 */
    async reloadRenderedHistory(): Promise<void> {
        const file = this.deps.store.getRenderedFile();
        if (!file || !fs.existsSync(file)) {
            log.info("历史渲染模式变化: 当前没有可重放的会话文件, 跳过");
            return;
        }
        log.info(
            `历史渲染模式变化 → 重新重放(${this.deps.fullHistory() ? "完整历史" : "压缩后上下文"}): ` +
                compactHome(file),
        );
        this.deps.chatState.reset();
        await this.replay(file);
        this.deps.postChat("snapshot", this.deps.chatState.snapshot());
    }

    /** 打开会话顺手回写名字/轮次缓存 */
    private rememberFullRead(file: string, name: string | undefined, messages: ReplayMessage[]): void {
        let turns = 0;
        for (const m of messages) if (m.role === "user") turns++;
        this.deps.store.updateFromFullRead(file, { name, turns });
    }
}

function errText(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}
