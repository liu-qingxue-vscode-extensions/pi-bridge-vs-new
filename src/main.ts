import os from "node:os";
import { vscode } from "./vscode.js"
import { createVSLogger, initLogger } from "./logger.js";
import type { ChatPost } from "./view/chat/chat-post.js";
import { isInPiInjectionEnabled } from "./pi/in-pi-gate.js";
import { Chat } from "./view/chat/index.js";
import { ChatHost } from "./view/chat/host.js";
import { ChatStatus } from "./view/chat/status.js";
import { ChatState } from "./view/chat/state.js";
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
import { wirePiEvents } from "./app/wire-pi-events.js";
import { wireCommands } from "./app/wire-commands.js";
import { wireWatchers } from "./app/wire-watchers.js";
import { createSettingsHost } from "./view/settings/host.js";
import { createSettingsActions } from "./view/settings/actions.js";
import { createSettingsPoster } from "./view/settings/post.js";
import { createPanelSwitch } from "./view/panel-switch.js";
import { PiClient } from "./pi/client.js";
import { vsSettings } from "./vs-settings.js";
import { AgentRuntime } from "./runtime/agent-runtime.js";
import { ProposalComments } from "./view/proposal-comments.js";
import { ProposalTakeReview } from "./view/proposal-take-review.js";
import { TourPlayer } from "./view/tour/player.js";
import { PiStateTracker } from "./view/chat/pi-state.js";
import { InputEditService } from "./view/input-edit.js";
import { readChatShortcutConfig } from "./bridge/shortcut-config.js";
import { readEmptyPageTips } from "./view/empty-tips.js";
import { inPiToolInfos } from "./in-pi/tool-meta.js";
import { DraftRepoService } from "./view/draft-repo-service.js";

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
    const inputEdit = new InputEditService((text) => chat.setInputText(text));
    // 通知 / 状态 / 进度 下拉板各自记住的拖动高度（px；globalState 持久化，跨重启保留）
    const PANEL_HEIGHTS_KEY = "pi-bridge.chat.noticePanelHeights";
    const readPanelHeights = (): { notices: number | null; status: number | null; progress: number | null } => {
        const raw = context.globalState.get<unknown>(PANEL_HEIGHTS_KEY);
        const readOne = (field: string): number | null => {
            if (!raw || typeof raw !== "object") return null;
            const v = Object.getOwnPropertyDescriptor(raw, field)?.value;
            return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : null;
        };
        return { notices: readOne("notices"), status: readOne("status"), progress: readOne("progress") };
    };
    let panelHeights = readPanelHeights();
    const postToChat: ChatPost = (kind, ...args) => chat.post(kind, ...args);
    const piState = new PiStateTracker(postToChat);
    const chatState = new ChatState();
    chatState.setNoticeLimit(vsSettings.get("pi-bridge.notice.bufferSize"));
    // 状态变化 → 增量推给视图(视图不存在时 post 静默丢弃, 重建时靠 snapshot 补)
    chatState.onChange((patch) => postToChat("patch", patch));

    const status = new ChatStatus(pi, postToChat);

    // ── 讲解剧本播放器（虚拟快照文件 + 评论线程 + 进度） ──
    const tourPlayer = new TourPlayer(cwd);

    // ── 草稿仓库（工作区本地）：打开/创建会话时检测；不存在则询问创建 ──
    const draftRepo = new DraftRepoService({
        context,
        workspaceRoot: () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? null,
    });

    // ── 交互回复桥(编辑器区面板 + 侧栏提示) ──
    const interaction = new InteractionHost(
        context.extensionUri, pi, postToChat, () => chat.focusInput(),
    );
    interaction.setPendingObserver((pending) => {
        piState.setPendingInteraction(
            pending
                ? {
                      method: pending.method,
                      title: pending.title,
                      source: pending.source === "local" ? "local" : "pi",
                  }
                : null,
        );
    });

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
    let settingsPanel: SettingsPanel;
    settingsPanel = new SettingsPanel(context.extensionUri, (kind, payload) => {
        if (kind === "closePanel") {
            settingsPanel.hide();
            chat.focusInput();
            return;
        }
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
    let skillsPanel: SkillsPanel;
    skillsPanel = new SkillsPanel(context.extensionUri, (kind, payload) => {
        if (kind === "closePanel") {
            skillsPanel.hide();
            chat.focusInput();
            return;
        }
        handleSkillsMessage(kind, payload);
    });
    const skillsActions = createSkillsActions({
        post: (kind, payload) => skillsPanel.post(kind, payload),
        postChat: postToChat,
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
    let toursPanel: ToursPanel;
    toursPanel = new ToursPanel(context.extensionUri, (kind, payload) => {
        if (kind === "closePanel") {
            toursPanel.hide();
            chat.focusInput();
            return;
        }
        handleToursMessage(kind, payload);
    });
    const toursActions = createToursActions({
        root: cwd,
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
        chat.post("inPiGate", { enabled: isInPiInjectionEnabled(), tools: inPiToolInfos() });
        // 通知 / 状态 / 进度 下拉板各自记住的拖动高度
        chat.post("noticePanelHeights", { heights: panelHeights });
        // 顶栏 pi 状态快照
        piState.repost();
        // 聊天区单键快捷键配置
        chat.post("chatShortcuts", readChatShortcutConfig((key) => vsSettings.get(key)));
        // 空会话页轮换提示（来自设置描述，排除快捷键）
        chat.post("emptyPageTips", { tips: readEmptyPageTips(context.extensionUri.fsPath) });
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
        // 打开聊天面板相当于打开当前工作区的会话：检查草稿仓库
        void draftRepo.ensureForSessionOpen();
    };

    const chatHost = new ChatHost({
        pi,
        post: postToChat,
        status,
        interaction,
        chatState,
        sessions,
        openInputEdit: (text) => void inputEdit.open(text),
        openSettings: (targetKey, objectId) => {
            settingsActions.open();
            if (targetKey) settingsPanel.jumpTo(targetKey, objectId);
        },
        openSkills: () => {
            panelSwitch.show("skills", true);
            void skillsActions.refresh();
        },
        openTours: () => {
            panelSwitch.show("tours", true);
            void toursActions.refresh();
        },
        tourPlay: async (id, step) => {
            const r = await toursActions.play(id, step);
            if (!r.ok && r.missing) void vscode.window.showWarningMessage(`未找到剧本「${id}」`);
            return r;
        },
        tourDelete: async (id) => {
            const r = await toursActions.remove(id);
            if (!r.ok && r.missing) void vscode.window.showWarningMessage(`未找到剧本「${id}」`);
            return r;
        },
        commands,
        runtime,
        saveNoticePanelHeight: (tab, height) => {
            panelHeights = { ...panelHeights, [tab]: height };
            void context.globalState.update(PANEL_HEIGHTS_KEY, panelHeights);
        },
    });
    chat.onMessage = (msg) => chatHost.handle(msg);
    interaction.setInterruptAfterHandler(() => chatHost.armAbortAfterTurn());

    // ── 单提案（持久化在会话 JSONL）：评论线程 + 讨论回填 ──
    const proposal = new ProposalComments({
        root: cwd,
        onDiscuss: (text) => chatHost.sendPrompt(text),
        onDecision: (decision) =>
            chatHost.sendProposalDecision(
                decision,
                vsSettings.get("pi-bridge.proposal.requestOnDecision") === true,
            ),
    });
    const takeReview = new ProposalTakeReview({
        controller: proposal.getCommentController(),
        onDiscuss: (text) => chatHost.sendPrompt(text),
        onReviewResult: (result, requestModel) => chatHost.sendProposalReviewResult(result, requestModel),
    });
    sessions.setSessionDisplayedHandler((sessionPath) => {
        void proposal.onSessionDisplayed(sessionPath);
        void takeReview.onSessionDisplayed(sessionPath);
        void draftRepo.ensureForSessionOpen();
    });

    // ── 第二块板子:调试板(显示 pi 的原始事件) ──
    const debug = new DebugPanel(context.extensionUri, context);

    wirePiEvents({
        pi,
        debug,
        piState,
        chat,
        chatHost,
        chatState,
        status,
        interaction,
        sessions,
        proposal,
        takeReview,
        tourPlayer,
        toursPanel,
        toursActions,
        cwd,
    });

    context.subscriptions.push(
        chat,
        inputEdit,
        debug,
        sessions,
        runtime,
        proposal,
        takeReview,
        tourPlayer,
        vsSettings.getDispose(),
        ...wireCommands({
            chat,
            chatHost,
            debug,
            proposal,
            takeReview,
            tourPlayer,
            panelSwitch,
            skillsActions,
            toursActions,
            inputEdit,
        }),
        ...wireWatchers({
            chat,
            settingsPanel,
            skillsPanel,
            skillsActions,
            sessions,
            commands,
        }),
        // retainContextWhenHidden: 切到资源管理器等其它视图时 webview 不销毁重建
        //   (DOM / 输入框草稿 / 滚动位置 / 折叠状态 全部保留在后台)
        vscode.window.registerWebviewViewProvider(chat.chatViewId, chat, {
            webviewOptions: { retainContextWhenHidden: true },
        }),
        { dispose: () => void pi.stop() },
    );

}
