/**
 * Chat - 侧栏聊天视图(第一块板子)
 *
 * [M1 的边界]
 *   只负责"把页面显示对 + 和 webview 握手成功":
 *     · 服务端注入样式变量与首屏类名(不靠 JS 补)
 *     · ready → 回推首屏数据(样式 / cwd / 空快照)
 *     · getTheme → 回推 VS Code 主题(代码高亮用)
 *     · webviewLog → 转发到输出面板(浏览器 console 在宿主也能看)
 *   还没有 pi 子进程、没有 ChatState —— 那些从 M2/M3 接上,
 *   本文件不需要为它们预留任何字段。
 */
import { vscode } from "../../vscode.js";
import { loadWebviewHtml } from "../html-loader.js";
import {
    readStyleVars,
    styleVarsToCss,
    classNamesFromVars,
    onStyleChange,
} from "../style-config.js";
import { getCurrentTheme } from "../../pi/theme-loader.js";
import { compactHome } from "../../utils/paths.js";
import { getModelContextWindowsObject, getModelPricesObject } from "../../pi/model-limits.js";
import { createVSLogger } from "../../logger.js";
import type { FrontendMessage } from "../../../pub-type/frontend-msg.js";
import type { ChatMessage } from "../../../pub-type/backend-chat-msg/index.js";
import type { ChatPostArgs } from "./chat-post.js";

const log = createVSLogger("chat");

export class Chat implements vscode.WebviewViewProvider, vscode.Disposable {
    readonly chatViewId = "pi-bridge.chatView";
    private view: vscode.WebviewView | undefined;
    /** webview 是否已经握手 ready（没 ready 时 post 会丢，需要 pendingFocus 补发） */
    private webviewReady = false;
    private pendingFocus = false;
    /** webview 未 ready 时暂存的 insertToInput 文本（ready 后补发） */
    private pendingInsert: string | null = null;
    /** webview 未 ready 时暂存的输入框全文替换（ready 后补发） */
    private pendingSetInput: string | null = null;
    private readonly styleSub: vscode.Disposable;

    /** 前端消息的出口(由上层注入; 未注入时只记 debug 日志) */
    onMessage?: (msg: FrontendMessage) => void | Promise<void>;
    /** webview 就绪后的补充回调(上层在这里推快照等首屏数据) */
    onReady?: () => void;

    constructor(
        private readonly extensionUri: vscode.Uri,
        /** pi 的工作目录(当前工作区根目录) */
        private readonly cwd: string,
    ) {
        // 样式设置变化 → 实时推给前端(只改 CSS 变量,不重建 DOM)
        this.styleSub = onStyleChange(() => this.post("styleVars", readStyleVars()));
    }

    dispose(): void {
        this.styleSub.dispose();
    }

    resolveWebviewView(webviewView: vscode.WebviewView): void {
        this.view = webviewView;
        this.webviewReady = false;
        const webview = webviewView.webview;

        webview.options = {
            enableScripts: true,
            localResourceRoots: [this.extensionUri],
        };

        // 首屏就把样式变量与开关类写在 HTML 上(不等 JS,不闪)
        const vars = readStyleVars();
        webview.html = loadWebviewHtml(
            this.extensionUri,
            "chat.html",
            webview,
            styleVarsToCss(vars),
            classNamesFromVars(vars).join(" "),
        );

        webview.onDidReceiveMessage((msg: unknown) => {
            if (!msg || typeof msg !== "object") return;
            const m = msg as { kind?: unknown; [k: string]: unknown };
            if (typeof m.kind !== "string") return;

            switch (m.kind) {
                case "ready":
                    // webview 重建时这里会再走一遍 → 首屏数据每次重放
                    log.info(`webview 就绪,cwd=${this.cwd || "(无)"}`);
                    this.post("workspaceRoots", (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath));
                    this.post("styleVars", readStyleVars());
                    this.post("cwd", { path: this.cwd, short: compactHome(this.cwd) });
                    // 电池分母(模型 → contextWindow; 查不到前端显示 "?")
                    this.post("modelLimits", getModelContextWindowsObject());
                    // 模型价目表(估算费用用)
                    this.post("modelPrices", getModelPricesObject());
                    // 首屏数据的其余部分(快照等)由上层注入的 onReady 决定
                    this.onReady?.();
                    this.webviewReady = true;
                    if (this.pendingSetInput !== null) {
                        const text = this.pendingSetInput;
                        this.pendingSetInput = null;
                        this.post("setInputText", { text });
                    } else if (this.pendingInsert !== null) {
                        const text = this.pendingInsert;
                        this.pendingInsert = null;
                        this.post("insertToInput", { text });
                    }
                    if (this.pendingFocus) {
                        this.pendingFocus = false;
                        this.post("focusInput");
                    }
                    return;

                case "getTheme":
                    void getCurrentTheme().then((t) => this.post("theme", t));
                    return;

                case "webviewLog":
                    this.logFromWebview(m);
                    return;

                default:
                    // 视图只管显示 → 业务消息交给上层(ChatHost)
                    if (this.onMessage) {
                        void this.onMessage(msg as FrontendMessage);
                        return;
                    }
                    log.debug(`未处理的前端消息:${m.kind}`);
                    return;
            }
        });
    }

    /** 前端 console 日志 → 输出面板 */
    private logFromWebview(m: Record<string, unknown>): void {
        const text = typeof m.text === "string" ? m.text : "";
        switch (m.level) {
            case "error": log.error(text); return;
            case "warn": log.warn(text); return;
            case "info": log.info(text); return;
            default: log.debug(text); return;
        }
    }

    /** 磁盘绝对路径 → webview 可加载 URI(视图未就绪时返回 "") */
    toWebviewUri(absPath: string): string {
        if (!this.view) return "";
        return this.view.webview.asWebviewUri(vscode.Uri.file(absPath)).toString();
    }

    /** 焦点回到输入框(交互面板关闭 / 答完问题后 / 全局快捷键) */
    focusInput(): void {
        if (!this.view) {
            // 视图还没解析过：先让 VS Code 显示侧栏视图，ready 后补发 focusInput
            this.pendingFocus = true;
            void vscode.commands.executeCommand(`${this.chatViewId}.focus`);
            return;
        }
        this.view.show?.(true);
        if (this.webviewReady) {
            this.post("focusInput");
        } else {
            this.pendingFocus = true;
        }
    }

    /** 替换聊天输入框全文并聚焦（虚拟文件保存后回填） */
    setInputText(text: string): void {
        if (!this.view) {
            this.pendingSetInput = text;
            this.pendingFocus = true;
            void vscode.commands.executeCommand(`${this.chatViewId}.focus`);
            return;
        }
        this.view.show?.(true);
        if (this.webviewReady) {
            this.post("setInputText", { text });
            this.post("focusInput");
        } else {
            this.pendingSetInput = text;
            this.pendingFocus = true;
        }
    }

    /** 向聊天输入框追加一段文本，并聚焦输入框（webview 未 ready 时暂存，ready 后补发） */
    insertToInput(text: string): void {
        if (!text) return;
        if (!this.view) {
            this.pendingInsert = this.pendingInsert ? `${this.pendingInsert}\n${text}` : text;
            this.pendingFocus = true;
            void vscode.commands.executeCommand(`${this.chatViewId}.focus`);
            return;
        }
        this.view.show?.(true);
        if (this.webviewReady) {
            this.post("insertToInput", { text });
            this.post("focusInput");
        } else {
            this.pendingInsert = this.pendingInsert ? `${this.pendingInsert}\n${text}` : text;
            this.pendingFocus = true;
        }
    }

    /** 扩展宿主 → 前端（强类型：kind 与 payload 在编译期对齐；view 不存在时静默丢弃） */
    post<K extends ChatMessage["kind"]>(kind: K, ...args: ChatPostArgs<K>): void {
        const payload = args[0];
        void this.view?.webview.postMessage({ kind, payload });
    }

    /** 协议桥接逃逸口（动态转发 BackendMessage 时使用，不用于静态业务调用） */
    postRaw(kind: string, payload?: unknown): void {
        void this.view?.webview.postMessage({ kind, payload });
    }
}
