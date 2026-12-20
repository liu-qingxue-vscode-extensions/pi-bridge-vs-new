import { vscode } from "./vscode.js"
import { createVSLogger, initLogger } from "./logger.js"
import { Chat } from "./view/chat/index.js";
import { ChatHost } from "./view/chat/host.js";
import { ChatStatus } from "./view/chat/status.js";
import { ChatState } from "./view/chat/state.js";
import { toChatPatch } from "./bridge/format-backend.js";
import { DebugPanel } from "./view/debug/index.js";
import { InteractionHost } from "./view/interaction/host.js";
import { SessionController } from "./view/session/controller.js";
import { SettingsPanel } from "./view/settings/index.js";
import { SkillsPanel } from "./view/skills/index.js";
import { createSkillsHost } from "./view/skills/host.js";
import { createSkillsActions } from "./view/skills/actions.js";
import { CommandController } from "./view/command/controller.js";
import { bashCallsOfBubbles, pushCmdSummaries } from "./bridge/cmd-summary.js";
import { createSettingsHost } from "./view/settings/host.js";
import { createSettingsActions } from "./view/settings/actions.js";
import { createSettingsPoster } from "./view/settings/post.js";
import { createPanelSwitch } from "./view/panel-switch.js";
import { PiClient } from "./pi/client.js";
import { vsSettings } from "./vs-settings.js";

const log = createVSLogger("main")

export function activate(context: vscode.ExtensionContext) {
    context.subscriptions.push(initLogger());
    log.info("pi启动")

    /** pi 的工作目录 = 当前工作区根目录 */
    const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? "";

    // ── pi 客户端(唯一一层) ──
    const pi = new PiClient(cwd);

    // ── 第一块板子:侧栏 chat ──
    const chat = new Chat(context.extensionUri, cwd);
    const postToChat = (kind: string, payload?: unknown): void => chat.post(kind, payload);
    const chatState = new ChatState();
    chatState.setNoticeLimit(vsSettings.get("pi-bridge.notice.bufferSize"));
    // 状态变化 → 增量推给视图(视图不存在时 post 静默丢弃, 重建时靠 snapshot 补)
    chatState.onChange((patch) => postToChat("patch", patch));

    const status = new ChatStatus(pi, postToChat);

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
    });
    panelSwitch.register("session", {
        isVisible: () => sessions.isVisible(),
        show: () => sessions.show(),
        hide: () => sessions.hide(),
    });

    // ── 设置领域(面板 + 消息路由 + 动作 + 推数据) ──
    // 面板消息处理器要等 actions 建好才能确定 → 先委托给可变引用
    let handleSettingsMessage: (kind: string, payload?: unknown) => void = () => {};
    const settingsPanel = new SettingsPanel(context.extensionUri, (kind, payload) => {
        handleSettingsMessage(kind, payload);
    });
    const postSettings = createSettingsPoster({
        post: (kind, payload) => settingsPanel.post(kind, payload),
    });
    const settingsActions = createSettingsActions({
        postSettings,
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
    let handleSkillsMessage: (kind: string, payload?: unknown) => void = () => {};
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
        const snap = chatState.snapshot();
        chat.post("snapshot", snap);
        // 握手缓存就绪就读它; 否则显示 settings.json 默认值(不拉起 pi)
        if (!status.syncFromPi()) status.pushDefaults();
        commands.push();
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
        commands,
    });
    chat.onMessage = (msg) => chatHost.handle(msg);

    // ── 第二块板子:调试板(显示 pi 的原始事件) ──
    const debug = new DebugPanel(context.extensionUri, context);

    // ── pi 事件:一条流, 两个去处 ──
    //   调试板: 原始事件(不翻译)
    //   聊天:   翻译成 BackendMessage → patch 进 ChatState / 其余直推视图
    pi.onEvent((event) => {
        debug.log(event);
        // bash 开跑 → 解析主体命令推给前端填摘要行(宿主侧做: 解析器不进前端包)
        if (event.type === "tool_execution_start" && event.toolName === "bash" && event.toolCallId) {
            const raw = event.args;
            const obj = raw && typeof raw === "object" ? (raw as { command?: unknown }) : null;
            if (typeof obj?.command === "string") {
                void pushCmdSummaries([{ callId: event.toolCallId, command: obj.command }], postToChat);
            }
        }
        // get_state 回执(启动握手 / 切会话 / 重载探针) → 用新缓存刷新显示
        if (event.type === "response" && event.success && event.command === "get_state") {
            status.syncFromPi();
        }
        status.onPiEvent(event);
        // 需要回复的 extension_ui_request 走交互面板(返回 true = 已消费)
        if (interaction.handleEvent(event)) return;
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
        vsSettings.getDispose(),
        // 配置变了 → 技能面板重扫(单击行为 / 隐藏清单) / 设置面板刷新 CSS 变量
        vscode.workspace.onDidChangeConfiguration((e) => {
            if (e.affectsConfiguration("pi-bridge.skills") && skillsPanel.isOpen()) {
                void skillsActions.refresh();
            }
            if (e.affectsConfiguration("pi-bridge.style") && settingsPanel.isOpen()) {
                settingsPanel.refreshStyle();
            }
            // 自由按钮配置变了(如在 VS Code 原生设置里手改 JSON) → 重推
            if (e.affectsConfiguration("pi-bridge.commands.buttons")) commands.push();
        }),
        vscode.window.registerWebviewViewProvider(chat.chatViewId, chat),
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
        { dispose: () => void pi.stop() },
    );
}
