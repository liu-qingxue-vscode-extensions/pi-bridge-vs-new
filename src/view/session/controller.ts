/**
 * session-controller - 会话面板的装配层
 *
 * [把四个零件和 main 接起来]
 *   SessionStore(数据) + SessionPanel(面板) + createSessionActions(动作)
 *   + createSessionHost(面板消息路由)
 *
 * [外加三件"会话相关但谁都不属于"的小事]
 *   · replay():            重放会话历史(切会话 / 重载 / 压缩完成都用)
 *   · pushTitle():         顶栏会话名(改名 / 探针后)
 *   · applyPendingSession():"点了会话但还没真切" 的参数在发消息前生效
 *
 * main / ChatHost 只调本类暴露的几个方法, 不直接碰内部零件。
 */
import * as vscode from "vscode";
import * as fs from "node:fs";
import * as path from "node:path";

import { SessionStore } from "../../pi/session-store.js";
import { SessionPanel } from "./index.js";
import { createSessionActions, type SessionActions } from "./actions.js";
import { createSessionHost } from "./host.js";
import type { PiClient } from "../../pi/client.js";
import type { ChatState } from "../chat/state.js";
import { EstimateCacheService } from "./estimate-cache.js";
import { SessionReplay } from "./replay.js";
import { emptySessionUsage, readSessionFile } from "../../bridge/session-file.js";
import { resolveSessionRoot } from "../../pi/settings.js";
import { scanSessionFile, shortIdOf } from "../../pi/session-scan.js";
import { compactHome } from "../../utils/paths.js";
import { vsSettings } from "../../vs-settings.js";
import type { ChatPost } from "../chat/chat-post.js";
import { createVSLogger } from "../../logger.js";
import type { AgentRuntime } from "../../runtime/agent-runtime.js";
import type { ChatStatus } from "../chat/status.js";

const log = createVSLogger("session-controller");

export interface SessionControllerDeps {
    extensionUri: vscode.Uri;
    context: vscode.ExtensionContext;
    pi: PiClient;
    chatState: ChatState;
    postChat: ChatPost;
    focusChatInput: () => void;
    /** 打开/切到会话面板(来自 panel-switch, 负责与设置/技能互斥) */
    showPanel: () => void;
    /** 活跃作业仲裁(统一中断闸门) */
    runtime: AgentRuntime;
    /** 模型/思考等级显示状态(渲染会话时同步该会话的 live 状态) */
    status: ChatStatus;
}

export class SessionController implements vscode.Disposable {
    private readonly store: SessionStore;
    private readonly panel: SessionPanel;
    private readonly actions: SessionActions;
    /** token 估算缓存服务（打开失败时内部降级为无缓存，纯内存估算照常） */
    private readonly estimateCache: EstimateCacheService;
    private readonly replayService: SessionReplay;
    /** 面板消息处理器(actions 建好之后才赋值 → 用可变字段) */
    private handlePanelMessage: (kind: string, payload?: unknown) => void = () => {};
    private readonly settingsSub: () => void;
    /** 累计用量刷新序号（异步回执乱序时只认最新一次） */
    private usageSeq = 0;
    /** 当前界面显示的会话变更回调（提案卡片跟着会话恢复/清除） */
    private displayedHandler: ((sessionPath: string | null) => void) | undefined;

    constructor(private readonly deps: SessionControllerDeps) {
        this.store = new SessionStore(deps.context);
        this.store.setRoot(resolveSessionRoot(vsSettings.get("pi-bridge.launchArgs")));
        this.store.setExtraDirs(vsSettings.get("pi-bridge.sessions.extraDirs"));

        const storageDir = deps.context.globalStorageUri?.fsPath ?? null;
        this.estimateCache = new EstimateCacheService(
            storageDir ? path.join(storageDir, "token-estimates.sqlite") : null,
        );

        this.replayService = new SessionReplay({
            pi: deps.pi,
            chatState: deps.chatState,
            postChat: deps.postChat,
            status: deps.status,
            store: this.store,
            estimateCache: this.estimateCache,
            fullHistory: () => vsSettings.get("pi-bridge.sessions.showFullHistory"),
            onSessionDisplayed: (sessionPath) => this.displayedHandler?.(sessionPath),
        });

        let panel: SessionPanel | undefined;
        panel = new SessionPanel(deps.extensionUri, (kind, payload) => {
            if (kind === "closePanel") {
                panel?.hide();
                deps.focusChatInput();
                return;
            }
            this.handlePanelMessage(kind, payload);
        });
        this.panel = panel;

        this.actions = createSessionActions({
            pi: deps.pi,
            sessionStore: this.store,
            chatState: deps.chatState,
            postChat: deps.postChat,
            postPanel: (kind, payload) => this.panel.post(kind, payload),
            showPanel: () => deps.showPanel(),
            closePanelAfterAction: () => this.closeAfterAction(),
            replay: (sessionPath?: string) => this.replayService.replay(sessionPath),
            pushTitle: (overrideName?: string) => this.pushTitle(overrideName),
            setPendingSession: (p: string | null) => this.store.setPendingSession(p),
            clearCurrent: () => this.clearCurrent(),
            runtime: deps.runtime,
            applyPendingSession: () => this.applyPendingSession(),
            pruneEstimateCache: () => this.estimateCache.pruneMissing(),
        });

        this.handlePanelMessage = createSessionHost({ actions: this.actions });

        // 配置变化: scope / extraDirs → 重推列表(实时生效)
        this.settingsSub = vsSettings.onSomeSC(
            ["pi-bridge.sessions.scope", "pi-bridge.sessions.extraDirs"],
            () => {
                this.store.setExtraDirs(vsSettings.get("pi-bridge.sessions.extraDirs"));
                void this.actions.list();
            },
        );
    }

    dispose(): void {
        this.settingsSub();
        this.estimateCache.close();
    }

    /** 设置当前界面显示会话变化的回调（main 装配后调用） */
    setSessionDisplayedHandler(fn: (sessionPath: string | null) => void): void {
        this.displayedHandler = fn;
    }

    /** 取 pi 当前活跃会话文件（live 提案到达时用来绑定会话） */
    async resolveActiveSessionFile(): Promise<string | null> {
        if (!this.deps.pi.isStarted()) {
            return this.store.getPendingSession() ?? this.store.getRenderedFile();
        }
        try {
            const r = await this.deps.pi.send({ type: "get_state" });
            if (r.success && r.command === "get_state") {
                const file = r.data.sessionFile;
                if (typeof file === "string" && file) return file;
            }
        } catch (err) {
            log.warn(`取活跃会话文件失败: ${errText(err)}`);
        }
        return this.deps.pi.getStateSnapshot()?.sessionFile ?? this.store.getRenderedFile() ?? null;
    }

    // ═══════════════════════════════════════════════════════
    //  给 ChatHost / main 用
    // ═══════════════════════════════════════════════════════

    /** 面板本体(给 panel-switch 注册用) */
    show(): void {
        this.panel.show();
    }

    hide(): void {
        this.panel.hide();
    }

    isVisible(): boolean {
        return this.panel.isVisible();
    }

    /** 侧栏 [☰ 会话] → actions.open()(内部会 showPanel + 刷标题) */
    openSessions(): void {
        this.actions.open();
    }

    newSession(): Promise<void> {
        return this.actions.newSession();
    }

    rename(): Promise<void> {
        return this.actions.rename();
    }

    branch(opts: { isFork: boolean; userIndex?: number }): Promise<void> {
        return this.actions.branch(opts);
    }

    list(): Promise<void> {
        return this.actions.list();
    }

    /** sessionDir 改了 → 重设扫描根目录再刷新列表(设置面板保存后调) */
    async refreshRoot(): Promise<void> {
        this.store.setRoot(resolveSessionRoot(vsSettings.get("pi-bridge.launchArgs")));
        this.store.setExtraDirs(vsSettings.get("pi-bridge.sessions.extraDirs"));
        await this.actions.list();
    }

    /**
     * 发 prompt / steer / compact 之前: 让"待生效的会话参数"生效
     *   (点了会话列表只改参数, 不启动 pi; 真干活之前才切)
     */
    async applyPendingSession(): Promise<void> {
        const target = this.store.getPendingSession();
        if (!target) return;
        this.store.setPendingSession(null); // 先清(失败也不反复重试)

        try {
            const entries = await this.store.listEntries();
            const info = entries.find((x) => x.path === target);

            // ── 冷启动路径: pi 还没启动 ──
            //   直接把 --session 交给启动参数, 不要先起一个默认空会话再 switch_session
            //   (否则空会话的 session_start 注入会以"真事件"渲染进当前界面 → 假提示)
            if (!this.deps.pi.isStarted()) {
                if (!fs.existsSync(target)) {
                    log.warn(`会话参数生效失败: 文件不存在 ${compactHome(target)}`);
                    return;
                }
                if (info?.cwd && info.cwd !== this.deps.pi.getCwd()) {
                    log.info(`会话参数生效(冷启动跨目录): cwd ${this.deps.pi.getCwd()} → ${info.cwd}`);
                    this.deps.pi.setCwd(info.cwd);
                }
                this.deps.pi.setBootSession(target);
                this.store.setRenderedFile(target);
                log.info(`会话参数生效(冷启动 --session): ${compactHome(target)}`);
                return;
            }

            if (info?.cwd && info.cwd !== this.deps.pi.getCwd()) {
                log.info(`会话参数生效(跨目录): cwd ${this.deps.pi.getCwd()} → ${info.cwd}`);
                this.deps.pi.setCwd(info.cwd);
                await this.deps.runtime.duringReload(() => this.deps.pi.reload());
            }
            log.info(`会话参数生效: switch_session → ${compactHome(target)}`);
            await this.deps.pi.send({ type: "switch_session", sessionPath: target });
            this.store.setRenderedFile(target);
        } catch (err) {
            log.warn(`切换会话参数生效失败: ${errText(err)}`);
        }
    }

    /** 重放会话历史（由 SessionReplay 承担） */
    replay(sessionPath?: string): Promise<void> {
        return this.replayService.replay(sessionPath);
    }

    /** 压缩条目落盘后重建界面 */
    rebuildAfterCompaction(): Promise<void> {
        return this.replayService.rebuildAfterCompaction();
    }

    /** 历史渲染模式变化后重画当前会话 */
    reloadRenderedHistory(): Promise<void> {
        return this.replayService.reloadRenderedHistory();
    }

    /**
     * 顶栏会话名(overrideName !== undefined = 改名后直推)
     *
     * [跟谁走?] 界面"正在显示"的会话文件(renderedFile)优先:
     *   在会话面板点开另一个会话时,只是记下 pending 参数(pi 还停在旧会话甚至没启动)
     *   → 以前只看 pi 的 get_state 缓存 → 顶部显示旧会话名 / 不动(用户报的 bug)
     * [缓存里没名字?] 直接扫一次会话文件(流式, 不改冷启动规则), 顺手回写缓存
     */
    async pushTitle(overrideName?: string): Promise<void> {
        if (overrideName !== undefined) {
            this.deps.postChat("sessionTitle", overrideName);
            return;
        }
        let file = this.store.getRenderedFile() ?? this.deps.pi.getStateSnapshot()?.sessionFile ?? null;

        // 界面还没记到文件但 pi 已启动 → 问一次 get_state(刷新缓存, 不算冷启动)
        if (!file && this.deps.pi.isStarted()) {
            try {
                const r = await this.deps.pi.send({ type: "get_state" });
                if (r.success && r.command === "get_state") file = r.data.sessionFile ?? null;
            } catch (err) {
                log.warn(`取当前会话文件失败: ${errText(err)}`);
            }
        }
        if (!file) return; // 真不知道是哪个会话 → 不动标题

        let nm = await this.store.findName(file);
        if (!nm && fs.existsSync(file)) {
            const scanned = await scanSessionFile(file);
            nm = scanned.name;
            if (nm) this.store.updateFromFullRead(file, { name: nm, turns: scanned.turns, parent: scanned.parent });
        }
        this.deps.postChat("sessionTitle", nm || shortIdOf(file));
    }

    /** 界面回到"空会话"(新建 / 换 cwd): 清掉显示的会话文件与待生效参数 */
    clearCurrent(): void {
        this.store.setPendingSession(null);
        this.store.setRenderedFile(null);
        this.displayedHandler?.(null);
        // 未启动时挂的 --session 也要清掉(否则下一条普通消息会莫名回到旧会话)
        this.deps.pi.setBootSession(null);
        // 空会话 = 不再绑定某个预览会话; pi 没启动时显示默认模型(新会话的默认)
        this.deps.status.clearDisplayedSession();
        this.deps.postChat("sessionUsage", { usage: emptySessionUsage(), live: false });
        if (!this.deps.pi.isStarted()) this.deps.status.pushDefaults();
    }

    /** 推送/刷新顶部状态行的本会话累计用量（pi 活着问 get_session_stats，否则读当前会话文件） */
    async refreshUsage(live = false): Promise<void> {
        const seq = ++this.usageSeq;
        const displayed = this.store.getRenderedFile();
        const piFile = this.deps.pi.getStateSnapshot()?.sessionFile ?? null;
        const usePi = this.deps.pi.isStarted() && (!displayed || !piFile || displayed === piFile);
        if (usePi) {
            try {
                const r = await this.deps.pi.send({ type: "get_session_stats" });
                if (seq !== this.usageSeq) return;
                if (r.success && r.command === "get_session_stats") {
                    const d = r.data;
                    this.deps.postChat("sessionUsage", {
                        usage: {
                            input: d.tokens.input,
                            output: d.tokens.output,
                            cacheRead: d.tokens.cacheRead,
                            cacheWrite: d.tokens.cacheWrite,
                            totalTokens: d.tokens.total,
                            cost: d.cost,
                        },
                        live,
                    });
                    return;
                }
            } catch (err) {
                log.warn(`取会话累计用量失败, 回退读会话文件: ${errText(err)}`);
            }
        }
        if (displayed && fs.existsSync(displayed)) {
            const data = readSessionFile(displayed);
            if (seq !== this.usageSeq) return;
            this.deps.postChat("sessionUsage", { usage: data.usage, live });
            return;
        }
        if (seq === this.usageSeq) this.deps.postChat("sessionUsage", { usage: emptySessionUsage(), live });
    }

    /** 切换/新建会话后面板自动关(配置 pi-bridge.sessions.closeAfterAction) */
    private closeAfterAction(): void {
        if (!this.panel.isOpen()) return;
        if (!vsSettings.get("pi-bridge.sessions.closeAfterAction")) return;
        this.panel.hide();
        this.deps.focusChatInput();
    }
}

function errText(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}
