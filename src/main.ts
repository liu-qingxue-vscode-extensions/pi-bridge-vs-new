import os from "node:os";
import { vscode } from "./vscode.js"
import { createVSLogger, initLogger } from "./logger.js"
import { Chat } from "./view/chat/index.js";
import { ChatHost } from "./view/chat/host.js";
import { ChatStatus } from "./view/chat/status.js";
import { ChatState } from "./view/chat/state.js";
import { customMessagePatch, extractText, toChatPatch } from "./bridge/format-backend.js";
import { PROPOSAL_ENTRY_CUSTOM_TYPE, parseProposalPayload } from "./bridge/proposal.js";
import { TOUR_PLAY_ENTRY_CUSTOM_TYPE, parseTourPlayEntry } from "./bridge/tour.js";
import { DebugPanel } from "./view/debug/index.js";
import { InteractionHost } from "./view/interaction/host.js";
import { SessionController } from "./view/session/controller.js";
import { SettingsPanel } from "./view/settings/index.js";
import { SkillsPanel } from "./view/skills/index.js";
import { createSkillsHost } from "./view/skills/host.js";
import { ToursPanel } from "./view/tours/index.js";
import { createToursActions } from "./view/tours/actions.js";
import { createToursHost } from "./view/tours/host.js";
import { createSkillsActions } from "./view/skills/actions.js";
import { CommandController } from "./view/command/controller.js";
import { bashCallsOfBubbles, pushCmdSummaries } from "./bridge/cmd-summary.js";
import { notifyAgentDone } from "./pi/notify.js";
import { compactHome } from "./utils/paths.js";
import { currentAgentDir } from "./pi/paths.js";
import { createSettingsHost } from "./view/settings/host.js";
import { createSettingsActions } from "./view/settings/actions.js";
import { createSettingsPoster } from "./view/settings/post.js";
import { createPanelSwitch } from "./view/panel-switch.js";
import { PiClient } from "./pi/client.js";
import { vsSettings } from "./vs-settings.js";
import { AgentRuntime } from "./runtime/agent-runtime.js";
import { ProposalComments } from "./view/proposal-comments.js";
import { TourPlayer } from "./view/tour/player.js";
import { IN_PI_INJECT_SETTING, isInPiInjectionEnabled } from "./pi/in-pi-gate.js";
import { PiStateTracker } from "./view/chat/pi-state.js";

const log = createVSLogger("main")

export function activate(context: vscode.ExtensionContext) {
    context.subscriptions.push(initLogger());
    log.info("pi启动")

    /** pi 的工作目录 = 当前工作区根目录；没有打开工作区时用家目录兜底（显示为 ~） */
    const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || os.homedir();

    // ── pi 客户端(唯一一层) ──
    const pi = new PiClient(cwd, {
        extensionPath: vscode.Uri.joinPath(context.extensionUri, "dist", "in-pi", "index.mjs").fsPath,
    });

    // ── 活跃作业仲裁(唯一事实源 + 统一中断闸门) ──
    const runtime = new AgentRuntime({
        pi,
        confirm: async (opts) => {
            const pick = await vscode.window.showWarningMessage(
                opts.title,
                { modal: true, detail: opts.detail },
                opts.confirmLabel,
            );
            return pick === opts.confirmLabel;
        },
        warn: (message) => {
            void vscode.window.showWarningMessage(message);
        },
    });

    // ── 第一块板子:侧栏 chat ──
    const chat = new Chat(context.extensionUri, cwd);
    // 通知 / 状态下拉板各自记住的拖动高度（px；globalState 持久化，跨重启保留）
    const PANEL_HEIGHTS_KEY = "pi-bridge.chat.noticePanelHeights";
    const readPanelHeights = (): { notices: number | null; status: number | null } => {
        const raw = context.globalState.get<unknown>(PANEL_HEIGHTS_KEY);
        const readOne = (field: string): number | null => {
            if (!raw || typeof raw !== "object") return null;
            const v = Object.getOwnPropertyDescriptor(raw, field)?.value;
            return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : null;
        };
        return { notices: readOne("notices"), status: readOne("status") };
    };
    let panelHeights = readPanelHeights();
    const postToChat = (kind: string, payload?: unknown): void => chat.post(kind, payload);
    const piState = new PiStateTracker(postToChat);
    const chatState = new ChatState();
    chatState.setNoticeLimit(vsSettings.get("pi-bridge.notice.bufferSize"));
    // 状态变化 → 增量推给视图(视图不存在时 post 静默丢弃, 重建时靠 snapshot 补)
    chatState.onChange((patch) => postToChat("patch", patch));

    const status = new ChatStatus(pi, postToChat);

    // ── 讲解剧本播放器（虚拟快照文件 + 评论线程 + 进度） ──
    const tourPlayer = new TourPlayer(cwd, currentAgentDir());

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

    // ── 交互回复桥(编辑器区面板 + 侧栏提示) ──
    const interaction = new InteractionHost(
        context.extensionUri, pi, postToChat, () => chat.focusInput(),
    );

    // ── 面板互斥协调器(会话 / 设置 / 技能: 同一时刻只留一个) ──
    const panelSwitch = createPanelSwitch();

    // ── 会话领域(面板 + 动作 + 重放 + 待生效会话参数) ──
    const sessions = new SessionController({
        extensionUri: context.extensionUri,
        context,
        pi,
        chatState,
        postChat: postToChat,
        focusChatInput: () => chat.focusInput(),
        showPanel: () => panelSwitch.show("session", true),
        runtime,
        status,
    });
    panelSwitch.register("session", {
        isVisible: () => sessions.isVisible(),
        show: () => sessions.show(),
        hide: () => sessions.hide(),
    });

    // ── 设置领域(面板 + 消息路由 + 动作 + 推数据) ──
    // 面板消息处理器要等 actions 建好才能确定 → 先委托给可变引用
    let handleSettingsMessage: (kind: string, payload?: unknown) => void = () => { };
    const settingsPanel = new SettingsPanel(context.extensionUri, (kind, payload) => {
        handleSettingsMessage(kind, payload);
    });
    const postSettings = createSettingsPoster({
        post: (kind, payload) => settingsPanel.post(kind, payload),
        extensionPath: context.extensionUri.fsPath,
    });
    const settingsActions = createSettingsActions({
        postSettings,
        postPanel: (kind, payload) => settingsPanel.post(kind, payload),
        showPanel: () => panelSwitch.show("settings", true),
        onSessionDirChanged: () => sessions.refreshRoot(),
    });
    handleSettingsMessage = createSettingsHost({ actions: settingsActions, onReady: postSettings });
    panelSwitch.register("settings", {
        isVisible: () => settingsPanel.isVisible(),
        show: () => settingsPanel.show(),
        hide: () => settingsPanel.hide(),
    });

    // ── 技能领域(面板 + 消息路由 + 动作) ──
    let handleSkillsMessage: (kind: string, payload?: unknown) => void = () => { };
    const skillsPanel = new SkillsPanel(context.extensionUri, (kind, payload) => {
        handleSkillsMessage(kind, payload);
    });
    const skillsActions = createSkillsActions({
        post: (kind, payload) => skillsPanel.post(kind, payload),
        postChat: (kind, payload) => postToChat(kind, payload),
    });
    handleSkillsMessage = createSkillsHost({
        actions: skillsActions,
        // 注入 / 直接发送后关面板 + 焦点回输入框(配置 pi-bridge.skills.closeAfterAction)
        closePanelAfterAction: () => {
            if (!skillsPanel.isOpen()) return;
            if (!vsSettings.get("pi-bridge.skills.closeAfterAction")) return;
            skillsPanel.hide();
            chat.focusInput();
        },
    });
    panelSwitch.register("skills", {
        isVisible: () => skillsPanel.isVisible(),
        show: () => skillsPanel.show(),
        hide: () => skillsPanel.hide(),
    });

    // ── 剧层面板（编辑器区第四个互斥面板） ──
    let handleToursMessage: (kind: string, payload?: unknown) => void = () => { };
    const toursPanel = new ToursPanel(context.extensionUri, (kind, payload) => {
        handleToursMessage(kind, payload);
    });
    const toursActions = createToursActions({
        root: cwd,
        agentDir: currentAgentDir(),
        post: (kind, payload) => toursPanel.post(kind, payload),
        player: tourPlayer,
        hidePanel: () => toursPanel.hide(),
    });
    handleToursMessage = createToursHost({ actions: toursActions });
    panelSwitch.register("tours", {
        isVisible: () => toursPanel.isVisible(),
        show: () => toursPanel.show(),
        hide: () => toursPanel.hide(),
    });

    // ── 自由按钮容器(railCommands 推送 + 配置页 + 参数收集) ──
    const commands = new CommandController({
        extensionUri: context.extensionUri,
        storageDir: context.globalStorageUri.fsPath,
        postChat: postToChat,
        interaction,
        toWebviewUri: (absPath) => chat.toWebviewUri(absPath),
    });

    // webview 就绪 → 重放全量快照 + 模型/思考等级 + 自由按钮
    chat.onReady = () => {
        // in-pi 总开关状态（锁按钮显示/隐藏）
        chat.post("inPiGate", { enabled: isInPiInjectionEnabled() });
        // 通知 / 状态下拉板各自记住的拖动高度
        chat.post("noticePanelHeights", { heights: panelHeights });
        // 顶栏 pi 状态快照
        piState.repost();
        const snap = chatState.snapshot();
        chat.post("snapshot", snap);
        // 顺序: pi 状态(已启动) → host 已有的会话预览状态 → settings 默认值(仅空/新会话)
        //   force=true: webview 重建后新页面是空的, 值没变也必须重发
        if (!status.syncFromPi(true) && !status.repost(true)) status.pushDefaults(true);
        commands.push();
        // webview 重建后顶部累计用量要重推一次（pi 活着问 stats，否则读会话文件）
        void sessions.refreshUsage();
        // webview 重建后重推当前排队队列（含来源元数据）
        chatHost.pushQueueState();
        // webview 重建后前端 cmdCache 是空的 → 已有 bash 块的摘要重推一遍
        void pushCmdSummaries(bashCallsOfBubbles(snap.bubbles), postToChat);
    };

    const chatHost = new ChatHost({
        pi,
        post: postToChat,
        status,
        interaction,
        chatState,
        sessions,
        openSettings: () => settingsActions.open(),
        openSkills: () => {
            panelSwitch.show("skills", true);
            void skillsActions.refresh();
        },
        openTours: () => {
            panelSwitch.show("tours", true);
            void toursActions.refresh();
        },
        commands,
        runtime,
        saveNoticePanelHeight: (tab, height) => {
            panelHeights = { ...panelHeights, [tab]: height };
            void context.globalState.update(PANEL_HEIGHTS_KEY, panelHeights);
        },
    });
    chat.onMessage = (msg) => chatHost.handle(msg);

    // ── 单提案（纯内存，不落盘）：评论线程 + 讨论回填 ──
    const proposal = new ProposalComments({
        root: cwd,
        onDiscuss: (text) => chatHost.sendPrompt(text),
        onDecision: (decision) =>
            chatHost.sendProposalDecision(
                decision,
                vsSettings.get("pi-bridge.proposal.requestOnDecision") === true,
            ),
    });

    // ── 第二块板子:调试板(显示 pi 的原始事件) ──
    const debug = new DebugPanel(context.extensionUri, context);

    /** 最近一条 assistant 正文（讨论回答回填用） */
    let lastAssistantText = "";

    // ── pi 事件:一条流, 两个去处 ──
    //   调试板: 原始事件(不翻译)
    //   聊天:   翻译成 BackendMessage → patch 进 ChatState / 其余直推视图
    pi.onEvent((event) => {
        debug.log(event);
        piState.onEvent(event);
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
                // 总开关关闭时不让 in-pi 功能生效：弹锁弹窗提示（欢迎用户启用）
                if (!chatHost.requireInPi()) {
                    log.warn("in-pi 注入已关闭，忽略收到的提案条目");
                } else {
                    void proposal.show(payload);
                }
            } else log.warn("收到 vs-proposal 自定义条目但数据不合法，已忽略");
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
        // AI 完成一轮工作 → 提醒(off / vscode / system; 用户手动中断的不提醒)
        if (event.type === "agent_settled") {
            if (!event.aborted) {
                // 讨论回答只是普通 assistant 正文 → 宿主把它回填到提案评论线程
                proposal.answerPendingDiscussion(lastAssistantText);
                const title = "pi 已完成工作";
                const body = cwd ? `工作目录 ${compactHome(cwd)}` : "任务已结束";
                notifyAgentDone(vsSettings.get("pi-bridge.notice.onAgentDone"), title, body, {
                    showVscode: (t, b) => void vscode.window.showInformationMessage(`${t} · ${b}`),
                });
            } else {
                proposal.abortPendingDiscussion();
            }
            lastAssistantText = "";
        }
        // bash 开跑 → 解析主体命令推给前端填摘要行(宿主侧做: 解析器不进前端包)
        if (event.type === "tool_execution_start" && event.toolName === "bash" && event.toolCallId) {
            const raw = event.args;
            const obj = raw && typeof raw === "object" ? (raw as { command?: unknown }) : null;
            if (typeof obj?.command === "string") {
                void pushCmdSummaries([{ callId: event.toolCallId, command: obj.command }], postToChat);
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
                const p = customMessagePatch({
                    customType: en.customType,
                    content: en.content,
                    display: en.display,
                    timestamp: en.timestamp,
                });
                if (p) chatState.apply(p);
            }
            suppressChatPatch = true; // 已自行消费, 不再走 toChatPatch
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
        if (usageChanged) void sessions.refreshUsage();
        if (event.type === "queue_update") {
            chatHost.onQueueUpdate(event.steering, event.followUp);
        }
        // 需要回复的 extension_ui_request 走交互面板(返回 true = 已消费)
        if (interaction.handleEvent(event)) return;
        if (suppressChatPatch) return;
        toChatPatch(event, (msg) => {
            if (msg.kind === "patch") {
                chatState.apply(msg.payload);
            } else if ("payload" in msg) {
                chat.post(msg.kind, msg.payload);
            } else {
                // 没有载荷的消息(如 focusInput / debug-clear)
                chat.post(msg.kind, undefined);
            }
        });
    });

    context.subscriptions.push(
        chat,
        debug,
        sessions,
        runtime,
        proposal,
        tourPlayer,
        vscode.commands.registerCommand("pi-bridge.tourList", () => void tourPlayer.pickAndPlay()),
        vscode.commands.registerCommand("pi-bridge.tourNext", () => tourPlayer.next()),
        vscode.commands.registerCommand("pi-bridge.tourPrev", () => tourPlayer.prev()),
        vscode.commands.registerCommand("pi-bridge.tourStop", () => tourPlayer.stop()),
        vscode.commands.registerCommand("pi-bridge.proposalAccept", (arg: unknown) => {
            if (!chatHost.requireInPi()) return;
            const id = commandProposalId(arg) ?? proposal.getCurrentProposalId();
            if (id) void proposal.accept(id);
        }),
        vscode.commands.registerCommand("pi-bridge.proposalReject", (arg: unknown) => {
            if (!chatHost.requireInPi()) return;
            const id = commandProposalId(arg) ?? proposal.getCurrentProposalId();
            if (id) proposal.reject(id);
        }),
        vscode.commands.registerCommand("pi-bridge.proposalReply", (reply: vscode.CommentReply) => {
            if (!chatHost.requireInPi()) return;
            if (reply?.thread) proposal.handleReply(reply.thread, reply.text ?? "");
        }),
        vsSettings.getDispose(),
        // in-pi 总开关变化 → 立刻同步锁按钮显示/隐藏
        {
            dispose: vsSettings.onSC(IN_PI_INJECT_SETTING, () => {
                chat.post("inPiGate", { enabled: isInPiInjectionEnabled() });
            }),
        },
        // 配置变了 → 技能面板重扫(单击行为 / 隐藏清单) / 设置面板刷新 CSS 变量
        vscode.workspace.onDidChangeConfiguration((e) => {
            if (e.affectsConfiguration("pi-bridge.skills") && skillsPanel.isOpen()) {
                void skillsActions.refresh();
            }
            if (
                (e.affectsConfiguration("pi-bridge.style") ||
                    e.affectsConfiguration("pi-bridge.font") ||
                    e.affectsConfiguration("pi-bridge.status")) &&
                settingsPanel.isOpen()
            ) {
                settingsPanel.refreshStyle();
            }
            // 历史渲染模式开关变了 → 按新模式重画当前会话
            if (e.affectsConfiguration("pi-bridge.sessions.showFullHistory")) {
                void sessions.reloadRenderedHistory();
            }
            // 自由按钮配置变了(如在 VS Code 原生设置里手改 JSON) → 重推
            if (e.affectsConfiguration("pi-bridge.commands.buttons")) commands.push();
        }),
        // retainContextWhenHidden: 切到资源管理器等其它视图时 webview 不销毁重建
        //   (DOM / 输入框草稿 / 滚动位置 / 折叠状态 全部保留在后台)
        vscode.window.registerWebviewViewProvider(chat.chatViewId, chat, {
            webviewOptions: { retainContextWhenHidden: true },
        }),
        vscode.commands.registerCommand("pi-bridge.focusInput", () => {
            chat.focusInput();
        }),
        vscode.commands.registerCommand("pi-bridge.showDebug", () => {
            // 只打开面板(显示已缓冲的事件)
            // ⚠️ 绝不在这里启动 pi: 冷启动只能由用户动作触发
            //    (发第一条消息 / 敲斜杠), 调试板是观察者, 不是启动器
            debug.show();
        }),
        vscode.commands.registerCommand("pi-bridge.showSessions", () => panelSwitch.show("session")),
        vscode.commands.registerCommand("pi-bridge.showSettings", () => panelSwitch.show("settings")),
        vscode.commands.registerCommand("pi-bridge.showSkills", () => {
            panelSwitch.show("skills");
            void skillsActions.refresh();
        }),
        vscode.commands.registerCommand("pi-bridge.showTours", () => {
            panelSwitch.show("tours");
            void toursActions.refresh();
        }),
        { dispose: () => void pi.stop() },
    );
}


/** 评论卡片里的 command URI 参数是 { id } 对象；运行时校验后取字符串 */
function commandProposalId(arg: unknown): string | undefined {
    if (!arg || typeof arg !== "object") return undefined;
    const id = Object.getOwnPropertyDescriptor(arg, "id")?.value;
    return typeof id === "string" && id ? id : undefined;
}
