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
    // webview 就绪 → 重放全量快照 + 模型/思考等级
    chat.onReady = () => {
        chat.post("snapshot", chatState.snapshot());
        // 握手缓存就绪就读它; 否则显示 settings.json 默认值(不拉起 pi)
        if (!status.syncFromPi()) status.pushDefaults();
    };

    // ── 交互回复桥(编辑器区面板 + 侧栏提示) ──
    const interaction = new InteractionHost(
        context.extensionUri, pi, postToChat, () => chat.focusInput(),
    );

    // ── 会话领域(面板 + 动作 + 重放 + 待生效会话参数) ──
    const sessions = new SessionController({
        extensionUri: context.extensionUri,
        context,
        pi,
        chatState,
        postChat: postToChat,
        focusChatInput: () => chat.focusInput(),
    });

    const chatHost = new ChatHost({
        pi,
        post: postToChat,
        status,
        interaction,
        chatState,
        sessions,
    });
    chat.onMessage = (msg) => chatHost.handle(msg);

    // ── 第二块板子:调试板(显示 pi 的原始事件) ──
    const debug = new DebugPanel(context.extensionUri, context);

    // ── pi 事件:一条流, 两个去处 ──
    //   调试板: 原始事件(不翻译)
    //   聊天:   翻译成 BackendMessage → patch 进 ChatState / 其余直推视图
    pi.onEvent((event) => {
        debug.log(event);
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
        vscode.window.registerWebviewViewProvider(chat.chatViewId, chat),
        vscode.commands.registerCommand("pi-bridge.showDebug", () => {
            // 只打开面板(显示已缓冲的事件)
            // ⚠️ 绝不在这里启动 pi: 冷启动只能由用户动作触发
            //    (发第一条消息 / 敲斜杠), 调试板是观察者, 不是启动器
            debug.show();
        }),
        { dispose: () => void pi.stop() },
    );
}
