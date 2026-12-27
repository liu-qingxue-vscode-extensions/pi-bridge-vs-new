/**
 * apply.ts - [宿主消息分发]:收到扩展宿主推来的消息 → 调用对应渲染
 *
 * [它收到什么?](全部来自 src/view/chat-view.ts 的 post())
 *   styleVars   设置 → CSS 变量(含折叠/居中开关)
 *   modelLimits 模型 → contextWindow(电池分母)
 *   cwd         工作目录(极简栏)
 *   agentState  working / idle(按钮形态 + 占位三点)
 *   snapshot    全量重放(webview 重建 / 视图重开)载荷 { bubbles, notices }
 *   patch       增量渲染指令(ChatPatch)
 *   toggleNotices / noticesCleared  通知板相关的宿主指令
 *
 * [为什么单独一个文件?]
 *   这是"唯一的入口分发点",集中后各渲染模块不需要知道消息协议
 */
import { inputEl, messagesEl } from "./dom.js";
import { ui } from "./state.js";
import { createLogger } from "../log.js";
import { createBubble, refreshForkButtons, removePending, showPending } from "./bubbles.js";
import { clearQueueing, setQueue } from "./inserting.js";
import { appendSegment, endSegment } from "./segments.js";
import { setHighlightTheme } from "./markdown.js";
import { markThinkDone } from "./thinking.js";
// B39:fillToolBubble = 工具气泡的[唯一]填充入口(实时流 / snapshot 都走它)
import { appendToolArgsRaw, createToolBubble, fillToolBubble, showToolArgsPending, showToolArgsRaw } from "./tool/index.js";
import { createCompactionBubbleSnapshot, fillCompactionBubble } from "./compact-bubble.js";
import { createCustomBubble } from "./custom-bubble.js";
import { createSystemBubble } from "./system-bubble.js";
import type { CompactionData } from "./compact-bubble.js";
import { appendStopNote, showRetryNotice } from "./notices.js";
// 提案卡片(AI 要改代码 ⇒ 先让用户审 不是消息气泡 )
import { renderProposalList } from "./proposal-panel.js";
import { showCompactionEnd, showCompactionStart } from "./compact.js";
import { refreshModelPriceTitle, setModelInfo, showModelPicker, showThinkingPicker } from "./model-picker.js";
import { showInteractionHint } from "./ui-request.js";
import { setCommands } from "./slash-menu.js";
import { refreshStatusBar, updatePiState, updateSessionUsage, updateStatusBar } from "./topbar.js";
import { appendNotice, clearNotices, removeNotice, renderNotices, resetNotices, setExpanded, setNoticePanelHeights } from "./noticeboard.js";
import { applyStyleVars, autoGrow, setAgentState, setPromptGate, showCwd, syncPadding } from "./input.js";
import { setSessionTitle } from "./sessions.js";
// B32:自由按钮容器
import { setRailCommands } from "./cmdrail.js";
import { setFoldRules } from "./tool-fold.js";
import { fitCodeBlocks } from "./code-fit.js";
import { renderSnapshotBubbles } from "./snapshot-render.js";
import { createUsageBubble, hasUsageData, refreshUsageRatios } from "./usage-bubble.js";
import { applyExtStatus, setStatusSnapshot } from "./ext-status.js";
import { openInPiLockModal, setInPiGateEnabled } from "./inpi-lock.js";
import {
    liveAddInput,
    liveAppendBlock,
    liveFinalizeAssistant,
    liveStartAssistant,
    liveToolArgs,
    liveToolEnd,
    liveToolResult,
    liveToolStart,
    resetLiveEstimates,
} from "./live-estimates.js";
import { textFromContent } from "../../../src/bridge/token-estimate.js";
// my
import { post } from "../post.js";
import { BackendMessage } from "../../../pub-type/backend-msg.js";
import { BackMsg } from "../back-type.js";
type Snapshot = BackMsg<"snapshot">["payload"]

const log = createLogger("chat/apply")

/** 最近一次快照(改配置要重画时用 )
 *  ⚠️ 必须显式 = null: replayForConfig 靠 `=== null` 判断"还没收到过快照",
 *     undefined 会让它直接进 replaySnapshot(undefined) → 首屏就抛错 */
let lastSnapshot: Snapshot | null = null;

/** 重放待办:正在流式输出时改配置 → 延到空闲再重放 */
let replayPending = false;

/** 快照轮次:旧渐进重放的收尾回调不能碰到新快照的 DOM */
let snapshotSeq = 0;

/** 任务是否在跑(流式输出中)*/
let agentBusy = false;

/**
 * 按[最新配置]重画已渲染内容
 *
 * [为什么要它?]配置项分三类 -
 *   ① 纯样式(颜色/尺寸)→ 天生实时 (CSS 变量是“活的”)
 *   ② 影响 DOM 结构(toolPeekLines / 默认折叠)→ 已建的气泡不会变 → 需要重画
 *   ③ 影响数据流(调试板折叠)→ 调试板自己已用“重放”解决
 *
 * 重放不是新机制:它是 B1 就做好的能力(webview 重建时一直用它 )
 * 这里只是把[同一个模式]接到“配置变化”上
 *
 * [为什么延后?]
 *   重放会重建气泡 → 打断正在流式的输出
 *   所以忙的时候记住“待重放”,等 agent_settled(彻底空闲)再做
 */
/** 上次应用样式变量时参与“是否需要整页重画”的键（状态栏/展开方式等纯实时项不算） */
let lastReplayKey = "";

/** 除了这些纯 CSS/状态栏变量外，其他配置变化才需要整页重画 */
function replayStyleKey(vars: Record<string, string>): string {
    const liveKeys = new Set([
        "--pi-status-items",
        "--pi-status-blacklist",
        "--pi-status-priority",
        "--pi-status-item-w",
        "--pi-hover-expand",
    ]);
    return JSON.stringify(
        Object.entries(vars)
            .filter(([k]) => !liveKeys.has(k))
            .sort(([a], [b]) => a.localeCompare(b)),
    );
}

function replayForConfig(): void {
    if (lastSnapshot === null) return;
    if (agentBusy) {
        replayPending = true;
        return;
    }
    // 向宿主请求最新快照重画：本地 lastSnapshot 是 webview 上次收到的旧快照，
    // 之后的实时消息/状态不在里面，直接拿它重放会把界面打回旧会话/清空状态。
    post({ kind: "requestSnapshot" });
}

/**
 * 全量重放(webview 重建 / 视图重开时)
 *
 * @param opts.keepNotices 保留现有通知(改配置重画时用 )
 *                         不传 = 用快照里的通知重建(webview 重建时 )
 * @returns Promise = 长快照正在渐进加载(先尾后头); null = 已完成
 */
export function replaySnapshot(
    payload: Snapshot,
    opts?: { keepNotices: boolean },
): Promise<void> | null {
    lastSnapshot = payload; // 记住它:改配置时要靠它重画
    const snap = payload;

    messagesEl.innerHTML = "";
    resetLiveEstimates();
    setStatusSnapshot(snap.statuses ?? []);
    ui.bubble = null;
    ui.pendingEl = null; // 重建后不保留旧占位引用
    ui.lastThinkBubble = null;
    // 通知(默认从快照重建;改配置重画时保留现有 )
    if (opts?.keepNotices) {
        renderNotices();
    } else {
        resetNotices(snap.notices);
    }

    return renderSnapshotBubbles(snap.bubbles, cmdCache);
}

type ApplyPatch = BackMsg<"patch">["payload"]
/** 增量补丁分发(ChatPatch 的各种 kind ) */
function applyPatch(patch: ApplyPatch): void {
    const kind = patch.kind;

    switch (kind) {
        case "startBubble": {
            ui.role = patch.role;
            ui.bubble = null; // 等第一个段到来时再建
            if (patch.role === "assistant") liveStartAssistant();
            if (patch.role === "user" && patch.text) {
                // 你的消息:直接建一个 user 气泡(样式,对齐,宽度都靠 .bubble.user)
                const el = createBubble("user");
                el.textContent = patch.text;
                ui.bubble = el;
                liveAddInput(el.parentElement, "user", patch.text);
                // 占位三点要始终跟在最后 → 用户气泡插进来后把它挪回末尾
                //   (否则三点会跑到用户消息[上方],看着很奇怪 )
                if (ui.pendingEl) messagesEl.appendChild(ui.pendingEl);
            }
            return;
        }

        case "append":
            appendSegment(patch.block, patch.text);
            liveAppendBlock(patch.block, ui.bubble?.parentElement, patch.text);
            return;

        case "endBubble": {
            // B29:这条消息的正文段结束 → 把 MD 尾块“封”掉
            //   (否则后面的新段会继续改它 而它内容其实已定了 )
            endSegment();
            // 异常结束(截断/中断/出错)→ 在最后一条 AI 气泡底部补一行提示
            //   但"中断"且已有重试气泡时:由重试气泡负责显示"已中断"(不重复挂 )
            const stopReason = patch.stopReason;
            if (stopReason === "aborted" && ui.retryNoticeEl?.dataset.final !== "true") {
                // 重试气泡已经在讲了 → 什么都不做
            } else if (stopReason) {
                // 中断提示是诚实反馈：贴到上一条可见的 AI 气泡上（即使当前这条是空 aborted 消息）
                appendStopNote(stopReason);
            }
            // 注意:[不在这里]清 userAborted
            //   实测时序:aborted 先到,auto_retry_end 后到
            //   若在这里清,auto_retry_end 就会误判成"成功"
            //   清标志的时机 → agent_settled(任务彻底结束,必然晚于 auto_retry_end )
            if (patch.usage) {
                updateStatusBar(patch.usage, patch.model);
            }
            if (ui.role === "assistant") {
                liveFinalizeAssistant(patch.model);
                if (ui.showTokenSummary && hasUsageData(patch.usage)) {
                    createUsageBubble(patch.usage, patch.model, patch.durationMs);
                }
            }
            ui.bubble = null;
            return;
        }

        case "retryNotice":
            showRetryNotice(patch.retryPatch);
            return;

        // 系统上下文（初始系统提示 / 后续工具与规则更新）
        case "systemBubble": {
            const sysWrap = createSystemBubble(patch.systemData);
            liveAddInput(sysWrap, "system", {
                sections: patch.systemData.sections,
                toolsAdded: patch.systemData.toolsAdded.map((t) => ({
                    description: t.description,
                    parameters: t.parameters,
                })),
                toolsRemoved: patch.systemData.toolsRemoved,
            });
            ui.bubble = null;
            return;
        }

        // 压缩(B22):开始/结束共用一种 patch,原地更新同一个气泡
        // B46:压缩[结果]气泡
        case "customBubble": {
            const customWrap = createCustomBubble(patch.customData);
            liveAddInput(customWrap, "custom", patch.customData.text);
            ui.bubble = null;
            return;
        }

        case "compactionBubble": {
            const compId = patch.compId;
            const data: CompactionData = patch.compactionData;
            // 同一 compId 再来一次就复用(幂等 重放时不重复建 )
            const exist = compId
                ? messagesEl.querySelector<HTMLElement>(`.bubble.compaction[data-comp-id="${compId}"]`)
                : null;
            const el = exist ?? createCompactionBubbleSnapshot(compId ?? "", data);
            fillCompactionBubble(el, data);
            break;
        }

        case "compactedMark":
            // 完整历史模式的区段标记:状态在宿主 ChatState, 这里只等随后的 snapshot 重画
            return;

        case "compactionStart":
            showCompactionStart(patch.payload.reason);
            return;
        case "compactionEnd":
            showCompactionEnd(patch.payload);
            return;

        case "toolStart": {
            removePending();
            const b = createToolBubble(patch.callId, patch.name);
            // B39:命令摘要是先到的(重放时)→ 从常驻表补填
            //   常驻表:气泡会因配置变化[重画]摘要必须能补回来
            fillToolBubble(b, {
                executing: true,
                commands: cmdCache.get(patch.callId),
            });
            showToolArgsPending(b, patch.name);
            liveToolStart(b.parentElement, patch.callId, patch.name);
            return;
        }

        case "thinkStart":
            removePending();
            ui.thinkStartAt = Date.now();
            return;

        case "thinkEnd":
            markThinkDone();
            ui.thinkStartAt = 0;
            return;

        case "toolArgs": {
            liveToolArgs(patch.callId, patch.text);
            // 参数生成阶段只缓存原文并显示占位，不把裸 JSON 打到界面上
            //   并行工具调用时 ui.bubble 可能已经指向后面那个工具 → 必须按 callId 找回自己的气泡
            const bubble = (patch.callId ? findTool(patch.callId) : null) ?? ui.bubble;
            if (bubble) appendToolArgsRaw(bubble, patch.text);
            return;
        }

        case "toolEnd": {
            liveToolEnd(patch.callId, patch.args.args);
            // 参数拼完 → 统一走填充入口（按 callId 找自己的气泡）
            const bubble = (patch.callId ? findTool(patch.callId) : null) ?? ui.bubble;
            if (!bubble) return;
            const host = bubble.querySelector<HTMLElement>(".tool-args");
            const raw = host?.dataset.raw ?? "";
            const args = patch.args.args;
            if (args === undefined || args === null) {
                showToolArgsRaw(
                    bubble,
                    raw,
                    raw ? "没有收到解析后的参数，以下为原始内容：" : "没有收到解析后的参数",
                );
                return;
            }
            try {
                fillToolBubble(bubble, patch.args);
            } catch (err) {
                log.warn(`工具参数渲染失败(${bubble.dataset.tool ?? "?"}): ${String(err)}`);
                showToolArgsRaw(bubble, raw || JSON.stringify(args), "渲染失败，以下为原始内容：");
            }
            return;
        }

        case "toolResult": {
            liveToolResult(patch.callId, patch.args.resultParts);
            // 结果在另一条消息里 → 按 callId 找回工具气泡
            const bubble = findTool(patch.callId);
            if (bubble) {
                fillToolBubble(bubble, {
                    ...patch.args,
                    executing: false,
                    commands: cmdCache.get(patch.callId),
                });
            }
            return;
        }

        case "toolExecStart": {
            // 工具开始执行
            const bubble = findTool(patch.callId);
            if (bubble) {
                fillToolBubble(bubble, {
                    executing: true,
                    commands: cmdCache.get(patch.callId),
                });
            }
            return;
        }

        case "toolExecUpdate": {
            // 执行中的实时输出(累积全文 → 整块替换 )
            const bubble = findTool(patch.callId);
            if (bubble) {
                fillToolBubble(bubble, {
                    ...patch.args,
                    executing: true,
                    commands: cmdCache.get(patch.callId),
                });
            }
            return;
        }

        case "toolExecEnd": {
            const bubble = findTool(patch.callId);
            if (bubble) {
                // B39:details(edit 的 patch)+ 状态 ⇒ 一次填完
                fillToolBubble(bubble, {
                    ...patch.args,
                    executing: false,
                    commands: cmdCache.get(patch.callId),
                });
            }
            return;
        }

        case "extStatus": {
            applyExtStatus(patch.key, patch.text);
            return;
        }

        case "notice":
            // 新通知(extension_ui_request.notify / stderr)
            appendNotice(patch.uiNotice);
            return;

        case "noticeRemove":
            // 插件端确认移除(回显)
            removeNotice(patch.id);
            return;
    }
}

/** 按 callId 找工具气泡 */
function findTool(callId: string): HTMLElement | null {
    return messagesEl.querySelector(
        '.bubble.tool[data-call-id="' + callId + '"]',
    ) as HTMLElement | null;
}

/** 绑定宿主消息监听(入口调用一次 ) */
/**
 * B38:命令摘要的[暂存表]
 *   重放时宿主先推 cmdSummary(异步算的)而气泡是收到 snapshot 后才建的
 *   ⇒ 顺序不定 找不到气泡就先存着 建气泡时再填
 */
const cmdCache = new Map<string, string[]>();

export function setupHostBridge(): void {
    // B41:面板/窗口宽度变化 ⇒ 代码块要重新定字号(不然缩放比例还是旧的)
    //   节流到下一帧 resize 会连续触发几十次
    let fitPending = false;
    new ResizeObserver(() => {
        if (fitPending) return;
        fitPending = true;
        requestAnimationFrame(() => {
            fitPending = false;
            fitCodeBlocks(messagesEl);
        });
    }).observe(messagesEl);

    window.addEventListener("message", (event) => {
        const data = (event.data ?? {}) as BackendMessage;

        switch (data.kind) {
            // B32:宿主推来整份自由按钮列表
            //   消息名[故意不叫 commands](踩过 )
            //     slash-menu 的命令补全列表才叫 commands
            //     switch 遇到第一个匹配就执行 同名会把斜杠菜单那个 case 挡死
            case "railCommands":
                setRailCommands(data.payload);
                return;
            // 提案:宿主从 entry_appended 里拿到的(in-pi 扩展写的)
            case "proposalList": {
                const p = data.payload;
                try {
                    renderProposalList(p.items, p.autoContinue);
                    log.info(`[proposal] 面板更新:${p?.items?.length ?? 0} 个`);
                } catch (err) {
                    log.error(`[proposal] 面板渲染失败: ${String(err)}`);
                }
                return;
            }
            // !!!!!!! 这里是前端的 CSS 变量表格，它的键是变量名称，这里对应的是 VS Code 的设置!
            case "styleVars": {
                const vars = data.payload;
                applyStyleVars(vars);
                setFoldRules(vars["--pi-tool-fold"] ?? "");
                autoGrow(); // 配置变了(如行数/字号)→ 重新算高度与留白
                // 只有影响 DOM 结构的配置变化才整页重画；状态栏黑白名单/宽度等纯实时更新
                const key = replayStyleKey(vars);
                if (lastReplayKey && key !== lastReplayKey) {
                    // 空闲时立即生效;流式中会延后到 agent_settled
                    replayForConfig();
                }
                lastReplayKey = key;
                return;
            }
            // B43:pi 不可用 / 配置读不了 ⇒ 锁住 prompt 口
            case "promptGate":
                setPromptGate((data.payload));
                return;

            case "sessionUsage": {
                updateSessionUsage(data.payload);
                return;
            }

            // 电池分母表: 模型 → contextWindow(宿主读 models.json 推来)
            case "modelLimits": {
                ui.modelLimits = data.payload;
                refreshStatusBar(); // 分母到了 → 用最近一次 usage 重画电池
                refreshUsageRatios(); // Token 总结的上下文占比也重算
                return;
            }

            // 模型价目表（估算费用用）
            case "modelPrices": {
                ui.modelPrices = data.payload;
                refreshModelPriceTitle();
                return;
            }

            // B38:宿主解析好的命令主体 → 填摘要行
            case "cmdSummary": {
                const id = data.payload.callId;
                const cmd = data.payload.commands;
                if (cmd && cmd.length) {
                    if (cmdCache.size > 800) cmdCache.clear(); // 防无限增长
                    cmdCache.set(id, cmd);
                    // B39:气泡在就填;不在也没关系(下次建/重画气泡时会从常驻表补)
                    const b = findTool(id);
                    if (b) fillToolBubble(b, { commands: cmd });
                }
                return;
            }
            case "workspaceRoots": {
                ui.workspaceRoots = Array.isArray(data.payload) ? data.payload : [];
                return;
            }
            case "cwd":
                showCwd(data.payload);
                // B35:不再 setCurrentCwd
                //   会话面板已搬到编辑器区 它自己有 currentCwd
                //   (宿主在 sessionList 消息里一起给 )
                return;
            case "agentState": {
                setAgentState(data.payload);
                agentBusy = data.payload === "working";
                if (data.payload === "working") {
                    // 任务开始 → 立刻显示占位三点(不要空荡荡地等第一个数据包)
                    // 注:[不]移除重连提示 (用户要求:留着,别挤掉)
                    showPending();
                } else {
                    // 任务彻底结束(settled 一定晚于 auto_retry_end )→ 清中断标志
                    ui.userAborted = false;
                    removePending();
                    // 流式期间积压的“配置重放”现在可以做了
                    if (replayPending) {
                        replayPending = false;
                        replayForConfig();
                    }
                }
                return;
            }
            case "snapshot": {
                const seq = ++snapshotSeq;
                const finish = (): void => {
                    if (seq !== snapshotSeq) return; // 已被更新的快照取代
                    // 重建完后补上“分叉刀”(每条 AI 组的末尾一把 )
                    refreshForkButtons();
                    // 重放时队列必然是空的 → 清掉可能残留的“待插话”气泡
                    clearQueueing();
                    // 动作区刚加上去 → 底部留白要重算 (否则滚到底时按钮被盖住 )
                    syncPadding();
                    if (ui.autoScroll) messagesEl.scrollTop = messagesEl.scrollHeight;
                };
                const loading = replaySnapshot(data.payload);
                if (loading) void loading.then(finish);
                else finish();
                return;
            }
            case "patch": {
                applyPatch(data.payload);
                // 只有"新用户气泡出现"时才需要给上一组 AI 补分叉刀
                //   (以前每个流式 delta 都全量扫 .bubble-wrap ⇒ 长会话流式非常卡)
                if (
                    data.payload.kind === "startBubble" &&
                    data.payload.role === "user" &&
                    refreshForkButtons()
                ) {
                    syncPadding();
                }
                return;
            }
            // 模型 / 思考等级状态(B23)- 探针 + 事件增量推来的
            case "modelInfo": {
                // 加一条日志(B25 调试:模型/思考按钮不显示时排查用 )
                //   → 日志会走到 VS Code 的输出面板
                const mi = data.payload;
                log.info(
                    `[modelInfo] model=${mi.model ?? ""} provider=${mi.provider ?? ""} thinking=${mi.thinkingLevel ?? ""}`,
                );
                setModelInfo(mi);
                return;
            }
            // B35:删掉 case "settings"
            //   设置面板已搬到编辑器区 它有自己的 post 通道
            //   (原来是 chatView.post("settings", ...) → 现在 settingsPanel.post )
            // 技能列表(B25)
            // B29:VS Code 主题(代码高亮用 逐色统一 )
            case "theme":
                setHighlightTheme(data.payload);
                return;
            // B27:斜杠补全的命令列表
            case "commands":
                setCommands(data.payload.commands);
                return;
            // 侧栏交互提示(B26):完整问答已搬到编辑器面板
            case "interactionHint":
                showInteractionHint(data.payload);
                return;
            // B26:交互面板关闭后,焦点回到输入框
            case "focusInput":
                inputEl.focus();
                return;
            // 宿主让前端做的两个动作(B25)
            case "insertToInput": {
                const text = data.payload?.text;
                inputEl.value = inputEl.value ? inputEl.value + "\n" + text : text;
                autoGrow();
                inputEl.focus();
                return;
            }
            // ??????????????
            case "sendText": {
                const t = data.payload.text;
                if (!t) return;
                // 命令容器/技能面板来的外部发送：逐条排队，不和用户输入单例合并
                post({ kind: "externalPrompt", text: t });
                return;
            }
            case "modelList":
                showModelPicker(data.payload);
                return;
            case "thinkingLevels": {
                const pl = data.payload;
                showThinkingPicker(pl.levels ?? [], pl.current);
                return;
            }
            case "queueState": {
                // 宿主维护的队列元数据（含来源/方式）→ 队列条渲染
                setQueue(data.payload?.items ?? []);
                return;
            }
            case "toggleNotices":
                setExpanded();
                return;
            case "sessionTitle": {
                // 按钮行中间的当前会话名(含动态字号 )
                setSessionTitle(data.payload);
                return;
            }
            case "noticesCleared":
                clearNotices();
                return;
            // in-pi 注入总开关：启用后隐藏锁按钮；关闭时显示锁
            case "inPiGate":
                setInPiGateEnabled(data.payload?.enabled === true);
                return;
            // 某个 in-pi 相关功能在关闭状态下被触发 → 弹出锁/启用弹窗
            case "inPiGatePrompt":
                openInPiLockModal();
                return;
            case "noticePanelHeights":
                setNoticePanelHeights(data.payload.heights);
                return;
            case "piState":
                updatePiState(data.payload);
                return;
        }
    });
}
