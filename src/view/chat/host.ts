/**
 * ChatHost - 聊天板子的"消息路由"(前端消息 → 动作 / pi 命令)
 *
 * [为什么单独一个文件]
 *   Chat 只是视图(哑), PiClient 只是管道(哑);
 *   "哪条前端消息该干什么"是业务 → 放这里。
 *
 * [职责]
 *   prompt / steer / abort / compact / 斜杠补全 / 模型 / 思考等级
 *   会话类(newSession / renameSession / openSessions / clone / fork)
 *   通知类(noticeRemove / noticeClearAll) / 重载(reloadPi) / 改 cwd(changeCwd)
 *   未处理的只记 debug 日志。
 */
import * as vscode from "vscode";
import * as fs from "node:fs";
import * as path from "node:path";
import type { FrontendMessage, InsertMode, ThinkingLevel } from "../../../pub-type/frontend-msg.js";
import type { QueueItemView } from "../../../pub-type/backend-chat-msg/index.js";
import type { PiClient } from "../../pi/client.js";
import type { ChatStatus } from "./status.js";
import type { ChatState } from "./state.js";
import type { InteractionHost } from "../interaction/host.js";
import type { SessionController } from "../session/controller.js";
import type { CommandController } from "../command/controller.js";
import { getEnabledModels, readModelCatalog, sortCatalog } from "../../pi/model-catalog.js";
import { compactHome, expandHome } from "../../utils/paths.js";
import { getModelContextWindowsObject, getModelPricesObject, readModelPrice } from "../../pi/model-limits.js";
import { readVscodeSetting, writeVscodeSetting } from "../settings/vscode-settings.js";
import { createVSLogger } from "../../logger.js";
import type { AgentRuntime } from "../../runtime/agent-runtime.js";
import { IN_PI_INJECT_SETTING, isInPiInjectionEnabled } from "../../pi/in-pi-gate.js";
import { vsSettings } from "../../vs-settings.js";
import {
    PROPOSAL_DECISION_INTERNAL_PREFIX,
    type ProposalDecision,
    type ProposalDecisionRequest,
} from "../../bridge/proposal.js";

const log = createVSLogger("chat-host");

export interface ChatHostDeps {
    pi: PiClient;
    /** 把消息推给 chat 视图 */
    post: (kind: string, payload?: unknown) => void;
    /** 当前模型/思考等级的缓存(listModels 高亮 / thinkingLevels 当前值都读它) */
    status: ChatStatus;
    /** 交互回复桥(侧栏的 [取消] / [前往]) */
    interaction: InteractionHost;
    /** 权威聊天状态(通知的本地操作要直接作用在它上面) */
    chatState: ChatState;
    /** 会话领域(新建/改名/切换/克隆分叉 + 待生效会话参数) */
    sessions: SessionController;
    /** 侧栏 ⚙ → 打开/切到设置面板(走互斥协调器) */
    openSettings: () => void;
    /** 侧栏技能按钮 → 打开/切到技能面板并重新扫描 */
    openSkills: () => void;
    /** 侧栏剧本按钮 → 打开/切到剧本面板并刷新列表 */
    openTours: () => void;
    /** 自由按钮容器(railCommands / 配置页 / 参数收集) */
    commands: CommandController;
    /** 活跃作业仲裁(唯一事实源 + 统一中断闸门) */
    runtime: AgentRuntime;
    /** 记住通知/状态下拉板各自的高度（宿主 globalState） */
    saveNoticePanelHeight: (tab: "notices" | "status", height: number) => void;
}

export class ChatHost {
    /** 队列元数据（pi 只存文本数组；这里维护每条来源/方式，供渲染与清空回填用户插话） */
    private queueItems: QueueItemView[] = [];
    private nextQueueId = 0;
    /** 自己改队列（clear_queue + 重发）期间忽略中间 queue_update（计数支持并发发送） */
    private queueMutationDepth = 0;

    constructor(private readonly deps: ChatHostDeps) {}

    async handle(msg: FrontendMessage): Promise<void> {
        switch (msg.kind) {
            case "listCommands":
                return this.listCommands();
            case "prompt":
                return this.submitText(msg.text, "user");
            case "externalPrompt":
                return this.submitText(msg.text, "external");
            case "abort":
                return this.abort();
            case "compact":
                return this.compact();
            case "setModel":
                return this.setModel(msg.provider, msg.modelId);
            case "setThinkingLevel":
                return this.setThinkingLevel(msg.level);
            case "listModels":
                return this.listModels();
            case "listThinkingLevels":
                return this.listThinkingLevels();
            case "requestModelPrice":
                return this.requestModelPrice();
            case "setStatusBlacklisted":
                return this.setStatusBlacklisted(msg.key, msg.blacklisted);
            case "setStatusPriority":
                return this.setStatusPriority(msg.keys);
            case "requestSnapshot":
                this.deps.post("snapshot", this.deps.chatState.snapshot());
                return;
            case "switchQueueMode":
                return this.switchQueueMode(msg.id, msg.mode);
            case "clearQueue":
                return this.clearQueue();
            case "uiResponse":
                this.deps.interaction.replyFromSidebar(msg);
                return;
            case "interactionFocus":
                this.deps.interaction.focus();
                return;
            case "noticeRemove":
                this.deps.chatState.removeNotice(msg.id);
                return;
            case "noticeClearAll":
                this.deps.chatState.clearNotices();
                this.deps.post("noticesCleared", undefined);
                return;
            case "newSession":
                return this.deps.sessions.newSession();
            case "renameSession":
                return this.deps.sessions.rename();
            case "openSessions":
                this.deps.sessions.openSessions();
                return;
            case "cloneSession":
                return this.deps.sessions.branch({ isFork: false });
            case "forkSession":
                return this.deps.sessions.branch({ isFork: true, userIndex: msg.payload.userIndex });
            case "reloadPi":
                return this.reloadPi();
            case "enableInPi":
                return this.enableInPi();
            case "saveNoticePanelHeight":
                if (
                    (msg.tab === "notices" || msg.tab === "status") &&
                    typeof msg.height === "number" &&
                    Number.isFinite(msg.height) &&
                    msg.height > 0
                ) {
                    this.deps.saveNoticePanelHeight(msg.tab, Math.round(msg.height));
                }
                return;
            case "changeCwd":
                return this.changeCwd();
            case "openSettings":
                this.deps.openSettings();
                return;
            case "openSkills":
                this.deps.openSkills();
                return;
            case "openTours":
                this.deps.openTours();
                return;
            case "commandNew":
                this.deps.commands.newDraft(msg.parentId);
                return;
            case "commandEdit":
                this.deps.commands.edit(msg.id);
                return;
            case "commandRun":
                return this.deps.commands.run(msg.id);
            case "commandDelete":
                return this.deps.commands.remove(msg.id);
            case "commandMove":
                return this.deps.commands.move(msg.id, msg.targetId, msg.before);
            default:
                log.debug(`chat 暂未处理的前端消息: ${msg.kind}`);
                return;
        }
    }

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
     *     steer/follow_up 明确拒绝扩展命令（以前插命令完全没效果的原因）。
     *   · 返回 disposition：queued=真的进队列；handled=命令被扩展直接消费；
     *     started=发送瞬间已经空闲并启动。
     */
    private async sendQueued(
        mode: InsertMode,
        message: string,
    ): Promise<{ ok: boolean; disposition: "queued" | "handled" | "started" | "unknown" }> {
        try {
            const streamingBehavior = mode === "follow_up" ? "followUp" : "steer";
            const r = await this.deps.pi.send({ type: "prompt", message, streamingBehavior });
            if (!r.success) {
                log.warn(`${mode} 未成功: ${r.error}`);
                return { ok: false, disposition: "unknown" };
            }
            let disposition: "queued" | "handled" | "started" | "unknown" = "unknown";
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
    pushQueueState(): void {
        this.deps.post("queueState", { items: this.queueItems.map((x) => ({ ...x })) });
    }

    /** pi 的队列变化事件：按 pi 的数组同步（保留已有条目的来源/方式/id） */
    onQueueUpdate(steering: readonly string[], followUp: readonly string[]): void {
        if (this.queueMutationDepth > 0) return;
        const old = this.queueItems.map((item) => ({ item, used: false }));
        const take = (mode: InsertMode, text: string): QueueItemView => {
            const hit = old.find((x) => !x.used && x.item.mode === mode && x.item.text === text);
            if (hit) {
                hit.used = true;
                return { ...hit.item };
            }
            return { id: ++this.nextQueueId, text, mode, source: "external" };
        };
        this.queueItems = [
            ...steering.map((t) => take("steer", t)),
            ...followUp.map((t) => take("follow_up", t)),
        ];
        this.pushQueueState();
    }

    /**
     * 排队一条消息：
     *   · 普通文本 → 进 pi 队列并记入 queueItems；
     *   · 扩展命令（/mode 等）→ pi 立即执行（disposition=handled），
     *     不进入队列、不生成队列项目，避免出现永远不消失的假排队项。
     */
    private async enqueueText(text: string, source: "user" | "external"): Promise<void> {
        const mode = this.defaultInsertMode();
        this.queueMutationDepth++;
        let result: Awaited<ReturnType<ChatHost["sendQueued"]>> = { ok: false, disposition: "unknown" };
        try {
            result = await this.sendQueued(mode, text);
        } finally {
            this.queueMutationDepth--;
        }
        if (!result.ok) {
            if (source === "user") this.deps.post("insertToInput", { text });
            else log.warn(`外部命令排队失败: ${text.slice(0, 60)}`);
            return;
        }
        // 命令被扩展消费 / 已经启动新轮次：都不属于排队项
        if (result.disposition === "handled" || result.disposition === "started") return;
        this.queueItems.push({ id: ++this.nextQueueId, text, mode, source });
        this.pushQueueState();
    }

    /** 队列项右键：把指定 id 的那一条切换到另一种插话方式（clear_queue 后按新方式重发全部） */
    private async switchQueueMode(rawId: unknown, rawMode: unknown): Promise<void> {
        const id = typeof rawId === "number" && Number.isFinite(rawId) ? rawId : -1;
        const target: InsertMode = rawMode === "follow_up" ? "follow_up" : "steer";
        const item = this.queueItems.find((x) => x.id === id);
        if (!item || item.mode === target || !this.deps.pi.isStarted()) return;
        this.queueMutationDepth++;
        try {
            const cleared = await this.deps.pi.send({ type: "clear_queue" });
            if (!cleared.success || cleared.command !== "clear_queue") return;
            item.mode = target;
            for (const e of this.queueItems) {
                const r = await this.sendQueued(e.mode, e.text);
                if (!r.ok) log.warn(`切换插话方式重发失败: ${e.text.slice(0, 60)}`);
            }
        } catch (err) {
            log.warn(`切换插话方式异常: ${errText(err)}`);
        } finally {
            this.queueMutationDepth--;
            this.pushQueueState();
        }
    }

    /**
     * 清空整个队列：
     *   · returnUser=true（右键清空 / 中断）→ 把所有未完成的用户插话按换行拼起来放回输入区；
     *   · 命令内容不返回输入区。
     */
    private async clearQueueWithReturn(returnUser: boolean): Promise<void> {
        try {
            const userText = returnUser
                ? this.queueItems
                      .filter((x) => x.source === "user")
                      .map((x) => x.text)
                      .join("\n")
                : "";
            if (this.deps.pi.isStarted()) {
                this.queueMutationDepth++;
                try {
                    const r = await this.deps.pi.send({ type: "clear_queue" });
                    if (!r.success || r.command !== "clear_queue") {
                        if (!r.success) log.warn(`清空队列失败: ${r.error}`);
                        return;
                    }
                } finally {
                    this.queueMutationDepth--;
                }
            }
            this.queueItems = [];
            this.pushQueueState();
            if (userText) this.deps.post("insertToInput", { text: userText });
        } catch (err) {
            log.warn(`清空队列异常: ${errText(err)}`);
        }
    }

    /** 拉斜杠命令列表(这一步会触发 pi 启动) */
    private async listCommands(): Promise<void> {
        try {
            // 敲斜杠会惰启动 pi: 先让预览会话(--session 或 switch_session)生效,
            // 否则 pi 会以默认空会话启动并把它的启动注入渲染进当前界面
            await this.deps.sessions.applyPendingSession();
            const r = await this.deps.pi.send({ type: "get_commands" });
            if (r.success && r.command === "get_commands") {
                const commands = r.data.commands;
                log.info(`命令列表: ${commands.length} 个`);
                this.deps.post("commands", { commands });
            } else if (!r.success) {
                log.warn(`拉命令列表失败: ${r.error}`);
            } else {
                log.warn(`拉命令列表: 意外的回执 command=${r.command}`);
            }
        } catch (err) {
            log.error(`拉命令列表异常: ${errText(err)}`);
        }
    }

    /** 供提案讨论复用普通 prompt 路径（宿主内部调用；不经过 webview 表单） */
    sendPrompt(text: string): Promise<void> {
        return this.submitText(text, "user");
    }

    /**
     * 统一发送入口：
     *   · agent 空闲 → prompt
     *   · 运行中 → 用户输入单例合并 / 命令逐条排队（都立刻交给 pi 队列）
     *   · 交互等待期间也照常发给 pi，让 pi 自己排队，不阻塞
     */
    private async submitText(raw: string, source: "user" | "external"): Promise<void> {
        const text = raw.trim();
        if (!text) return;
        await this.deps.runtime.guard("prompt", async () => {
            try {
                // 要 pi 干活之前: 先让"待生效的会话参数"生效(否则它在旧会话上操作)
                await this.deps.sessions.applyPendingSession();
                const running = this.deps.runtime.getFacts().agent === "running";
                if (running) {
                    await this.enqueueText(text, source);
                } else {
                    const r = await this.deps.pi.send({ type: "prompt", message: text });
                    if (!r.success) log.warn(`prompt 未成功: ${r.error}`);
                }
            } catch (err) {
                log.error(`发送消息失败: ${errText(err)}`);
            }
        });
    }

    /**
     * in-pi 相关功能触发前的总闸门：
     *   开启 → 放行；关闭 → 弹出锁/启用弹窗并返回 false。
     * 以后任何依赖 in-pi 注入的功能（前端 requireInPi / 宿主这里）统一走这个边界。
     */
    requireInPi(): boolean {
        if (isInPiInjectionEnabled()) return true;
        this.deps.post("inPiGatePrompt", undefined);
        return false;
    }

    /** 锁弹窗点「启用」：只写配置，不自动重启 pi */
    private async enableInPi(): Promise<void> {
        try {
            await writeVscodeSetting(IN_PI_INJECT_SETTING, true);
            // 同步刷新快照：保证随后立刻点 ⟳ 时 PiClient 能读到新值
            vsSettings.refresh();
            // 配置变化监听也会推一次；这里直接回执保证即使事件延迟/测试环境也能立刻解锁 UI
            this.deps.post("inPiGate", { enabled: true });
            log.info("已开启 in-pi 内置扩展注入（重启 pi 后注入生效）");
        } catch (err) {
            log.error(`开启 in-pi 内置扩展注入失败: ${errText(err)}`);
        }
    }

    /** 接受/拒绝提案：通过内部 prompt 交给 in-pi 注入 custom message（不产生用户消息） */
    async sendProposalDecision(decision: ProposalDecision, requestModel: boolean): Promise<void> {
        if (!this.requireInPi()) return;
        if (!this.deps.pi.isStarted()) {
            log.warn("提案决定未发送: pi 未运行");
            return;
        }
        try {
            const req: ProposalDecisionRequest = { decision, requestModel };
            const message = PROPOSAL_DECISION_INTERNAL_PREFIX + JSON.stringify(req);
            const r = await this.deps.pi.send({ type: "prompt", message });
            if (!r.success) log.warn(`提案决定注入失败: ${r.error}`);
        } catch (err) {
            log.error(`提案决定注入异常: ${errText(err)}`);
        }
    }

    private async abort(): Promise<void> {
        // 先取消所有待答交互：交互请求可能正阻塞 pi 的工具/agent，
        // 若等 clear_queue/abort 回执再取消，abort 会卡住、用户点转圈没反应。
        // 先回 extension_ui_response(cancelled) 解开交互，再清队列并中断 agent。
        this.deps.interaction.interrupt();
        try {
            await this.clearQueueWithReturn(true);
            await this.deps.pi.send({ type: "abort" });
        } catch (err) {
            log.error(`中断失败: ${errText(err)}`);
        }
    }

    /** 右键「清空队列」：清空 pi 队列，未完成的用户插话回填输入区 */
    private async clearQueue(): Promise<void> {
        await this.clearQueueWithReturn(true);
    }

    private async compact(): Promise<void> {
        await this.deps.runtime.guard("compact", async () => {
            try {
                await this.deps.sessions.applyPendingSession();
                const r = await this.deps.pi.send({ type: "compact" });
                if (!r.success) log.warn(`压缩未成功: ${r.error}`);
            } catch (err) {
                log.error(`压缩失败: ${errText(err)}`);
            }
        });
    }

    private async setModel(provider: string, modelId: string): Promise<void> {
        try {
            await this.deps.sessions.applyPendingSession();
            const r = await this.deps.pi.send({ type: "set_model", provider, modelId });
            if (!r.success) {
                log.warn(`切换模型失败: ${r.error}`);
                return;
            }
            // 显式更新(不等事件); 事件到了值相同会去重
            this.deps.status.noteModel(provider, modelId);
        } catch (err) {
            log.error(`切换模型异常: ${errText(err)}`);
        }
    }

    private async setThinkingLevel(level: ThinkingLevel): Promise<void> {
        try {
            await this.deps.sessions.applyPendingSession();
            const r = await this.deps.pi.send({ type: "set_thinking_level", level });
            if (!r.success) {
                log.warn(`切换思考等级失败: ${r.error}`);
                return;
            }
            this.deps.status.noteThinking(level);
        } catch (err) {
            log.error(`切换思考等级异常: ${errText(err)}`);
        }
    }

    /**
     * 模型候选(给"切换模型"菜单)
     *   ⚠️ 数据源是磁盘上的目录 + settings.json 的 enabledModels,
     *      不从 pi 拉 → 点开下拉框不会拉起 pi
     */
    private async listModels(): Promise<void> {
        try {
            const all = readModelCatalog();
            const enabled = getEnabledModels();
            // 当前模型(只用来高亮)- 读缓存, 不发请求
            const curKey = this.deps.status.currentModelKey;

            let list = all;
            if (enabled.length) {
                list = all.filter((m) => enabled.includes(`${m.provider}/${m.id}`));
                // 当前模型若不在启用列表里也补上(否则菜单里看不到自己在用哪个)
                if (curKey && !list.some((m) => `${m.provider}/${m.id}` === curKey)) {
                    const cur = all.find((m) => `${m.provider}/${m.id}` === curKey);
                    if (cur) list = [cur, ...list];
                }
            }
            const out = sortCatalog(list).map((m) => ({
                provider: m.provider,
                id: m.id,
                name: m.name,
                current: `${m.provider}/${m.id}` === curKey,
            }));
            this.deps.post("modelList", out);
        } catch (err) {
            log.error(`拉模型列表失败: ${errText(err)}`);
        }
    }

    /**
     * 状态板复选：维护 pi-bridge.status.blacklist
     *   取消勾选 = 加入黑名单（输入区不显示），状态板仍显示该项
     */
    private async setStatusBlacklisted(key: string, blacklisted: boolean): Promise<void> {
        if (!key) return;
        try {
            const raw = readVscodeSetting("pi-bridge.status.blacklist", []);
            const current = Array.isArray(raw)
                ? raw.filter((x): x is string => typeof x === "string" && x.length > 0)
                : [];
            const next = blacklisted
                ? [...new Set([...current, key])]
                : current.filter((k) => k !== key);
            await writeVscodeSetting("pi-bridge.status.blacklist", next);
        } catch (err) {
            log.error(`更新状态栏黑名单失败: ${errText(err)}`);
        }
    }

    /** 状态板锁/拖拽 → 写输入区状态栏优先级顺序 */
    private async setStatusPriority(keys: string[]): Promise<void> {
        const next = [...new Set(
            (Array.isArray(keys) ? keys : [])
                .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
                .map((x) => x.trim()),
        )];
        try {
            await writeVscodeSetting("pi-bridge.status.priority", next);
        } catch (err) {
            log.error(`更新状态栏优先级失败: ${errText(err)}`);
        }
    }

    /**
     * 惰性获取当前模型价格（悬停模型按钮时触发）
     *   pi 活着 → get_state 拿当前 Model.cost（最新）；
     *   pi 未启动 / 失败 → 回退读 models.json / models-store.json。
     *   不主动拉起 pi。
     */
    private async requestModelPrice(): Promise<void> {
        const map = getModelPricesObject();
        try {
            if (this.deps.pi.isStarted()) {
                const r = await this.deps.pi.send({ type: "get_state" });
                if (r.success && r.command === "get_state") {
                    const model = r.data.model;
                    const price = model ? readModelPrice(model.cost) : null;
                    if (model && price) {
                        map[model.id] = price;
                        map[`${model.provider}/${model.id}`] = price;
                    }
                }
            }
        } catch (err) {
            log.warn(`从 pi 获取模型价格失败, 回退本地文件: ${errText(err)}`);
        }
        this.deps.post("modelPrices", map);
    }

    /** 思考等级候选(直接问 pi; 这会惰启动 pi) */
    private async listThinkingLevels(): Promise<void> {
        try {
            await this.deps.sessions.applyPendingSession();
            const r = await this.deps.pi.send({ type: "get_available_thinking_levels" });
            const levels = r.success && r.command === "get_available_thinking_levels" ? r.data.levels : [];
            this.deps.post("thinkingLevels", {
                levels,
                current: this.deps.status.currentThinkingLevel ?? undefined,
            });
        } catch (err) {
            log.error(`拉思考等级失败: ${errText(err)}`);
        }
    }

    /**
     * 重载 pi(应用最新启动参数)
     *   重载前是哪个会话, 重载后还得是它 → 重启完成后 switch_session 切回 + 重放历史
     */
    private async reloadPi(): Promise<void> {
        await this.deps.runtime.guard("reloadPi", async () => {
            try {
                await this.deps.runtime.duringReload(() => this.doReloadPi());
            } catch (err) {
                log.error(`重载 pi 失败: ${errText(err)}`);
            }
        });
    }

    /** reloadPi 的实际动作(已在闸门内 + transport=reloading) */
    private async doReloadPi(): Promise<void> {
        log.info("用户请求重启 pi");
        // ① 重启前记下当前会话文件(握手缓存的 state, 不发请求)
        const prev = this.deps.pi.getStateSnapshot()?.sessionFile ?? null;

        // ② 重启(新参数生效)
        await this.deps.pi.reload();

        // ③ 新进程 → 旧对话不再属于它, 清干净
        this.deps.chatState.reset();
        this.deps.chatState.clearNotices();
        this.deps.chatState.clearStatuses();
        this.deps.post("noticesCleared", undefined);

        // ④ 切回原会话 + 重放历史
        if (prev) {
            try {
                const r = await this.deps.pi.send({ type: "switch_session", sessionPath: prev });
                if (r.success && r.command === "switch_session" && !r.data.cancelled) {
                    await this.deps.sessions.replay(prev);
                } else {
                    log.warn("重载后切回原会话没有成功 → 保持空会话");
                }
            } catch (err) {
                log.error(`重载后切回会话失败: ${errText(err)}`);
            }
        }

        const cwd = this.deps.pi.getCwd();
        this.deps.post("cwd", { path: cwd, short: compactHome(cwd) });
        // models.json 可能改过 → 电池分母重读重推
        this.deps.post("modelLimits", getModelContextWindowsObject());
        this.deps.post("modelPrices", getModelPricesObject());
        this.deps.post("snapshot", this.deps.chatState.snapshot());
        void this.deps.sessions.list();
        // 重载后会话文件可能变了(没切回原会话)→ 标题跟着刷新
        void this.deps.sessions.pushTitle();
        log.info("重启流程结束");
    }

    /** 改工作目录(cwd 是启动参数 → 改了只能重启 pi; 新目录 = 新会话) */
    private async changeCwd(): Promise<void> {
        const cur = this.deps.pi.getCwd();
        const next = await vscode.window.showInputBox({
            title: "修改工作目录",
            prompt: "pi 子进程的工作目录(改了会重启 pi,当前对话会清空).可用 ~ 开头.",
            value: compactHome(cur),
            valueSelection: [0, compactHome(cur).length],
            validateInput: (raw) => {
                const t = raw.trim();
                if (!t) return "不能为空";
                const abs = expandHome(t);
                if (!path.isAbsolute(abs)) return "请输入绝对路径(可用 ~ 开头,如 ~/Projects)";
                let stat: fs.Stats;
                try {
                    stat = fs.statSync(abs);
                } catch {
                    return `目录不存在:${abs}`;
                }
                if (!stat.isDirectory()) return `这不是一个目录:${abs}`;
                return undefined;
            },
        });
        if (!next) return; // 用户取消

        const abs = expandHome(next.trim());
        // 路径没变 → 不弹中断确认, 直接提示(还没碰任何状态)
        if (abs === this.deps.pi.getCwd()) {
            void vscode.window.showInformationMessage("工作目录没有变化");
            return;
        }
        await this.deps.runtime.guard("changeCwd", async () => {
            try {
                if (!this.deps.pi.setCwd(abs)) {
                    void vscode.window.showInformationMessage("工作目录没有变化");
                    return;
                }
                await this.deps.runtime.duringReload(async () => {
                    // 重启(用新 cwd)+ 清空界面(新目录 = 新会话)
                    await this.deps.pi.reload();
                    this.deps.sessions.clearCurrent();
                    // 新 cwd = 新空会话 → 模型显示跟随 pi 新进程的 get_state(默认模型)
                    this.deps.status.syncFromPi(true);
                    this.deps.chatState.reset();
                    this.deps.chatState.clearNotices();
                    this.deps.chatState.clearStatuses();
                    const cwd = this.deps.pi.getCwd();
                    this.deps.post("cwd", { path: cwd, short: compactHome(cwd) });
                    this.deps.post("modelLimits", getModelContextWindowsObject());
                    this.deps.post("modelPrices", getModelPricesObject());
                    this.deps.post("noticesCleared", undefined);
                    this.deps.post("snapshot", this.deps.chatState.snapshot());
                    void this.deps.sessions.pushTitle("");
                    // cwd 变了 → 会话列表的 scope 过滤结果也变了 → 重推
                    void this.deps.sessions.list();
                    void vscode.window.showInformationMessage(`工作目录已切到 ${compactHome(cwd)}`);
                });
            } catch (err) {
                log.error(`修改工作目录失败: ${errText(err)}`);
            }
        });
    }
}

function errText(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}
