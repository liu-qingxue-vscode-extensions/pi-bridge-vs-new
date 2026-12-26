/**
 * input.ts - 输入区:发送 / 中断 / 高度自适应 / 样式变量应用
 *
 * [高度自适应]最小/最大[行数]可配 → 逐行爬高 → 超上限出滚动条
 * [发送按钮双重身份]空闲 = 发送(↑);工作中 = 转圈,点击 = 中断
 *   (转圈本身就表示"正在跑",点击它天然对应"中断" )
 */
import { setCodeAutoFit } from "./code-fit.js";
import { setStatusBlacklist, setStatusItemCount, setStatusPriority } from "./ext-status.js";
import { refreshUsageRatios } from "./usage-bubble.js";
import { setHoverExpandTargets } from "./hover-expand.js";
import { inputEl, sendBtn, messagesEl, inputAreaEl, footCwd, btnReload } from "./dom.js";
import { ui } from "./state.js";
import { computeInputHeight, cssNum, lineHeightOf, shortenPath } from "./format.js";
import { slashMenuConsume } from "./slash-menu.js";
import { createLogger } from "../log.js";
import { post } from "../post.js";
const log = createLogger("chat/input")
import { BackMsg } from "../back-type.js";
type StyleVars = BackMsg<"styleVars">["payload"]
type PromptGate = BackMsg<"promptGate">["payload"]
type CwdData = BackMsg<"cwd">["payload"]
type AgentState = BackMsg<"agentState">["payload"]
/** 发送按钮的两个忙碌来源: agent 这一轮 / 上下文压缩(合成一个"工作中"态) */
let agentBusy = false;
let compactionBusy = false;

/** 按当前忙碌来源刷新发送按钮形态(转圈 + 点击=中断) */
function refreshSendButton(): void {
    const busy = agentBusy || compactionBusy;
    sendBtn.classList.toggle("busy", busy);
    sendBtn.title = busy
        ? compactionBusy && !agentBusy
            ? "点击中断压缩"
            : "点击中断"
        : "发送 (Enter)";
}

/** 绑定输入区交互(入口调用一次 ) */
export function setupInput(): void {
    // 点击发送按钮:工作中 → 中断;空闲 → 发送
    sendBtn.addEventListener("click", () => {
        if (sendBtn.classList.contains("busy")) {
            ui.userAborted = true; // 记住:这次是[我们主动中断]的(用于区分重连"成功"和"被中断")
            post({ kind: "abort" });
        } else {
            sendInput();
        }
    });

    inputEl.addEventListener("keydown", (e) => {
        // B27:先给斜杠补全一次机会
        //   (它开着时 ↑↓/Enter/Tab/Esc 都归它 )
        if (slashMenuConsume(e)) return;
        if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey) {
            e.preventDefault();
            sendInput();
        }
    });

    inputEl.addEventListener("input", autoGrow);

    window.addEventListener("resize", autoGrow);
    autoGrowNow();

    // ── 复制bug? ──

    // 在正文区按下鼠标 = 准备选中文字复制,先把输入框的焦点摘掉。
    // 不摘的话 activeElement 还是 textarea,Ctrl+C 复制的是它里面的内容(空的),
    // 正文选区被忽略 —— 表现就是"选了半天复制不出来,焦点还弹回输入框"。
    messagesEl.addEventListener("mousedown", () => {
        if (document.activeElement === inputEl) inputEl.blur();
    });

    /**
     * 正文选区的复制自己接管。
     *
     * 时序是关键(日志实测):
     *   keydown(ctrl+c) → 同一毫秒内 VS Code 的 webview 宿主脚本把焦点还给 textarea
     *   → 焦点一移,正文选区就没了 → 等 copy 事件跑起来时 getSelection() 已经空了
     *   (调用栈: vscode-webview://.../index.html:1289 ← HostMessaging.onmessage)
     *
     * 所以要在 keydown 那一刻就把选区文本拍下来,到 copy 时用快照。
     */
    let pendingCopy = "";
    document.addEventListener(
        "keydown",
        (e) => {
            if (!((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c")) return;
            // 焦点本来就在输入框:那是复制输入框自己的内容,交给浏览器
            if (document.activeElement === inputEl) {
                pendingCopy = "";
                return;
            }
            pendingCopy = document.getSelection()?.toString() ?? "";
            log.debug(`[copy] keydown 拍快照 长度=${pendingCopy.length}`);
        },
        true,
    );

    document.addEventListener("copy", (e) => {
        log.debug(`[copy] copy 事件 快照=${pendingCopy.length} 当前选区=${document.getSelection()?.toString().length ?? 0}`);
        if (!pendingCopy) return;
        e.clipboardData?.setData("text/plain", pendingCopy);
        e.preventDefault();
        pendingCopy = "";
    });

}

function sendInput(): void {
    const text = inputEl.value.trim();
    if (!text) return;  // 空的不管

    post({ kind: "prompt", text });
    ui.userAborted = false;  // ???

    inputEl.value = "";
    autoGrowNow();  // 更新输入框的高度

    // 滚到底
    ui.autoScroll = true;
    messagesEl.scrollTop = messagesEl.scrollHeight;
}

/**
 * 把消息区的底部留白同步为[输入区实际高度 + 动作区高度]
 *
 * [两个组成部分](少一个就会出问题 )
 *   ① 输入区高度:否则固定留白会在“滚到底”时露出一块多余空白
 *   ② 最后一条气泡的[动作区]高度(复制/克隆/分叉 )
 *      少这一部分 → 滚到底时动作区落在输入区后面被盖住
 *      (用户实测报的:内容高度正确,但下面的按钮点不到 )
 *
 * [为什么用“最后一条气泡”的实测高度?]
 *   · 空动作区是 display:none → offsetHeight = 0 自动不预留
 *   · 用户改了字号/内边距 → 高度会变 实测比写常量更能自适应
 */
let lastReservePx = -1;
let growRaf = 0;
let lastInputHeight = -1;
let lastPadChild: Element | null = null;

/**
 * 把消息区底部留白同步为输入区 + 最后动作区高度。
 *   缓存：算出来跟上次一样就不写 style/CSS 变量（输入时不会白白让长消息列表重排）
 */
export function syncPadding(): void {
    const last = messagesEl.lastElementChild as HTMLElement | null;
    const actions = last?.querySelector<HTMLElement>(".bubble-actions");
    const actionsH = actions?.offsetHeight ?? 0;
    const reserve = inputAreaEl.offsetHeight + actionsH + 8;
    lastPadChild = last;
    if (reserve === lastReservePx) return;
    lastReservePx = reserve;
    messagesEl.style.paddingBottom = reserve + "px";
    // B32:同时写进 CSS 变量 让[输入区高度]有两个消费方
    //   ① #messages 的 padding-bottom(上面那行 )
    //   ② #cmd-rail 的 bottom(命令条到输入区上方截断 )
    //   两者必须一致 分开算迟早会忘掉一处
    document.documentElement.style.setProperty("--pi-input-reserve", reserve + "px");
}

/** 真正测量输入框高度(只在 rAF 或显式立即调用时执行) */
function applyAutoGrow(): void {
    const lineH = lineHeightOf(inputEl);
    const minH = cssNum("--pi-input-min-rows", 1) * lineH;
    const maxH = Math.max(cssNum("--pi-input-max-rows", 8) * lineH, minH);
    inputEl.style.height = "auto"; // 先重置才能量到真实高度
    const contentH = inputEl.scrollHeight;
    const nextH = computeInputHeight(contentH, minH, maxH);
    inputEl.style.height = nextH + "px";
    // 先隐藏滚动条再读实际可视高度：判断以真实 clientHeight 为准，
    // 避免任何 CSS max-height / 子像素取整把盒子截短却仍判定为"不需要滚动"。
    inputEl.style.overflowY = "hidden";
    inputEl.style.overflowY = inputEl.scrollHeight > inputEl.clientHeight + 1 ? "auto" : "hidden";

    const lastChild = messagesEl.lastElementChild;
    if (nextH !== lastInputHeight || lastChild !== lastPadChild) {
        lastInputHeight = nextH;
        syncPadding();
    }
}

/** 输入框高度自适应（输入时用 rAF 合并；同一行内打字不触发消息区重排） */
export function autoGrow(): void {
    if (growRaf) return;
    growRaf = requestAnimationFrame(() => {
        growRaf = 0;
        applyAutoGrow();
    });
}

/** 立即测量（初始化 / 配置变化 / 发送清空时用） */
export function autoGrowNow(): void {
    if (growRaf) {
        cancelAnimationFrame(growRaf);
        growRaf = 0;
    }
    applyAutoGrow();
}

/**
 * 任务状态(agent_start / agent_settled 驱动)
 * 注:不用中文状态文字 - 按钮形态本身就是指示
 */
/**
 * B43:锁 / 解锁 prompt 口(用户定的规则:"pi 找不到 / setting 读不了 ⇒ 不让发消息")
 *
 * [为什么锁的是"发送"而不是整个输入框]用户还要能看 只是不能让它动手
 *   ⇒ 这里直接把输入区置灰 + 换提示文案(最直白 用户一眼知道为什么发不出去 )
 */
export function setPromptGate(gate: PromptGate): void {
    const allowed = gate.allowed !== false;
    inputEl.disabled = !allowed;
    inputEl.classList.toggle("prompt-locked", !allowed);
    if (allowed) {
        if (inputEl.dataset.lockedPlaceholder) {
            inputEl.placeholder = inputEl.dataset.lockedPlaceholder;
            delete inputEl.dataset.lockedPlaceholder;
        }
    } else {
        // 记下原 placeholder 解锁后能还原
        if (!inputEl.dataset.lockedPlaceholder) {
            inputEl.dataset.lockedPlaceholder = inputEl.placeholder;
        }
        inputEl.placeholder = `pi 暂时不可用 ${gate.reason || "无法发消息"}`;
        inputEl.title = gate.reason ?? "";
    }
}

export function setAgentState(state: AgentState): void {
    agentBusy = state === "working";
    refreshSendButton();
}

/** 压缩开始/结束(由 compactionStart/End patch 驱动)→ 发送按钮同样进入"工作中" */
export function setCompactionBusy(busy: boolean): void {
    compactionBusy = busy;
    refreshSendButton();
}

/** 工作目录(输入区下方极简栏;完整路径放 title ) */
export function showCwd(p: CwdData): void {
    const path = (p.path ?? "");
    const short = (p.short ?? path);
    // 显示用 short(~ 前缀压缩), 过长时中间省略保留首尾
    footCwd.textContent = shortenPath(short, 40);
    footCwd.title = path;
    // B38:存一份给 bash 终端提示符用
    ui.cwd = path;
    ui.cwdShort = short;
}

/**
 * 应用样式变量(设置变化时由宿主推送)
 * 先清掉所有旧 --pi-* 再写新的:否则用户把某项改回"空"时,残留的旧值会继续生效
 */
export function applyStyleVars(vars: StyleVars): void {
    const root = document.documentElement;
    const names: string[] = [];
    for (let i = 0; i < root.style.length; i++) names.push(root.style[i]);
    for (const n of names) {
        if (n.startsWith("--pi-")) root.style.removeProperty(n);
    }
    for (const [k, v] of Object.entries(vars ?? {})) {
        root.style.setProperty(k, v);
    }
    // 居中内容列开关 + 默认折叠开关(布尔不能当 CSS 变量用 → 切类 / 存状态)
    root.classList.toggle("centered", vars["--pi-centered-mode"] === "on");
    ui.defaultThinkCollapsed = vars["--pi-think-collapsed"] === "on";
    ui.defaultToolCollapsed = vars["--pi-tool-collapsed"] === "on";
    ui.showTokenSummary = vars["--pi-show-token-summary"] !== "off";
    let hoverTargets: string[] = ["tokenSummary"];
    try {
        const parsed: unknown = JSON.parse(vars["--pi-hover-expand"] ?? '["tokenSummary"]');
        if (Array.isArray(parsed)) {
            hoverTargets = parsed.filter((x): x is string => typeof x === "string");
        }
    } catch {
        hoverTargets = ["tokenSummary"];
    }
    setHoverExpandTargets(hoverTargets);
    const prevHoverExpand = ui.tokenSummaryHoverExpand;
    ui.tokenSummaryHoverExpand = hoverTargets.includes("tokenSummary");
    root.classList.toggle("usage-click", !ui.tokenSummaryHoverExpand);
    // 展开方式切换 → 把所有 Token 总结重置为收起，避免点击模式遗留的展开状态带进悬停模式
    if (prevHoverExpand !== ui.tokenSummaryHoverExpand) {
        for (const el of messagesEl.querySelectorAll<HTMLElement>(".bubble.usage")) {
            el.dataset.open = "false";
        }
    }
    const rawShareWarn = Number(vars["--pi-token-summary-share-warn"]);
    const shareWarn =
        vars["--pi-token-summary-share-warn"] !== undefined &&
        Number.isFinite(rawShareWarn) &&
        rawShareWarn >= 0
            ? rawShareWarn
            : 1;
    if (ui.tokenSummaryShareWarnPct !== shareWarn) {
        ui.tokenSummaryShareWarnPct = shareWarn;
        refreshUsageRatios();
    }
    const rawStatusItems = Number(vars["--pi-status-items"]);
    setStatusItemCount(Number.isFinite(rawStatusItems) && rawStatusItems > 0 ? rawStatusItems : 4);
    let statusBlacklist: string[] = [];
    try {
        const parsed: unknown = JSON.parse(vars["--pi-status-blacklist"] ?? "[]");
        if (Array.isArray(parsed)) {
            statusBlacklist = parsed.filter((x): x is string => typeof x === "string");
        }
    } catch {
        statusBlacklist = [];
    }
    setStatusBlacklist(statusBlacklist);
    let statusPriority: string[] = [];
    try {
        const parsed: unknown = JSON.parse(vars["--pi-status-priority"] ?? "[]");
        if (Array.isArray(parsed)) {
            statusPriority = parsed.filter((x): x is string => typeof x === "string");
        }
    } catch {
        statusPriority = [];
    }
    setStatusPriority(statusPriority);
    ui.noticeAutoOpen = vars["--pi-notice-auto-open"] === "on";
    // B41:代码过宽自动缩放(默认开 只有显式 "0" 才关)
    setCodeAutoFit(vars["--pi-code-autofit"] !== "0");

    // B38:工具气泡的两个滚动开关已删(现在没有内滚动 长内容交给折叠 )

    // B38:toolPeekLines 已删(行级折叠改由 toolFold 管 )
}


