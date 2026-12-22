/**
 * session-actions.ts - 会话("绘画")领域的[动作](B36 )
 *
 * [包含什么]
 *   打开面板 / 刷新列表 / 新建 / 改名 / 切换 / 克隆 / 分叉 /
 *   删除 / 导出 / 导入 - 共 10 个动作
 *   另有 doBranch / doRemove / doExport / doImport 那几个实现细节一起搬来
 *
 * [为什么必须搬出来?]
 *   这些动作[不是聊天页专属]侧栏和会话面板都会触发:
 *     · 侧栏「＋ 新建」→ newSession      ┐
 *     · 会话面板「＋ 新建」→ newSession  ┘ 同一个动作
 *     · 侧栏标题点击 → renameSession     ┐
 *     · 面板右键 → 导出 / 导入 / 删除     ┘
 *   ⇒ 两边都要落到[同一份实现]否则就是两套逻辑
 *   (B36 之前是靠"面板把消息转交给聊天页那个大函数"凑合的
 *     隐式 现在已经显式成 actions )
 *
 * [依赖注入说明]
 *   pi / sessionStore / chatState 是"共享的宿主能力"由 main.ts 传入
 *   replay / pushTitle / currentFile 是"别处也要用的函数"也由 main.ts 传入
 *     (它们没搬进来的原因就是[别人也要用]搬了反而要再导回去 )
 */
import * as vscode from "vscode";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { PiClient } from "../../pi/client.js";
import type { SessionStore } from "../../pi/session-store.js";
import { deleteSessionFile } from "../../pi/session-files.js";
import { createSessionTransfer } from "./transfer.js";
import { createSessionRemove } from "./remove.js";
import type { ChatState } from "../chat/state.js";
import type { AgentRuntime } from "../../runtime/agent-runtime.js";
import { createVSLogger } from "../../logger.js";
import { toErrorMessage } from "../../utils/fmt-err.js";
import { compactHome } from "../../utils/paths.js";
import { vsSettings } from "../../vs-settings.js";

const log = createVSLogger("session-actions")


export interface SessionActionsDeps {
    /** pi 子进程客户端(启动 / 切换 / 分叉都靠它 )*/
    pi: PiClient;
    /** 会话存储(扫目录 / 名字缓存 / 删文件 )*/
    sessionStore: SessionStore;
    /** 权威聊天状态(reset / clearNotices / snapshot )*/
    chatState: ChatState;
    /** 推给聊天页(chatView.post )*/
    postChat: (kind: string, payload?: unknown) => void;
    /** 推给会话面板(sessionPanel.post )*/
    postPanel: (kind: string, payload: unknown) => void;
    /** 打开 / 切到会话面板(走三面板互斥协调器 )*/
    showPanel: () => void;
    /** B35:切换 / 新建会话后关面板(配置 pi-bridge.sessions.closeAfterAction )*/
    closePanelAfterAction: () => void;
    /**
     * 重放历史消息(main.ts 的 replaySessionMessages reloadPi 也要用 )
     * B42:可传会话文件路径 ⇒ 走[读文件]而不是问 pi(零子进程 更快)
     */
    replay: (sessionPath?: string) => Promise<void>;
    /** 推顶栏会话名(pushCurrentSessionTitle 改名 / 启动探针都要用 )*/
    pushTitle: (overrideName?: string) => Promise<void>;
    /** 回到空会话(新建): 清掉"界面正在显示哪个文件"与待生效参数 */
    clearCurrent: () => void;
    /** 活跃作业仲裁(统一中断闸门) */
    runtime: AgentRuntime;
    /** 让"预览中的待生效会话"先作用到 pi(冷启动 --session / 已启动 switch_session) */
    applyPendingSession: () => Promise<void>;
    /** 刷新时顺带清理估算缓存里已删除的会话（可选，失败不影响列表） */
    pruneEstimateCache?: () => void;
    /**
     * B46:改"待生效的会话参数"(纯变量 不碰 pi )
     *
     * [为什么是参数而不是动作]
     *   切换会话[只是改一个值]跟 cwd 同类
     *   它在该生效的时候才生效 - 也就是[用户真的发 prompt 时]
     *   ⇒ 所以点击会话列表 = 改这个变量 + 读文件渲染(零进程 )
     */
    setPendingSession: (sessionPath: string | null) => void;
}

export interface SessionActions {
    /** 打开 / 切到会话面板(侧栏 ☰ · 命令入口 顺带刷一下顶栏名字 )*/
    open(): void;
    /** 重扫文件名 + 补名字 / 标异常 → 推列表(用户点「⟳ 刷新」)*/
    refresh(): Promise<void>;
    /** 只推列表(scope 过滤在这里做 配置变化 / 面板就绪都用它 )*/
    list(): Promise<void>;
    /** 新建(伪新建 发第一条消息才落盘 )*/
    newSession(): Promise<void>;
    /** 给[当前]会话改名(弹原生输入框 )*/
    rename(): Promise<void>;
    /** 切到某个会话文件(同 cwd 直接切 跨 cwd 先重载 )*/
    switchTo(sessionPath: string): Promise<void>;
    /** 克隆 / 分叉(fork 要用户消息的锚点下标 )*/
    branch(opts: { isFork: boolean; userIndex?: number }): Promise<void>;
    /** 删除会话文件(先 trash 回落 unlink 二次确认 )*/
    remove(sessionPath: string, name?: string): Promise<void>;
    /** 批量删除选中会话（一次确认） */
    removeMany(paths: string[]): Promise<void>;
    /** 导出(jsonl 任意会话 html 只限当前会话 )*/
    exportOne(sessionPath: string, name?: string): Promise<void>;
    /** 批量导出选中会话（JSONL 到目录） */
    exportMany(paths: string[]): Promise<void>;
    /** 导入外部 .jsonl(校验后放进当前 cwd 的会话目录 )*/
    importOne(): Promise<void>;
}

/** 造一份会话动作集(闭包持有 deps )*/
export function createSessionActions(deps: SessionActionsDeps): SessionActions {
    const { pi, sessionStore, chatState } = deps;

    const open = (): void => {
        deps.showPanel();
        // 顺便刷新[顶栏的会话名](原来在 listSessions 里做 )
        void deps.pushTitle();
    };

    /**
     * 推[会话列表]给面板(scope 过滤在这里做 )
     *
     * [为什么要有 scope?](pi-bridge.sessions.scope )
     *   "current" = 只看当前 cwd 的会话(受限模式 )
     *   "all"     = 所有 cwd(面板按 cwd 分组显示 )
     * 它是"前端显示范围"→ 应该[实时生效]不是等重开面板
     *   (所以配置一变就再调一次 list() )
     */
    const list = async (): Promise<void> => {
        const all = await sessionStore.listEntries();
        const scope = vsSettings.get("pi-bridge.sessions.scope")
        const cur = pi.getCwd();
        const filtered = scope === "current" ? all.filter((s) => s.cwd === cur || !s.cwd) : all;
        log.info(
            `会话列表:scope=${scope} → ${filtered.length}/${all.length} 条` +
            (scope === "current" ? `(当前 cwd=${cur})` : ""),
        );
        // B42 诊断:scope=current 却筛空了 ⇒ 十有八九是"当前 cwd 与会话记录的 cwd 对不上"
        //   ⇒ 把两边都打出来(含不可见字符的 JSON 形式)一眼就能看出差在哪
        if (scope === "current" && all.length > 0 && filtered.length === 0) {
            const dist = new Map<string, number>();
            for (const s of all) dist.set(s.cwd || "(空)", (dist.get(s.cwd || "(空)") ?? 0) + 1);
            log.warn(
                `当前 cwd 一个会话都匹配不上.\n` +
                `   当前 cwd = ${JSON.stringify(cur)}\n` +
                `   会话里的 cwd 分布 = ${JSON.stringify([...dist.entries()].slice(0, 12))}`,
            );
        }
        // B43:空列表要[说清是哪种空](用户点出的:分不清"没有"和"找不到")
        //   ① 目录里真没有会话     ② scope=current 把全部过滤掉了
        let emptyHint: string | undefined;
        if (filtered.length === 0) {
            if (all.length === 0) {
                emptyHint = `会话目录里没有会话:${sessionStore.describeRoots()}`;
            } else if (scope === "current") {
                emptyHint =
                    `当前范围是「仅当前目录」这个目录下没有会话.\n` +
                    `(共 ${all.length} 个会话在其它目录 可在设置里把 pi-bridge.sessions.scope 改成 all)`;
            }
        }
        // B35:推给[独立面板]不再走侧栏
        //   连 currentCwd 一起给 面板要用它把当前分组排最前 + 标「当前」
        deps.postPanel("sessionList", { list: filtered, currentCwd: cur, emptyHint });
    };

    /** 刷新会话信息(第二级 IO:读文件补名字 / 标异常 )*/
    const refresh = async (): Promise<void> => {
        const stat = await sessionStore.refresh();
        try {
            deps.pruneEstimateCache?.();
        } catch (err) {
            log.warn(`估算缓存清理失败(忽略):${err instanceof Error ? err.message : String(err)}`);
        }
        void list();
        log.info(`会话刷新完成:${stat.total} 个(${stat.named} 有名字 / ${stat.broken} 异常)`);
    };

    /**
     * 新建会话(点 ＋)
     *
     * [这是"伪新建"](实测确认 用户点出来的)
     *   pi 的行为:new_session 只是换一个[预定路径]
     *   文件[不在磁盘上创建]- 真正发第一句话才落盘
     *   → 所以我们[不刷新会话列表](文件还没建,列表里本来就不该有 )
     *     它会在你发第一句话之后,下次刷新时才出现
     */
    /** 执行“进入空会话”核心逻辑；返回是否成功进入 */
    const enterEmptyCore = async (): Promise<boolean> => {
        try {
            // pi 没启动: 新建 = 清空预览/归属即可(启动时本来就是新会话)
            //   不拉起 pi → 也避免空会话 session_start 注入被清掉/错位
            if (!pi.isStarted()) {
                deps.clearCurrent();
                chatState.reset();
                chatState.clearNotices();
                deps.postChat("noticesCleared", true);
                deps.postChat("snapshot", chatState.snapshot());
                void deps.pushTitle("");
                log.info("新建会话完成(pi 未启动, 保持懒启动)");
                return true;
            }

            const r = (await pi.send({ type: "new_session" })) as {
                success?: boolean;
                error?: string;
                data?: { cancelled?: boolean };
            };
            log.info(
                `新建会话:success=${r.success} cancelled=${r.data?.cancelled}` +
                    (r.error ? ` error=${r.error}` : ""),
            );
            if (!r.success || r.data?.cancelled) {
                void vscode.window.showErrorMessage(`新建会话未成功:${r.error ?? "已取消"}`);
                return false;
            }

            // 新会话 = 界面不再对应旧文件, 之前点开但未生效的会话参数也作废
            deps.clearCurrent();
            // 清空旧界面 + 从 pi 当前上下文重放(新会话可能已有扩展在
            //   session_start 注入的 custom_message → 不能直接清空丢掉)
            chatState.reset();
            chatState.clearNotices();
            await deps.replay();
            deps.postChat("noticesCleared", true);
            deps.postChat("snapshot", chatState.snapshot());
            // 标题更新:新会话还没名字
            void deps.pushTitle("");
            log.info("新建会话完成(文件将在首条消息时创建 )");
            return true;
        } catch (err) {
            log.error(`新建会话失败: ${toErrorMessage(err)}`);
            void vscode.window.showErrorMessage(`新建会话失败:${toErrorMessage(err)}`);
            return false;
        }
    };

    const newSession = async (): Promise<void> => {
        await deps.runtime.guard("newSession", async () => {
            // B35:绘画面板「点了就关」
            deps.closePanelAfterAction();
            await enterEmptyCore();
        });
    };

    /** 删除当前会话前用的“先进入空会话”；返回是否成功（失败则不要继续删） */
    const enterEmptySession = async (): Promise<boolean> => {
        const outcome = await deps.runtime.guard("newSession", enterEmptyCore);
        return outcome.status === "done" && outcome.value === true;
    };

    /** 给[当前会话]改名(点按钮行中间的标题区 )*/
    const rename = async (): Promise<void> => {
        try {
            await deps.applyPendingSession();
            const st = (await pi.send({ type: "get_state" })) as {
                data?: { sessionFile?: unknown };
            };
            const file = st?.data?.sessionFile;
            if (typeof file !== "string" || !file) {
                throw new Error("拿不到当前会话文件(pi 还没启动?)");
            }
            const old = await sessionStore.findName(file);
            const name = await vscode.window.showInputBox({
                title: "修改会话名",
                prompt: "给这个会话起个名字(留空或取消 = 不改)",
                value: old ?? "",
            });
            if (name === undefined) return; // 取消
            const trimmed = name.trim();
            if (!trimmed) return; // 空 → 不改

            await pi.send({ type: "set_session_name", name: trimmed });

            // 只更新缓存(不重读文件 用户定的 )
            await sessionStore.setName(file, trimmed);
            // B35:统一走 list (它会推给独立面板 )
            void list();
            void deps.pushTitle(trimmed);
            log.info(`会话已改名:${trimmed}`);
        } catch (err) {
            log.error(`改名失败: ${toErrorMessage(err)}`);
            void vscode.window.showErrorMessage(`改名失败:${toErrorMessage(err)}`);
        }
    };

    /**
     * 切换会话
     *
     * [交互约定(用户定的 )]
     *   · 同 cwd → 直接 switch_session(不重载 )
     *   · 跨 cwd → 先改 cwd + reload,再 switch_session
     *     (cwd 是启动参数 → 必须重启子进程才能变 )
     */
    const switchTo = async (sessionPath: string): Promise<void> => {
        const entries = await sessionStore.listEntries();
        const info = entries.find((s) => s.path === sessionPath);
        if (!info) {
            void vscode.window.showErrorMessage("找不到该会话文件");
            return;
        }
        if (info.broken) {
            void vscode.window.showErrorMessage(`该会话文件有问题:${info.broken}`);
            return;
        }

        await deps.runtime.guard("switchSession", async () => {
            // B35:绘画面板「点了就关」(同 newSession )
            deps.closePanelAfterAction();
            try {
                // B46:切换会话 = [只改一个参数]完全不碰 pi
                //   参数记下来 ⇒ 在[发 prompt 的那一刻]才生效(懒启动)
                deps.setPendingSession(sessionPath);

                log.info(`预览会话(改参数 不启动 pi):${sessionPath}`);
                // 清空当前界面 + 读文件重放该会话历史(零子进程 )
                chatState.reset();
                await deps.replay(sessionPath);
                // 通知跟着会话走:切了会话就是另一个上下文了
                chatState.clearNotices();
                // 显示目标会话的 cwd 不是 pi 现在的(此刻 pi 还没切过去)
                const shownCwd = info.cwd ?? pi.getCwd();
                deps.postChat("cwd", { path: shownCwd, short: compactHome(shownCwd) });
                deps.postChat("noticesCleared", true);
                deps.postChat("snapshot", chatState.snapshot());
                // B35:会话列表走独立面板
                void list();
                // 标题也要更新
                void deps.pushTitle();
                void vscode.window.showInformationMessage(
                    `已切换到会话 ${info.name ?? info.id.slice(0, 8)}`,
                );
            } catch (err) {
                log.error(`切换会话失败: ${toErrorMessage(err)}`);
                void vscode.window.showErrorMessage(`切换会话失败:${toErrorMessage(err)}`);
            }
        });
    };

    /**
     * 克隆 / 分叉(B19)- 都是本地处理(不走 formatMap )
     *
     * [为什么要在宿主侧做而不是前端直接发?]
     *   ① 分叉需要[先取 get_fork_messages]拿到 entryId
     *      → 前端不知道 entryId (get_messages 不返回 id 实测确认 )
     *   ② 切完会话要[重放历史 + 刷新列表 + 改标题]这些都是宿主能力
     */
    const branch = async (opts: { isFork: boolean; userIndex?: number }): Promise<void> => {
        const label = opts.isFork ? "分叉" : "克隆";
        await deps.runtime.guard("branch", async () => {
            try {
                // 分叉/克隆作用在"当前显示的会话"上 → 先让预览会话生效
                await deps.applyPendingSession();
                const cmd: Record<string, unknown> = { type: opts.isFork ? "fork" : "clone" };
                if (opts.isFork) {
                    const fm = (await pi.send({ type: "get_fork_messages" })) as {
                        data?: { messages?: { entryId: string; text: string }[] };
                    };
                    const msgs = fm?.data?.messages ?? [];
                    const target = msgs[opts.userIndex ?? -1];
                    if (!target) {
                        log.warn(
                            `分叉失败:没有下标为 ${opts.userIndex} 的用户消息(共 ${msgs.length} 条)`,
                        );
                        void vscode.window.showWarningMessage("分叉失败:找不到对应的分界点");
                        return;
                    }
                    log.info(`分叉锚点 [${opts.userIndex}]:${target.text.slice(0, 40)}`);
                    cmd.entryId = target.entryId;
                }

                const res = (await pi.send(cmd as never)) as {
                    success?: boolean;
                    data?: { cancelled?: boolean };
                    error?: string;
                };
                if (res?.success === false) throw new Error(res.error ?? "未知错误");
                if (res?.data?.cancelled) {
                    log.info(`${label}被取消`);
                    return;
                }

                // 切到了新会话(自动的 )→ 和 switchTo 一样收尾
                chatState.reset();
                await deps.replay();
                chatState.clearNotices();
                deps.postChat("cwd", { path: pi.getCwd(), short: compactHome(pi.getCwd()) });
                deps.postChat("noticesCleared", true);
                deps.postChat("snapshot", chatState.snapshot());
                // 列表要重扫:新文件刚生成
                await list();
                void deps.pushTitle();
                log.info(`${label}完成`);
                void vscode.window.showInformationMessage(`已${label}为新会话`);
            } catch (err) {
                log.error(`${label}失败: ${toErrorMessage(err)}`);
                void vscode.window.showErrorMessage(`${label}失败:${toErrorMessage(err)}`);
            }
        });
    };

    const { removeOne: remove, removeMany } = createSessionRemove({
        pi,
        list,
        getCurrentSession: async () => {
            const shown = sessionStore.getRenderedFile();
            if (shown) return shown;
            if (!pi.isStarted()) return null;
            try {
                const st = (await pi.send({ type: "get_state" })) as {
                    data?: { sessionFile?: unknown };
                };
                const cur = st?.data?.sessionFile;
                return typeof cur === "string" && cur ? cur : null;
            } catch {
                return null;
            }
        },
        enterEmptySession,
    });
    const { exportOne, exportMany, importOne } = createSessionTransfer({ pi, list });

    return {
        open,
        refresh,
        list,
        newSession,
        rename,
        switchTo,
        branch,
        remove,
        removeMany,
        exportOne,
        exportMany,
        importOne,
    };
}
