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

import { SessionStore } from "../../pi/session-store.js";
import { SessionPanel } from "./index.js";
import { createSessionActions, type SessionActions } from "./actions.js";
import { createSessionHost } from "./host.js";
import type { PiClient } from "../../pi/client.js";
import type { ChatState } from "../chat/state.js";
import { messagesToPatches, type ReplayMessage } from "../../bridge/replay.js";
import { readSessionFile } from "../../bridge/session-file.js";
import { resolveSessionRoot } from "../../pi/settings.js";
import { shortIdOf } from "../../pi/session-scan.js";
import { compactHome } from "../../utils/paths.js";
import { vsSettings } from "../../vs-settings.js";
import { createVSLogger } from "../../logger.js";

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
}

export class SessionController implements vscode.Disposable {
    private readonly store: SessionStore;
    private readonly panel: SessionPanel;
    private readonly actions: SessionActions;
    /** 面板消息处理器(actions 建好之后才赋值 → 用可变字段) */
    private handlePanelMessage: (kind: string, payload?: unknown) => void = () => {};
    private readonly settingsSub: () => void;

    constructor(private readonly deps: SessionControllerDeps) {
        this.store = new SessionStore(deps.context);
        this.store.setRoot(resolveSessionRoot(vsSettings.get("pi-bridge.launchArgs")));
        this.store.setExtraDirs(vsSettings.get("pi-bridge.sessions.extraDirs"));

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
            // 完整历史面板是 ⑧, 还没接 → 明确提示, 不静默
            showFullHistory: (sessionPath: string) => {
                log.warn(`完整历史面板尚未接入(⑧): ${compactHome(sessionPath)}`);
                void vscode.window.showInformationMessage("完整历史面板还没接(见 docs/PORTING.md ⑧)");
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
            if (info?.cwd && info.cwd !== this.deps.pi.getCwd()) {
                log.info(`会话参数生效(跨目录): cwd ${this.deps.pi.getCwd()} → ${info.cwd}`);
                this.deps.pi.setCwd(info.cwd);
                await this.deps.pi.reload();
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

        if (sessionPath) this.store.setRenderedFile(sessionPath);

        // ── ① 有路径 → 直接读文件 ──
        if (sessionPath && fs.existsSync(sessionPath)) {
            const data = readSessionFile(sessionPath);
            messages = data.messages;
            this.rememberFullRead(sessionPath, data.live.name, messages);
            log.info(`重放历史(读文件): ${messages.length} 条 [${compactHome(sessionPath)}]`);
        }

        // ── ② 不知道路径 → 用 pi 状态缓存里的 sessionFile ──
        //    ⚠️ 不在这里发 get_state: send 会惰启动 pi, 而 replay 是纯渲染,
        //       绝不能成为启动器(冷启动只能由用户动作触发)
        if (messages === null) {
            const file = this.deps.pi.getStateSnapshot()?.sessionFile;
            if (file && fs.existsSync(file)) {
                const data = readSessionFile(file);
                messages = data.messages;
                this.rememberFullRead(file, data.live.name, messages);
                this.store.setRenderedFile(file);
                log.info(`重放历史(读文件): ${messages.length} 条 [${compactHome(file)}]`);
            }
        }

        if (!messages || messages.length === 0) {
            log.debug("会话没有历史消息");
            return;
        }
        // 走 ChatState.apply: 与实时流同一条渲染路径
        for (const patch of messagesToPatches(messages)) this.deps.chatState.apply(patch);
    }

    /** 打开会话顺手回写名字/轮次缓存(越用越准, 省一次点刷新) */
    private rememberFullRead(file: string, name: string | undefined, messages: ReplayMessage[]): void {
        let turns = 0;
        for (const m of messages) if (m.role === "user") turns++;
        this.store.updateFromFullRead(file, { name, turns });
    }

    /** 顶栏会话名(overrideName !== undefined = 改名后直推) */
    async pushTitle(overrideName?: string): Promise<void> {
        if (overrideName !== undefined) {
            this.deps.postChat("sessionTitle", overrideName);
            return;
        }
        const st = this.deps.pi.getStateSnapshot();
        if (!st) return; // pi 未启动 → 不动标题(等启动后的握手)
        const file = st.sessionFile;
        if (typeof file === "string" && file) {
            const nm = await this.store.findName(file);
            this.deps.postChat("sessionTitle", nm || shortIdOf(file));
        } else {
            this.deps.postChat("sessionTitle", "");
        }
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
