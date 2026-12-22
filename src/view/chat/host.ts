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
import type { FrontendMessage, ThinkingLevel } from "../../../pub-type/frontend-msg.js";
import type { PiClient } from "../../pi/client.js";
import type { ChatStatus } from "./status.js";
import type { ChatState } from "./state.js";
import type { InteractionHost } from "../interaction/host.js";
import type { SessionController } from "../session/controller.js";
import type { CommandController } from "../command/controller.js";
import { getEnabledModels, readModelCatalog, sortCatalog } from "../../pi/model-catalog.js";
import { compactHome, expandHome } from "../../utils/paths.js";
import { getModelContextWindowsObject, getModelPricesObject, readModelPrice } from "../../pi/model-limits.js";
import { createVSLogger } from "../../logger.js";
import type { AgentRuntime } from "../../runtime/agent-runtime.js";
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
    /** 自由按钮容器(railCommands / 配置页 / 参数收集) */
    commands: CommandController;
    /** 活跃作业仲裁(唯一事实源 + 统一中断闸门) */
    runtime: AgentRuntime;
}

export class ChatHost {
    constructor(private readonly deps: ChatHostDeps) {}

    async handle(msg: FrontendMessage): Promise<void> {
        switch (msg.kind) {
            case "listCommands":
                return this.listCommands();
            case "prompt":
                return this.prompt(msg.text);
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
            case "changeCwd":
                return this.changeCwd();
            case "openSettings":
                this.deps.openSettings();
                return;
            case "openSkills":
                this.deps.openSkills();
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
        return this.prompt(text);
    }

    private async prompt(raw: string): Promise<void> {
        const text = raw.trim();
        if (!text) return;
        await this.deps.runtime.guard("prompt", async () => {
            try {
                // 要 pi 干活之前: 先让"待生效的会话参数"生效(否则它在旧会话上操作)
                await this.deps.sessions.applyPendingSession();
                const running = this.deps.runtime.getFacts().agent === "running";
                if (running) {
                    // 告诉前端:这条是"插话" → 先在输入框上方画「待插话」小条
                    // (queue_update 里 steering 消失 = 真被吃进去了)
                    this.deps.post("inserting", { text });
                    const r = await this.deps.pi.send({ type: "steer", message: text });
                    if (!r.success) log.warn(`steer 未成功: ${r.error}`);
                } else {
                    const r = await this.deps.pi.send({ type: "prompt", message: text });
                    if (!r.success) log.warn(`prompt 未成功: ${r.error}`);
                }
            } catch (err) {
                log.error(`发送消息失败: ${errText(err)}`);
            }
        });
    }

    /** 接受/拒绝提案：通过内部 prompt 交给 in-pi 注入 custom message（不产生用户消息） */
    async sendProposalDecision(decision: ProposalDecision, requestModel: boolean): Promise<void> {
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
        try {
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
