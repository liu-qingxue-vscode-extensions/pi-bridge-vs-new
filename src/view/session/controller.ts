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
import { messagesToPatches, type ReplayMessage } from "../../bridge/replay.js";
import { computeReplayEstimates } from "../../bridge/replay-estimate.js";
import { EstimateStore } from "../../bridge/estimate-store.js";
import { emptySessionUsage, readSessionFile } from "../../bridge/session-file.js";
import { bashCallsOfMessages, pushCmdSummaries } from "../../bridge/cmd-summary.js";
import { resolveSessionRoot } from "../../pi/settings.js";
import { getModelPrices } from "../../pi/model-limits.js";
import { scanSessionFile, shortIdOf } from "../../pi/session-scan.js";
import { compactHome } from "../../utils/paths.js";
import { vsSettings } from "../../vs-settings.js";
import { createVSLogger } from "../../logger.js";
import type { AgentRuntime } from "../../runtime/agent-runtime.js";
import type { ChatStatus } from "../chat/status.js";

const log = createVSLogger("session-controller");

export interface SessionControllerDeps {
    extensionUri: vscode.Uri;
    context: vscode.ExtensionContext;
    pi: PiClient;
    chatState: ChatState;
    postChat: (kind: string, payload?: unknown) => void;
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
    /** token 估算的 SQLite 缓存（失败时为 null，纯内存估算照常） */
    private readonly estimateStore: EstimateStore | null;
    /** 面板消息处理器(actions 建好之后才赋值 → 用可变字段) */
    private handlePanelMessage: (kind: string, payload?: unknown) => void = () => {};
    private readonly settingsSub: () => void;
    /** 累计用量刷新序号（异步回执乱序时只认最新一次） */
    private usageSeq = 0;

    constructor(private readonly deps: SessionControllerDeps) {
        this.store = new SessionStore(deps.context);
        this.store.setRoot(resolveSessionRoot(vsSettings.get("pi-bridge.launchArgs")));
        this.store.setExtraDirs(vsSettings.get("pi-bridge.sessions.extraDirs"));

        try {
            const dbPath = path.join(deps.context.globalStorageUri.fsPath, "token-estimates.sqlite");
            this.estimateStore = new EstimateStore(dbPath);
            const removed = this.estimateStore.pruneMissing();
            if (removed > 0) log.info(`估算缓存启动清理:${removed} 个已删除会话`);
        } catch (err) {
            log.warn(`估算缓存不可用(改用无缓存):${err instanceof Error ? err.message : String(err)}`);
            this.estimateStore = null;
        }

        this.panel = new SessionPanel(deps.extensionUri, (kind, payload) => {
            this.handlePanelMessage(kind, payload);
        });

        this.actions = createSessionActions({
            pi: deps.pi,
            sessionStore: this.store,
            chatState: deps.chatState,
            postChat: (kind, payload) => deps.postChat(kind, payload),
            postPanel: (kind, payload) => this.panel.post(kind, payload),
            showPanel: () => deps.showPanel(),
            closePanelAfterAction: () => this.closeAfterAction(),
            replay: (sessionPath?: string) => this.replay(sessionPath),
            pushTitle: (overrideName?: string) => this.pushTitle(overrideName),
            setPendingSession: (p: string | null) => this.store.setPendingSession(p),
            clearCurrent: () => this.clearCurrent(),
            runtime: deps.runtime,
            applyPendingSession: () => this.applyPendingSession(),
            pruneEstimateCache: () => {
                if (!this.estimateStore) return;
                const removed = this.estimateStore.pruneMissing();
                if (removed > 0) log.info(`估算缓存清理完成:${removed} 个已删除会话`);
            },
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
        try {
            this.estimateStore?.close();
        } catch {
            /* ignore */
        }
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

    /**
     * 重放会话历史
     *   · 有路径且文件存在 → 直接读文件(零子进程, 也最完整: 压缩结构只有文件里有)
     *   · 无路径 → 用 pi 状态缓存里的 sessionFile(没有才问一次 get_state)
     */
    async replay(sessionPath?: string): Promise<void> {
        let messages: ReplayMessage[] | null = null;
        let cachePath: string | null = sessionPath ?? null;

        if (sessionPath) this.store.setRenderedFile(sessionPath);

        // ── ① 有路径 → 直接读文件 ──
        if (sessionPath && fs.existsSync(sessionPath)) {
            const data = readSessionFile(sessionPath, { raw: this.fullHistory() });
            messages = data.messages;
            this.deps.status.showSessionLive(data.live, sessionPath);
            this.deps.postChat("sessionUsage", data.usage);
            this.rememberFullRead(sessionPath, data.live.name, messages);
            log.info(`重放历史(读文件): ${messages.length} 条 [${compactHome(sessionPath)}]`);
        }

        // ── ② 不知道路径 → 用 pi 状态缓存里的 sessionFile ──
        //    ⚠️ 只在 pi [已启动]时问 get_state(刷新缓存; 如 clone/fork 刚切了新会话)
        //       绝不能成为冷启动器(冷启动只能由用户动作触发)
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
                const data = readSessionFile(file, { raw: this.fullHistory() });
                messages = data.messages;
                this.deps.status.showSessionLive(data.live, file);
                this.deps.postChat("sessionUsage", data.usage);
                this.rememberFullRead(file, data.live.name, messages);
                this.store.setRenderedFile(file);
                log.info(`重放历史(读文件): ${messages.length} 条 [${compactHome(file)}]`);
            }
        }

        // ── ③ 文件没落地(如极新的会话) → 问 pi 要当前上下文(仅已启动时) ──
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

        if (!messages || messages.length === 0) {
            log.debug("会话没有历史消息");
            this.deps.postChat("sessionUsage", emptySessionUsage());
            return;
        }
        // 历史重放的块级 token 估算（读 SQLite 缓存 / 补算缺失块）
        const estimates = computeReplayEstimates(messages, {
            sessionPath: cachePath,
            store: this.estimateStore,
            prices: getModelPrices(),
        });
        // 走 ChatState.applySilent: 与实时流同一条状态规则, 但不逐条广播 patch
        //   (调用方随后会推 snapshot 全量; 不静默的话同一批历史会被渲染两遍)
        for (const patch of messagesToPatches(messages, estimates)) this.deps.chatState.applySilent(patch);
        // 历史里的 bash 调用 → 命令摘要(前端 cmdCache 靠它显示摘要行)
        void pushCmdSummaries(bashCallsOfMessages(messages), this.deps.postChat);
    }

    /**
     * 压缩条目落盘(entry_appended compaction) ⇒ 重建会话界面
     *
     * [为什么必须重建]
     *   压缩把"此刻之前的一切"变成了摘要(pi 的上下文里旧消息已经没了)
     *   界面还停在压缩前的样子 → 与 pi 的实际上下文脱节
     *   重建后只剩: 最前一个压缩摘要气泡 + 保留段消息
     *
     * [零子进程] 优先用 renderedFile; 不知道路径且 pi 已启动时问一次 get_state
     *   (此时 pi 必然已启动 —— 压缩事件就是它发的, 不算冷启动)
     */
    async rebuildAfterCompaction(): Promise<void> {
        let file = this.store.getRenderedFile() ?? this.deps.pi.getStateSnapshot()?.sessionFile ?? null;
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
        this.store.setRenderedFile(file);
        log.info(`压缩落盘 ⇒ 重建会话界面: ${compactHome(file)}`);
        this.deps.chatState.reset();
        await this.replay(file);
        this.deps.chatState.clearNotices();
        this.deps.postChat("noticesCleared", true);
        this.deps.postChat("snapshot", this.deps.chatState.snapshot());
    }

    /** 当前历史渲染模式(完整历史 or 压缩后上下文) */
    private fullHistory(): boolean {
        return vsSettings.get("pi-bridge.sessions.showFullHistory");
    }

    /**
     * 配置开关切换了("渲染完整历史" on/off) → 按新模式重画界面
     *   不动通知/不碰 pi; 只针对界面正在显示的会话文件(renderedFile)
     */
    async reloadRenderedHistory(): Promise<void> {
        const file = this.store.getRenderedFile();
        if (!file || !fs.existsSync(file)) {
            log.info("历史渲染模式变化: 当前没有可重放的会话文件, 跳过");
            return;
        }
        log.info(
            `历史渲染模式变化 → 重新重放(${this.fullHistory() ? "完整历史" : "压缩后上下文"}): ` +
                compactHome(file),
        );
        this.deps.chatState.reset();
        await this.replay(file);
        this.deps.postChat("snapshot", this.deps.chatState.snapshot());
    }

    /** 打开会话顺手回写名字/轮次缓存(越用越准, 省一次点刷新) */
    private rememberFullRead(file: string, name: string | undefined, messages: ReplayMessage[]): void {
        let turns = 0;
        for (const m of messages) if (m.role === "user") turns++;
        this.store.updateFromFullRead(file, { name, turns });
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
        // 未启动时挂的 --session 也要清掉(否则下一条普通消息会莫名回到旧会话)
        this.deps.pi.setBootSession(null);
        // 空会话 = 不再绑定某个预览会话; pi 没启动时显示默认模型(新会话的默认)
        this.deps.status.clearDisplayedSession();
        this.deps.postChat("sessionUsage", emptySessionUsage());
        if (!this.deps.pi.isStarted()) this.deps.status.pushDefaults();
    }

    /** 推送/刷新顶部状态行的本会话累计用量（pi 活着问 get_session_stats，否则读当前会话文件） */
    async refreshUsage(): Promise<void> {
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
                        input: d.tokens.input,
                        output: d.tokens.output,
                        cacheRead: d.tokens.cacheRead,
                        cacheWrite: d.tokens.cacheWrite,
                        totalTokens: d.tokens.total,
                        cost: d.cost,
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
            this.deps.postChat("sessionUsage", data.usage);
            return;
        }
        if (seq === this.usageSeq) this.deps.postChat("sessionUsage", emptySessionUsage());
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
