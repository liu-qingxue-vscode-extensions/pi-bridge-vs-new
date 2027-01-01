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
import type { FrontendMessage } from "../../../pub-type/frontend-msg.js";
import type { PiClient } from "../../pi/client.js";
import type { ChatStatus } from "./status.js";
import type { ChatState } from "./state.js";
import type { InteractionHost } from "../interaction/host.js";
import type { SessionController } from "../session/controller.js";
import type { CommandController } from "../command/controller.js";
import { readVscodeSetting, writeVscodeSetting } from "../settings/vscode-settings.js";
import { createVSLogger } from "../../logger.js";
import type { AgentRuntime } from "../../runtime/agent-runtime.js";
import { IN_PI_INJECT_SETTING, isInPiInjectionEnabled } from "../../pi/in-pi-gate.js";
import { inPiToolInfos } from "../../in-pi/tool-meta.js";
import { requestTranslation } from "../../bridge/translate.js";
import { vsSettings } from "../../vs-settings.js";
import { adjustMainFont } from "../../bridge/shortcut-config.js";
import {
    PROPOSAL_DECISION_INTERNAL_PREFIX,
    type ProposalDecision,
    type ProposalDecisionRequest,
} from "../../bridge/proposal.js";
import {
    PROPOSAL_REVIEW_INTERNAL_PREFIX,
    type ProposalReviewRequest,
    type ProposalReviewResult,
} from "../../bridge/proposal-take.js";
import { ChatQueue } from "./queue.js";
import { ModelControls } from "./model-controls.js";
import { ChatLifecycle } from "./lifecycle.js";
import { AfterTurnAbort } from "./after-turn-abort.js";
import type { PiAllEvent } from "../../types/pi-type.js";
import { openFileAtLine } from "./editor-open.js";
import { runGrepFindInFiles } from "./grep-search.js";
import type { ChatPost } from "./chat-post.js";
import { fontMainDelta, setFontRuleValue } from "../font-rules.js";

const log = createVSLogger("chat-host");

export interface ChatHostDeps {
    pi: PiClient;
    /** 把消息推给 chat 视图（强类型协议） */
    post: ChatPost;
    /** 当前模型/思考等级的缓存(listModels 高亮 / thinkingLevels 当前值都读它) */
    status: ChatStatus;
    /** 交互回复桥(侧栏的 [取消] / [前往]) */
    interaction: InteractionHost;
    /** 权威聊天状态(通知的本地操作要直接作用在它上面) */
    chatState: ChatState;
    /** 会话领域(新建/改名/切换/克隆分叉 + 待生效会话参数) */
    sessions: SessionController;
    /** 把输入框内容打开到可编辑虚拟文件 */
    openInputEdit: (text: string) => void;
    /** 侧栏 ⚙ → 打开/切到设置面板(走互斥协调器)；可带目标配置项/规则对象 */
    openSettings: (targetKey?: string, objectId?: string) => void;
    /** 侧栏技能按钮 → 打开/切到技能面板并重新扫描 */
    openSkills: () => void;
    /** 侧栏剧本按钮 → 打开/切到剧本面板并刷新列表 */
    openTours: () => void;
    /** 聊天内嵌剧本卡片动作（返回结果供前端懒置灰） */
    tourPlay: (id: string, step?: number) => Promise<{ ok: boolean; missing?: boolean; cancelled?: boolean; error?: string; title?: string }>;
    tourDelete: (id: string) => Promise<{ ok: boolean; missing?: boolean; cancelled?: boolean; error?: string; title?: string }>;
    /** 自由按钮容器(railCommands / 配置页 / 参数收集) */
    commands: CommandController;
    /** 活跃作业仲裁(唯一事实源 + 统一中断闸门) */
    runtime: AgentRuntime;
    /** 记住通知/状态下拉板各自的高度（宿主 globalState） */
    saveNoticePanelHeight: (tab: "notices" | "status" | "progress", height: number) => void;
}

export class ChatHost {
    private readonly queue: ChatQueue;
    private readonly models: ModelControls;
    private readonly lifecycle: ChatLifecycle;
    private readonly afterTurnAbort: AfterTurnAbort;

    constructor(private readonly deps: ChatHostDeps) {
        this.queue = new ChatQueue({ pi: deps.pi, post: deps.post });
        this.models = new ModelControls({
            pi: deps.pi,
            post: deps.post,
            status: deps.status,
            sessions: deps.sessions,
        });
        this.lifecycle = new ChatLifecycle({
            pi: deps.pi,
            post: deps.post,
            chatState: deps.chatState,
            status: deps.status,
            sessions: deps.sessions,
            runtime: deps.runtime,
        });
        this.afterTurnAbort = new AfterTurnAbort({
            runtime: deps.runtime,
            abort: () => this.abortNow(),
        });
    }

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
                return this.models.setModel(msg.provider, msg.modelId);
            case "setThinkingLevel":
                return this.models.setThinkingLevel(msg.level);
            case "listModels":
                return this.models.listModels();
            case "listThinkingLevels":
                return this.models.listThinkingLevels();
            case "requestModelPrice":
                return this.models.requestModelPrice();
            case "setStatusBlacklisted":
                return this.models.setStatusBlacklisted(msg.key, msg.blacklisted);
            case "setStatusPriority":
                return this.models.setStatusPriority(msg.keys);
            case "requestSnapshot":
                this.deps.post("snapshot", this.deps.chatState.snapshot());
                return;
            case "openFileAtLine":
                return openFileAtLine(msg.file, msg.line, msg.base, msg.cwd);
            case "grepFindInFiles":
                return runGrepFindInFiles(msg);
            case "switchQueueMode":
                return this.queue.switchMode(msg.id, msg.mode);
            case "clearQueue":
                return this.queue.clear(true);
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
                this.deps.post("noticesCleared");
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
                return this.lifecycle.reloadPi();
            case "enableInPi":
                return this.enableInPi();
            case "saveNoticePanelHeight":
                if (
                    (msg.tab === "notices" || msg.tab === "status" || msg.tab === "progress") &&
                    typeof msg.height === "number" &&
                    Number.isFinite(msg.height) &&
                    msg.height > 0
                ) {
                    this.deps.saveNoticePanelHeight(msg.tab, Math.round(msg.height));
                }
                return;
            case "setProgressCloseOnJump":
                if (typeof msg.value === "boolean") {
                    void writeVscodeSetting("pi-bridge.progressBoard.closeOnJump", msg.value);
                }
                return;
            case "changeCwd":
                return this.lifecycle.changeCwd();
            case "openSettings":
                this.deps.openSettings();
                return;
            case "openSettingsAt":
                this.deps.openSettings(
                    typeof msg.key === "string" ? msg.key : undefined,
                    typeof msg.objectId === "string" ? msg.objectId : undefined,
                );
                return;
            case "openSkills":
                this.deps.openSkills();
                return;
            case "openTours":
                this.deps.openTours();
                return;
            case "editInput":
                this.deps.openInputEdit(msg.text);
                return;
            case "translateText":
                this.translateText(msg.id, msg.text);
                return;
            case "thinkingTranslationState":
                if (typeof msg.busy === "boolean") this.deps.interaction.setThinkingTranslationBusy(msg.busy);
                return;
            case "adjustMainFont": {
                const curRaw = readVscodeSetting("pi-bridge.font.rules", []);
                const cur = fontMainDelta(curRaw);
                const next = adjustMainFont(cur, msg.delta);
                if (next !== cur) {
                    void writeVscodeSetting("pi-bridge.font.rules", setFontRuleValue(curRaw, "main", next));
                }
                return;
            }
            case "tourPlay":
                return this.handleTourPlay(msg.id, msg.step);
            case "tourDelete":
                return this.handleTourDelete(msg.id);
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

    private async handleTourPlay(id: string, step?: number): Promise<void> {
        const key = typeof id === "string" ? id.trim() : "";
        if (!key) return;
        const r = await this.deps.tourPlay(key, typeof step === "number" ? step : undefined);
        if (r.cancelled) return;
        this.deps.post("tourActionResult", {
            id: key,
            action: "play",
            ok: !!r.ok,
            ...(r.missing ? { missing: true } : {}),
            ...(r.error ? { error: r.error } : {}),
            ...(r.title ? { title: r.title } : {}),
        });
    }

    private async handleTourDelete(id: string): Promise<void> {
        const key = typeof id === "string" ? id.trim() : "";
        if (!key) return;
        const r = await this.deps.tourDelete(key);
        if (r.cancelled) return;
        this.deps.post("tourActionResult", {
            id: key,
            action: "delete",
            ok: !!r.ok,
            ...(r.missing ? { missing: true } : {}),
            ...(r.error ? { error: r.error } : {}),
            ...(r.title ? { title: r.title } : {}),
        });
    }

    /** 把当前队列元数据推给前端（队列条渲染以此为准） */
    pushQueueState(): void {
        this.queue.pushState();
    }

    /** pi 的队列变化事件：按 pi 的数组同步（保留已有条目的来源/方式/id） */
    onQueueUpdate(steering: readonly string[], followUp: readonly string[]): void {
        this.queue.onQueueUpdate(steering, followUp);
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
                    await this.queue.enqueue(text, source);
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
        this.deps.post("inPiGatePrompt");
        return false;
    }

    /** 锁弹窗点「启用」：只写配置，不自动重启 pi */
    private async enableInPi(): Promise<void> {
        try {
            await writeVscodeSetting(IN_PI_INJECT_SETTING, true);
            // 同步刷新快照：保证随后立刻点 ⟳ 时 PiClient 能读到新值
            vsSettings.refresh();
            // 配置变化监听也会推一次；这里直接回执保证即使事件延迟/测试环境也能立刻解锁 UI
            this.deps.post("inPiGate", { enabled: true, tools: inPiToolInfos() });
            log.info("已开启 in-pi 内置扩展注入（重启 pi 后注入生效）");
        } catch (err) {
            log.error(`开启 in-pi 内置扩展注入失败: ${errText(err)}`);
        }
    }

    /** 思考过程翻译：允许并发在途（前端用 2 行滑动窗口控制）；每次现读开关/接口地址，无缓存不落盘 */
    private translateText(id: number, text: string): void {
        void this.performTranslateText(id, text).catch((err) => {
            log.error(`翻译请求异常: ${errText(err)}`);
        });
    }

    private async performTranslateText(id: number, text: string): Promise<void> {
        if (typeof id !== "number" || typeof text !== "string") return;
        if (readVscodeSetting("pi-bridge.translate.enabled", false) !== true) {
            this.deps.post("translateResult", { id, ok: false, error: "思考过程翻译未开启" });
            return;
        }
        if (!text.trim()) {
            this.deps.post("translateResult", { id, ok: false, error: "翻译文本为空" });
            return;
        }
        const rawEndpoint = readVscodeSetting("pi-bridge.translate.endpoint", "");
        const endpoint = typeof rawEndpoint === "string" ? rawEndpoint.trim() : "";
        if (!endpoint) {
            this.deps.post("translateResult", { id, ok: false, error: "未配置翻译接口地址" });
            return;
        }
        try {
            const translated = await requestTranslation(endpoint, text);
            this.deps.post("translateResult", { id, ok: true, text: translated });
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            log.warn(`思考翻译失败: ${message}`);
            this.deps.post("translateResult", { id, ok: false, error: message });
        }
    }

    /** 监控大提案审核结果：通过内部 prompt 交给 in-pi 注入 custom message */
    async sendProposalReviewResult(result: ProposalReviewResult, requestModel: boolean): Promise<void> {
        if (!this.requireInPi()) return;
        try {
            await this.deps.sessions.applyPendingSession();
            const req: ProposalReviewRequest = { result, requestModel };
            const message = PROPOSAL_REVIEW_INTERNAL_PREFIX + JSON.stringify(req);
            const r = await this.deps.pi.send({ type: "prompt", message });
            if (!r.success) log.warn(`提案监控审核结果注入失败: ${r.error}`);
        } catch (err) {
            log.error(`提案监控审核结果注入异常: ${errText(err)}`);
        }
    }

    /** 接受/拒绝提案：通过内部 prompt 交给 in-pi 注入 custom message（不产生用户消息） */
    async sendProposalDecision(decision: ProposalDecision, requestModel: boolean): Promise<void> {
        if (!this.requireInPi()) return;
        try {
            // 恢复的提案在 pi 未启动时被决策：用户动作触发懒启动，并让它进入该会话
            await this.deps.sessions.applyPendingSession();
            const req: ProposalDecisionRequest = { decision, requestModel };
            const message = PROPOSAL_DECISION_INTERNAL_PREFIX + JSON.stringify(req);
            const r = await this.deps.pi.send({ type: "prompt", message });
            if (!r.success) log.warn(`提案决定注入失败: ${r.error}`);
        } catch (err) {
            log.error(`提案决定注入异常: ${errText(err)}`);
        }
    }

    /**
     * 交互页勾选“本轮交互提交后立即中断”：
     * 必须在把交互答复交给 pi 之前先把插话队列清空并回填输入区，
     * 否则 pi 恢复工具后可能先消费掉排队插话，造成时序错误。
     */
    async armAbortAfterTurn(): Promise<void> {
        if (this.deps.runtime.getFacts().agent !== "running") {
            // 交给 AfterTurnAbort 统一记录忽略日志；这里不打断当前流程
            this.afterTurnAbort.arm();
            return;
        }
        await this.queue.clear(true);
        this.afterTurnAbort.arm();
    }

    /** pi 事件入口（供 app/wire-pi-events 调用，驱动延迟中断时机判断） */
    onPiEvent(event: PiAllEvent): void {
        this.afterTurnAbort.onEvent(event);
    }

    /** 供外部入口复用的统一中断 */
    async abortNow(): Promise<void> {
        await this.abort();
    }

    private async abort(): Promise<void> {
        // 先取消所有待答交互：交互请求可能正阻塞 pi 的工具/agent，
        // 若等 clear_queue/abort 回执再取消，abort 会卡住、用户点转圈没反应。
        // 先回 extension_ui_response(cancelled) 解开交互，再清队列并中断 agent。
        this.deps.interaction.interrupt();
        try {
            await this.queue.clear(true);
            await this.deps.pi.send({ type: "abort" });
        } catch (err) {
            log.error(`中断失败: ${errText(err)}`);
        }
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


}

function errText(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}
