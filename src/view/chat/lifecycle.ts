/**
 * chat/lifecycle - pi 重载与工作目录切换（都经过 runtime 闸门）
 */
import * as vscode from "vscode";
import * as fs from "node:fs";
import * as path from "node:path";
import type { PiClient } from "../../pi/client.js";
import type { ChatState } from "./state.js";
import type { ChatStatus } from "./status.js";
import type { SessionController } from "../session/controller.js";
import type { AgentRuntime } from "../../runtime/agent-runtime.js";
import { getModelContextWindowsObject, getModelPricesObject } from "../../pi/model-limits.js";
import { compactHome, expandHome } from "../../utils/paths.js";
import { createVSLogger } from "../../logger.js";
import type { ChatPost } from "./chat-post.js";

const log = createVSLogger("chat-lifecycle");

export interface ChatLifecycleDeps {
    pi: PiClient;
    post: ChatPost;
    chatState: ChatState;
    status: ChatStatus;
    sessions: SessionController;
    runtime: AgentRuntime;
}

export class ChatLifecycle {
    constructor(private readonly deps: ChatLifecycleDeps) {}

    /**
     * 重载 pi(应用最新启动参数)
     *   重载前是哪个会话, 重载后还得是它 → 重启完成后 switch_session 切回 + 重放历史
     */
    async reloadPi(): Promise<void> {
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
        const prev = this.deps.pi.getStateSnapshot()?.sessionFile ?? null;

        await this.deps.pi.reload();

        this.deps.chatState.reset();
        this.deps.chatState.clearNotices();
        this.deps.chatState.clearStatuses();
        this.deps.post("noticesCleared", undefined);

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
        this.deps.post("modelLimits", getModelContextWindowsObject());
        this.deps.post("modelPrices", getModelPricesObject());
        this.deps.post("snapshot", this.deps.chatState.snapshot());
        void this.deps.sessions.list();
        void this.deps.sessions.pushTitle();
        log.info("重启流程结束");
    }

    /** 改工作目录(cwd 是启动参数 → 改了只能重启 pi; 新目录 = 新会话) */
    async changeCwd(): Promise<void> {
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
        if (!next) return;

        const abs = expandHome(next.trim());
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
                    await this.deps.pi.reload();
                    this.deps.sessions.clearCurrent();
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
