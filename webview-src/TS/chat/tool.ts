/**
 * tool.ts - 工具气泡的全部渲染
 *
 * [工具气泡的特殊结构(和别的气泡不同 )]
 *   · 外框画出四条边 → 视觉上是[一个]气泡
 *   · 上半 .tool-call   = 调用参数(键值对 grid)
 *   · 下半 .tool-result = 结果(按 content 元素的 type 分发)
 *   · 结果可能[晚到](来自另一条消息,用 callId 找回 )
 *   · 执行中还会来流式输出(partialResult.content 是[累积全文]不是增量)
 */
import type { ToolData } from "../back-type.js";
import { messagesEl } from "./dom.js";
import { ui } from "./state.js";
import { createHead, enableBlockToggle, makeActions, scrollToBottom } from "./bubbles.js";
import { highlightShellInto, LANG_ALIAS } from "./highlight.js";
import { renderMarkdown, scheduleHighlight } from "./render-kit.js";
import { applyBashFold, applyFold, planFold } from "./tool-fold.js";
import { appendAnsiLines, hasAnsi, splitAnsiLines, stripAnsi } from "./ansi.js";
import { commandLines, wrapToolOutputAnsi, wrapToolOutputLine } from "./term-lines.js";
import { formatReadRange, optimizeDisplayPath } from "../display-optimizer.js";
import { LEVEL_COLOR, levelOf } from "./cmd-levels.js";
// B41 新增:送去编辑器(fitCodeBlocks=代码缩放 / showContextMenu=右键菜单 / log,vscode=发消息)
import { fitCodeBlocks } from "./code-fit.js";
import { showContextMenu } from "./context-menu.js";
import { createLogger } from "../log.js";
import { post } from "../post.js";
import { toggleBlockOpen } from "./hover-expand.js";
const log = createLogger("chat/tool")
/** B41:把工具块送去编辑器的按钮文字(用户定的:不用图标 - 图标的语义说不清)*/
const TEXT_OPEN = "编辑器";

/** 新建工具气泡(外框 + 上半调用 + 下半结果占位)
 *
 * 与正文气泡同构:外面也包一层 wrapper(负责宽度/对齐/间距 )
 *   现在[不加]动作区(用户定的:工具暂不做复制 )
 *   以后要加按钮,直接往 wrapper 里追就行
 */
export function createToolBubble(callId: string, toolName?: string): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "bubble-wrap tool";

    const div = document.createElement("div");
    div.className = "bubble tool";
    div.dataset.callId = callId;
    // B38:记住工具名 渲染时要按工具分派
    //   (目前只有 bash 走专用分支 其余走通用键值对 )
    div.dataset.tool = toolName ?? "";
    div.dataset.open = ui.defaultToolCollapsed ? "false" : "true";

    // 折叠头:左=工具名串 右=操作区
    const head = createHead("🔧 " + (toolName || "tool"), () => toggleTool(div));

    // B41:把内容送去左边的编辑器区显示(按钮 + 右键两个入口)
    //   为什么做成[通用动作]而不是只服务 diff:将来任何工具块都该能"扔过去看"
    //   ⇒ 宿主侧按 toolName 分派(read/write→真文件 edit→diff 视图 其余→虚拟文档)
    const open = (): void => {
        // 前端这里 vscode 必须来自 vscode-api(曾经漏了 import ⇒ 点击静默失败)
        log.info(`送去编辑器:callId=${callId} tool=${toolName || "?"}`);

        post({ kind: "openInEditor", callId });
    };
    const actions = head.querySelector(".head-actions");
    if (actions) {
        const openBtn = document.createElement("button");
        openBtn.className = "head-action";
        openBtn.title = "在编辑器中打开";
        // 用[文字]而不是图标:图标的语义说不清(跳转?外部打开?)
        //   「编辑器」直接告诉你"点它内容会去左侧编辑器区"
        openBtn.textContent = TEXT_OPEN;
        openBtn.addEventListener("click", (e) => {
            e.stopPropagation(); // 别把点击传给顶栏(否则顺手折叠了)
            open();
        });
        actions.appendChild(openBtn);
    }
    div.addEventListener("contextmenu", (e) => {
        showContextMenu(e, [
            { label: "在编辑器中打开", onClick: open },
            {
                label: "复制内容",
                onClick: () => {
                    const t = (div.querySelector(".tool-body") as HTMLElement | null)?.innerText ?? "";
                    void navigator.clipboard.writeText(t);
                },
            },
        ]);
    });

    // B38:整块点击 = 折叠/展开(与思考气泡共用同一套判断)
    enableBlockToggle(div, () => toggleTool(div));

    // 内容体(可折叠):上半调用参数 · 下半结果(结果可能晚到,用 callId 填回)
    const body = document.createElement("div");
    body.className = "tool-body"; const call = document.createElement("div");
    call.className = "tool-call";
    const args = document.createElement("div");
    args.className = "tool-args";
    call.appendChild(args);
    body.appendChild(call);

    // B38:摘要行(顶栏下面一行 各渲染器自己填 空则不占高度)
    //   bash → 命令主体(待做)· read/write → 路径
    const meta = document.createElement("div");
    meta.className = "tool-meta";
    div.appendChild(head);
    div.appendChild(meta);
    div.appendChild(body);
    wrap.appendChild(div);
    // 悬停展开统一逻辑触发时重算折叠状态
    wrap.addEventListener("pi-hover-expand", () => refold(div));
    // 动作区(用户实测报的:工具气泡也要有克隆/分叉 )
    //   是不是“组尾”由 refreshForkButtons 事后判
    wrap.appendChild(makeActions(div));
    messagesEl.appendChild(wrap);
    ui.bubble = div;
    scrollToBottom();
    return div;
}

/** 工具参数生成中的占位文案 */
function pendingArgsLabel(toolName: string): string {
    switch (toolName) {
        case "write":
            return "正在写入…";
        case "edit":
            return "正在生成修改…";
        case "read":
            return "正在读取…";
        case "bash":
            return "正在生成命令…";
        default:
            return "正在生成参数…";
    }
}

/** 工具参数还在流式生成：只显示占位，不显示原始 JSON */
export function showToolArgsPending(bubble: HTMLElement, toolName?: string): void {
    const host = bubble.querySelector<HTMLElement>(".tool-args");
    if (!host) return;
    host.dataset.raw = "";
    host.textContent = "";
    const pending = document.createElement("div");
    pending.className = "tool-args-pending";
    pending.textContent = pendingArgsLabel(toolName ?? bubble.dataset.tool ?? "");
    host.appendChild(pending);
}

/** 收集参数流(只缓存原文，等 toolEnd 解析后才渲染) */
export function appendToolArgsRaw(bubble: HTMLElement, text: string): void {
    const host = bubble.querySelector<HTMLElement>(".tool-args");
    if (!host) return;
    host.dataset.raw = (host.dataset.raw || "") + text;
}

/** 参数渲染兜底：把原始内容打出来，避免白屏/静默失败 */
export function showToolArgsRaw(bubble: HTMLElement, raw: string, note = "参数渲染失败，以下为原始内容："): void {
    const call = bubble.querySelector<HTMLElement>(".tool-call");
    if (call) call.hidden = false;
    const host = bubble.querySelector<HTMLElement>(".tool-args");
    if (!host) return;
    host.textContent = "";
    const noteEl = document.createElement("div");
    noteEl.className = "tool-args-fallback-note";
    noteEl.textContent = note;
    const pre = document.createElement("pre");
    pre.className = "tool-args-raw";
    pre.textContent = raw;
    host.append(noteEl, pre);
    refold(bubble);
}

/**
 * 折叠 / 展开(顶栏按钮 + 整块点击共用)
 */
function toggleTool(bubble: HTMLElement): void {
    toggleBlockOpen(bubble);
    refold(bubble);
}

/**
 * B38:read / write → 路径进[摘要行]内容区只放内容
 * write 的内容在[参数]里(不在结果里)→ 顺便画到结果区
 */
function renderPathLine(bubble: HTMLElement, args: unknown): void {
    const path = (args as { path?: unknown } | null)?.path;
    if (typeof path !== "string") {
        const raw = bubble.querySelector<HTMLElement>(".tool-args")?.dataset.raw ?? JSON.stringify(args ?? null);
        showToolArgsRaw(bubble, raw, "参数缺少 path，以下为原始内容：");
        return;
    }
    bubble.dataset.path = path; // 结果区渲染要用

    let meta = "📄 " + optimizeDisplayPath(path, ui.cwd);
    if (bubble.dataset.tool === "read") {
        const range = formatReadRange(args);
        if (range) meta += " · " + range;
    }
    setToolMeta(bubble, meta);

    // 参数区不显示任何东西(路径已在摘要行)
    const call = bubble.querySelector(".tool-call") as HTMLElement | null;
    if (call) call.hidden = true;

    if (bubble.dataset.tool === "write") {
        const content = (args as { content?: unknown } | null)?.content;
        if (typeof content === "string") renderFileBody(bubble, content, false);
        else {
            const raw = bubble.querySelector<HTMLElement>(".tool-args")?.dataset.raw ?? JSON.stringify(args);
            showToolArgsRaw(bubble, raw, "write 参数缺少 content，以下为原始内容：");
        }
    }
    refold(bubble);
}

/** 写摘要行(字符串 或 一串元素 空则不占高度)*/
export function setToolMeta(bubble: HTMLElement, content: string | HTMLElement[]): void {
    const el = bubble.querySelector(".tool-meta") as HTMLElement | null;
    if (!el) return;
    el.textContent = "";
    if (typeof content === "string") {
        el.textContent = content;
        if (content) el.title = content;
        return;
    }
    for (const c of content) el.appendChild(c);
}

/** 结果区渲染:read 用结果,write 用参数(已在 renderPathLine 里做完)*/
function renderFileResult(bubble: HTMLElement, parts: unknown[], isError: boolean): void {
    if (bubble.dataset.tool === "write" && !isError) return; // 已经画过了
    renderFileBody(bubble, textOf(parts), isError);
}

/** 建一个 code-block(行号从 startLine 开始编 尾部片段要接真实行号)*/
function makeCodeBlock(text: string, lang: string, startLine: number): HTMLElement {
    const block = document.createElement("div");
    block.className = "code-block with-ln";
    if (startLine !== 1) block.style.setProperty("--ln-start", String(startLine - 1));
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.className = "language-" + lang;
    // 空文本要用空格占位:否则 shiki 不生成 .line ⇒ 连行号都没有 ⇒ 一个空框
    code.textContent = text === "" ? " " : text;
    pre.appendChild(code);
    const label = document.createElement("span");
    label.className = "code-lang"; // 隐藏着 highlightBlock 靠它认语言
    label.textContent = lang;
    block.append(pre, label);
    return block;
}

/**
 * 可折叠的代码块(行级 两版都高亮)
 * 每次喂给 shiki 的都是[完整行]⇒ token 不会被切碎
 * 尾部片段接真实行号(--ln-start)
 */
function buildFoldCode(bubble: HTMLElement, text: string, lang: string): HTMLElement {
    const body = text.replace(/\n$/, "");
    const lines = body.split("\n");
    const tool = bubble.dataset.tool ?? "";
    const plan = planFold(tool, lines.length, true, tool === "bash");

    const host = document.createElement("div");
    // 注意:不带 .fold-unit 它自己管行级(带了两套折叠会打架:
    //   外层 applyFold 会把它整个藏掉 内部的 peek 就白做了)
    host.className = "fold-code";

    // 不用裁 → 就一版
    if (plan.hidden === 0) {
        host.appendChild(makeCodeBlock(body, lang, 1));
        return host;
    }

    // 全文版
    const full = makeCodeBlock(body, lang, 1);
    full.classList.add("fold-full");
    host.appendChild(full);

    // 收起版:头 N 行 + 提示 + 尾 M 行
    const peek = document.createElement("div");
    peek.className = "fold-peek";
    if (plan.lineHead > 0) {
        peek.appendChild(makeCodeBlock(lines.slice(0, plan.lineHead).join("\n"), lang, 1));
    }
    const more = document.createElement("div");
    more.className = "peek-more";
    more.textContent = `...(已折叠 ${plan.hidden} 行 · 点顶栏展开)`;
    peek.appendChild(more);
    if (plan.lineTail > 0) {
        const start = lines.length - plan.lineTail + 1;
        peek.appendChild(makeCodeBlock(lines.slice(-plan.lineTail).join("\n"), lang, start));
    }
    host.appendChild(peek);
    return host;
}

/**
 * 可折叠的 markdown 正文(按源文本行裁头尾)
 *   以前整篇是一个 .fold-unit ⇒ write:2:3 会把唯一单元当成"头 2 行"永远显示
 */
function buildFoldMarkdown(bubble: HTMLElement, text: string): HTMLElement {
    const raw = text.replace(/\n$/, "");
    const lines = raw.split("\n");
    const tool = bubble.dataset.tool ?? "";
    const plan = planFold(tool, lines.length, true, false);

    const host = document.createElement("div");
    host.className = "fold-md";

    const full = document.createElement("div");
    full.className = "md-in-tool";
    renderMarkdown(full, text);
    host.appendChild(full);

    if (plan.hidden === 0) return host;
    full.classList.add("fold-full");

    const peek = document.createElement("div");
    peek.className = "fold-peek";
    if (plan.lineHead > 0) {
        const head = document.createElement("div");
        head.className = "md-in-tool";
        renderMarkdown(head, lines.slice(0, plan.lineHead).join("\n"));
        peek.appendChild(head);
    }
    const more = document.createElement("div");
    more.className = "peek-more";
    more.textContent = `...(已折叠 ${plan.hidden} 行 · 点顶栏展开)`;
    peek.appendChild(more);
    if (plan.lineTail > 0) {
        const tail = document.createElement("div");
        tail.className = "md-in-tool";
        renderMarkdown(tail, lines.slice(-plan.lineTail).join("\n"));
        peek.appendChild(tail);
    }
    host.appendChild(peek);
    scheduleHighlight();
    return host;
}

/** 把一段文本按[文件扩展名]选渲染方式画进结果区 */
function renderFileBody(bubble: HTMLElement, text: string, isError: boolean): void {
    const host = ensureResultHost(bubble);
    host.classList.toggle("error", !!isError);
    const body = host.querySelector(".result-body") as HTMLElement;
    body.innerHTML = "";
    const filePath = isError ? "" : (bubble.dataset.path ?? "");

    // ① Markdown → 复用正文渲染器；折叠按[源文本行]裁头尾，不能把整篇当一个单元
    if (/\.(md|markdown|mdx)$/i.test(filePath)) {
        body.appendChild(buildFoldMarkdown(bubble, text));
    } else {
        // ② 认得出语言 → 构造正文同款 code-block(scheduleHighlight 会自动上色)
        const lang = isError ? "" : langFromPath(filePath);
        if (lang) {
            body.appendChild(buildFoldCode(bubble, text, lang));
            scheduleHighlight();
        } else {
            // ③ 其他 / 出错 → 等宽纯文本
            body.appendChild(buildTextPart(text, bubble.dataset.tool ?? ""));
        }
    }
    refold(bubble);
    scrollToBottom();
}

/** 取 parts 里的第一段文本 */
function textOf(parts: unknown[]): string {
    for (const p of parts ?? []) {
        if ((p as { type?: string })?.type === "text") return (p as { text?: string }).text ?? "";
    }
    return "";
}

/** 路径 → shiki 语言 id(认不出就返回扩展名 交给注册表兜底)*/
function langFromPath(p: string): string {
    const m = /\.([A-Za-z0-9]+)$/.exec(p);
    if (!m) return "";
    const ext = m[1].toLowerCase();
    return LANG_ALIAS[ext] ?? ext;
}

/**
 * B38:edit → 用 pi 给的 unified diff(details.patch)
 * 数据里还有 details.diff(紧凑版)和 firstChangedLine 我们用 patch(有删除行 )
 */
export function renderDiffDetails(bubble: HTMLElement, details: unknown): void {
    const patch = (details as { patch?: unknown } | null)?.patch;
    if (typeof patch !== "string" || !patch.trim()) return;

    const host = ensureResultHost(bubble);
    const body = host.querySelector(".result-body") as HTMLElement;
    body.textContent = "";

    const box = document.createElement("div");
    box.className = "diff-box";

    // B43:折叠单元 = [一段上下文 + 紧接的一处改动]= "一段"
    //
    // [为什么不能只把"增删行"当单元](用户实测截图 )
    //   只折增删行 ⇒ 它前后的上下文行[接在一起]⇒ 行号看着乱跳(10 → 15)
    //     而增删行本身是对的("红绿灯听规矩 原文乱跳")
    //   ⇒ 单元必须连[它前面的上下文]一起折 剩下的内容才依然连续
    //
    // [为什么不是 patch 的 hunk]
    //   hunk 是 diff 算法的分组(距离近就合并 5 处改动可能全在一个 hunk 里)
    //   而用户感知的"一处修改"= 一段连续 - 行 + 紧接着一段连续 + 行
    //
    // 结构:hunk(分组容器)> 多个 .diff-seg(折叠单元)尾部上下文单独放
    let hunk: HTMLElement | null = null;
    /** 攒着的上下文行(还不知道后面有没有改动 有就归入下一段 )*/
    let pending: HTMLElement[] = [];
    /** 当前段(一旦出现改动行就建 后续增删行都进它 )*/
    let seg: HTMLElement | null = null;
    let newLine = 0;
    let oldLine = 0;

    const host2 = (): HTMLElement => hunk ?? box;

    /** 把攒着的上下文倒进某个容器(段的顺序 = 上下文 → 改动 )*/
    const dumpPending = (into: HTMLElement): void => {
        for (const c of pending) into.appendChild(c);
        pending = [];
    };

    /**
     * 段的边界规则(用户定的 就一句话):
     *
     *     一个单元 = [上文]+ [红绿改动块]+ [下文]
     *
     * [怎么切]
     *   · 攒着的上下文(pending)⇒ 归入[接下来那个改动]所在的新段(= 下文的上文 )
     *   · 但[hunk 交界]是个硬边界 ⇒ 交界处残留在 pending 里的上下文
     *     属于[上一个段的下文]⇒ 要收回给上一个段
     *
     * [两个错误版本(都踩过)]
     *   ① `dumpPending(host2())`  ⇒ 上下文[不属于任何段]⇒ 折不掉,永远露着
     *   ② `flushPendingAsSeg()`   ⇒ 上下文[自成一段]⇒ 用户:"你把下文切成
     *      一个单独的单位上报了是吧?这肯定不对啊"(截图里 51-54 就是它 )
     */
    let lastSeg: HTMLElement | null = null;

    for (const raw of patch.replace(/\n$/, "").split("\n")) {
        if (raw.startsWith("--- ") || raw.startsWith("+++ ")) continue;

        const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
        if (m) {
            // hunk 交接 ⇒ 残留的上下文是[上一段的下文]⇒ 收回给上一段
            if (pending.length) {
                if (lastSeg) dumpPending(lastSeg);
                else dumpPending(host2());
            }
            seg = null;
            oldLine = Number(m[1]);
            newLine = Number(m[2]);
            hunk = document.createElement("div");
            hunk.className = "diff-hunk";
            const head = document.createElement("div");
            head.className = "diff-hunk-head";
            head.textContent = raw;
            hunk.appendChild(head);
            box.appendChild(hunk);
            continue;
        }

        const kind = raw.startsWith("+") ? "add" : raw.startsWith("-") ? "del" : "ctx";
        const line = document.createElement("div");
        line.className = "diff-line " + kind;
        const ln = document.createElement("span");
        ln.className = "diff-ln";
        if (kind === "add") {
            ln.textContent = String(newLine++);
        } else if (kind === "del") {
            ln.textContent = String(oldLine++);
        } else {
            ln.textContent = String(newLine++);
            oldLine++;
        }
        const lc = document.createElement("span");
        lc.className = "diff-lc";
        lc.textContent = raw;
        line.append(ln, lc);

        if (kind === "ctx") {
            // 上下文行 ⇒ [当前段到此结束]
            //   (原来写的是"把它塞进当前段"结果整个 hunk 变成一个段 ⇒ segs=1 )
            //   后续的上下文先攒着 - 若后面又有改动,它们就是新段的开头
            seg = null;
            pending.push(line);
            continue;
        }

        // 增删行 ⇒ 开一个新段(折叠单元 )攒的上下文当它的开头
        if (!seg) {
            seg = document.createElement("div");
            seg.className = "diff-seg fold-seg";
            dumpPending(seg);
            host2().appendChild(seg);
            lastSeg = seg; // 记住它(hunk 交界处要把上文收回来 )
        }
        seg.appendChild(line);
    }
    // 收尾:最后一处改动之后的上下文 ⇒ 它是[最后一段的下文]
    if (pending.length) {
        if (lastSeg) dumpPending(lastSeg);
        else dumpPending(host2());
    }
    body.appendChild(box);
    bubble.dataset.hasDiff = "1";
    refold(bubble);
    scrollToBottom();
}

/**
 * 按折叠规则重画内容区(每次渲染后调 幂等)
 * .fold-unit = 固定单元(命令行 / 参数行).part-text 自己管行级裁剪
 */
function refold(bubble: HTMLElement): void {
    const wrap = bubble.closest(".bubble-wrap");
    const hoverOpen = wrap instanceof HTMLElement && wrap.dataset.hoverOpen === "true";
    const collapsed = bubble.dataset.open !== "true" && !hoverOpen;
    const body = (bubble.querySelector(".tool-body") as HTMLElement | null) ?? bubble;
    body.classList.toggle("fold-collapsed", collapsed);
    const tool = bubble.dataset.tool ?? "";
    if (tool === "bash") {
        // bash: 命令行行 + 输出行 = 一条整体行序列(命令和结果都在同一个块里裁头尾)
        applyBashFold(body, tool, collapsed);
    } else {
        applyFold(body, tool, collapsed);
    }
    // B41:代码块过宽就缩字号(收起版和展开版都要量 两者的宽度不同)
    fitCodeBlocks(body);
}

/** 工具状态:转圈(running)/ 勾(ok)/ 叉(error) */
export function setToolState(bubble: HTMLElement, state: string): void {
    let el = bubble.querySelector(".tool-state") as HTMLElement | null;
    if (!el) {
        el = document.createElement("span");
        el.className = "tool-state";
        const toggle = bubble.querySelector(".head-toggle");
        if (toggle) toggle.appendChild(el);
    }
    el.className = "tool-state " + state;
    el.textContent = state === "running" ? "" : state === "error" ? "" : "";
}

/**
 * 参数 → 键值对列表(通用渲染)
 * 用 grid 布局:多行值的续行会自动对齐到第二列
 * (比一坨原始 JSON 字符串好读得多)
 */
export function renderArgs(bubble: HTMLElement, args: unknown): void {
    // B38:bash → 画成[终端命令行](不走通用键值对 )
    //   实测依据:bash 的参数[只有一个 command]
    //     {"command": "ls --color=always -la ..."}
    //   ⇒ 走通用 grid 会渲染成 `command │ ls ...` 一点都不像终端
    if (bubble.dataset.tool === "bash") {
        renderBashCall(bubble, args);
        return;
    }
    // B38:read / write / edit → 参数区就是一张[路径行](不是键值对)
    if (
        bubble.dataset.tool === "read" ||
        bubble.dataset.tool === "write" ||
        bubble.dataset.tool === "edit"
    ) {
        renderPathLine(bubble, args);
        return;
    }

    const host = bubble.querySelector(".tool-args") as HTMLElement | null;
    if (!host) return;
    host.innerHTML = "";
    if (args === undefined || args === null) return;
    if (typeof args !== "object" || Array.isArray(args)) {
        host.textContent = JSON.stringify(args, null, 2);
        return;
    }
    const entries = Object.entries(args as Record<string, unknown>);
    if (!entries.length) {
        host.textContent = "(无参数)";
        return;
    }
    for (const [k, v] of entries) {
        const row = document.createElement("div");
        row.className = "arg-row fold-unit"; // 每个参数 = 一个折叠单元

        // B38:不再做每行的折叠箭头 折叠统一交给顶栏(用户定的)
        const key = document.createElement("span");
        key.className = "arg-key";
        key.textContent = k;

        const val = document.createElement("span");
        val.className = "arg-val";
        val.textContent = typeof v === "string" ? v : JSON.stringify(v, null, 2);

        row.append(key, val);
        host.appendChild(row);
    }
    refold(bubble);
}

/**
 * B38:bash → 终端命令行(不走通用键值对)
 *   实测:bash 参数只有一个 command 通用 grid 会画成 `command │ ls -la`
 * 提示符的目录用[前端记的当前 cwd]数据包里没有 cwd
 *   后果:切会话 / 改目录后,往上翻旧气泡的提示符是"现在的目录"
 */
function renderBashCall(bubble: HTMLElement, args: unknown): void {
    const host = bubble.querySelector(".tool-args") as HTMLElement | null;
    if (!host) return;
    host.innerHTML = "";

    const cmd = (args as { command?: unknown } | null)?.command;
    if (typeof cmd !== "string") {
        // 兜底:形状不对就退回纯 JSON
        host.textContent = JSON.stringify(args ?? null, null, 2);
        return;
    }

    // 多行命令(heredoc / 重定向 / 脚本)按[行]拆成多个折叠单元:
    //   以前整段 = 1 个单元 → 折叠规则只能整块裁(头尾行说不上话)
    //   现在每行 1 个单元: bash:1:0 收起只剩第一行; bash:1:1 能把收尾的 EOF 留住
    const lines = commandLines(cmd);
    lines.forEach((text, i) => {
        const line = document.createElement("div");
        line.className = i === 0 ? "term-line" : "term-line term-cont";
        if (i === 0) {
            const prompt = document.createElement("span");
            prompt.className = "term-prompt";
            prompt.textContent = (ui.cwdShort || "~") + " ❯";
            line.appendChild(prompt);
        }
        const code = document.createElement("span");
        code.className = "term-cmd";
        code.textContent = text;
        line.appendChild(code);
        host.appendChild(line);

        void highlightShellInto(code, text); // 异步上色,失败保持纯文本
    });
    // B38:摘要行的命令主体由[宿主]解析后推来(见 showCmdChips)
    refold(bubble);
}

/**
 * 填摘要行:命令主体(等级色 + emoji)
 * 命令数组由宿主用 bash-parser 解析好推来 前端不碰语法
 */
export function showCmdChips(bubble: HTMLElement, commands: string[]): void {
    if (!commands.length) return;
    setToolMeta(
        bubble,
        commands.map((name) => {
            const { level, emoji } = levelOf(name);
            const span = document.createElement("span");
            span.className = "cmd-chip";
            span.style.color = LEVEL_COLOR[level];
            span.textContent = `${emoji} ${name}`;
            span.title = `${name}(${level})`;
            return span;
        }),
    );
}

/** 在工具气泡上[取得或创建]结果区(含可折叠头部) */
export function ensureResultHost(bubble: HTMLElement): HTMLElement {
    let host = bubble.querySelector(".tool-result") as HTMLElement | null;
    if (host) return host;
    host = document.createElement("div");
    host.className = "tool-result";

    // B38:不再建"结果"折叠头 折叠统一由顶栏控(见 refold)
    const body = document.createElement("div");
    body.className = "result-body";

    host.appendChild(body);
    // 必须加进 .tool-body(直接加在 .bubble 上会跑到 padding 之外 )
    (bubble.querySelector(".tool-body") || bubble).appendChild(host);
    return host;
}

/**
 * 结果 → 按 content 元素的 type 分发渲染(通用,不丢字段)
 * · text  → 等宽文本(保留换行)
 * · image → <img data:...>
 * · 其他  → 原始 JSON 兜底
 *
 * streaming=true 时用于[执行中]的实时输出(累积全文 → 每次整块替换 )
 */
export function renderResultParts(
    bubble: HTMLElement,
    parts: unknown[],
    isError: boolean,
    streaming?: boolean,
): void {
    // B38:read / write 走专用渲染(按扩展名选 Markdown / 代码高亮 / 纯文本)
    const tool = bubble.dataset.tool ?? "";
    if (tool === "read" || tool === "write") {
        renderFileResult(bubble, parts, !!isError);
        return;
    }
    // B38:edit 的 diff 在 details 里(toolExecEnd 时渲染)
    //   它的 content 只是一句 "Successfully replaced..." → 不要覆盖 diff
    if (tool === "edit" && bubble.dataset.hasDiff) return;

    const host = ensureResultHost(bubble);
    host.classList.toggle("error", !!isError && !streaming);
    const body = host.querySelector(".result-body") as HTMLElement;
    body.innerHTML = "";
    // bash: 命令(带 cwd 提示符)与输出之间加一行绿色分隔标记 >>>
    if (tool === "bash" && Array.isArray(parts) && parts.length > 0) {
        const sep = document.createElement("div");
        sep.className = "term-out-line term-sep";
        sep.textContent = ">>>>>";
        body.appendChild(sep);
    }
    for (const p of parts || []) {
        const t = (p as { type?: string } | null)?.type;
        if (t === "text") {
            const text = (p as { text?: string }).text ?? "";
            body.appendChild(
                tool === "bash" ? buildBashOutput(text) : buildTextPart(text, tool),
            );
        } else if (t === "image") {
            const img = document.createElement("img");
            img.className = "part-image";
            img.alt = "图像输出";
            const mime = (p as { mimeType?: string }).mimeType || "image/png";
            const data = (p as { data?: unknown }).data;
            if (typeof data === "string") img.src = "data:" + mime + ";base64," + data;
            body.appendChild(img);
        } else {
            const pre = document.createElement("pre");
            pre.className = "part-unknown";
            pre.textContent = JSON.stringify(p, null, 2);
            body.appendChild(pre);
        }
    }
    // 决定这个结果区“有精简版”(CSS 靠 .part-text[data-peek] 判断 )
    //   B38:不再往 .tool-result 上写 dataset.peek 没人读了

    // 流式中还没输出(第 1 个 update 是空的)→ 留空,不要显示"(无输出)"
    if (!body.childElementCount) body.textContent = streaming ? "" : "(无输出)";
    refold(bubble);
    scrollToBottom();
}
/** 气泡 → 数据(弱引用:气泡销毁自动回收)*/
const toolDataMap = new WeakMap<HTMLElement, ToolData>();

/** 取一个气泡当前的数据(调试用)*/
export function getToolData(bubble: HTMLElement): ToolData | undefined {
    return toolDataMap.get(bubble);
}

/**
 * B39:工具气泡的[唯一]填充入口
 *
 * 为什么要有它:以前[实时 patch 流]和[snapshot 全量重放]各写了一套填充逻辑
 *   ⇒ 每加一个特性都要写两遍 且总有一条会漏
 *     (cmdCache 漏了 snapshot ⇒ 改配置后摘要行消失;details 同理)
 * 现在两条路都调这里 ⇒ 不可能再漏
 *
 * 内部各渲染函数都是幂等的(先清空再填)所以可以随便重复调
 * undefined 的字段会被忽略 不会清掉已有的值
 *   (snapshot 里 resultParts 为 undefined 不代表要抹掉流式内容)
 */
export function fillToolBubble(bubble: HTMLElement, patch: ToolData): void {
    const data: ToolData = { ...toolDataMap.get(bubble) };
    for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined) (data as Record<string, unknown>)[k] = v;
    }
    toolDataMap.set(bubble, data);

    // ── 顺序有讲究 ──
    // ① 摘要行(只要有就画 与其它字段无关)
    if (data.commands) showCmdChips(bubble, data.commands);
    // ② 参数
    if (data.args !== undefined) renderArgs(bubble, data.args);
    // ③ 结果(最终结果优先于流式内容)
    const parts = data.resultParts ?? data.partialParts;
    if (parts !== undefined) {
        renderResultParts(bubble, parts, data.resultIsError === true, data.resultParts === undefined);
    }
    // ④ diff(必须在 ③ 之后:它清掉 result-body 并打 hasDiff 标记挡住后续覆盖)
    if (data.details !== undefined) renderDiffDetails(bubble, data.details);
    // ⑤ 状态
    if (
        data.resultIsError !== undefined ||
        data.executing !== undefined ||
        data.resultParts !== undefined ||
        data.partialParts !== undefined
    ) {
        setToolState(bubble, data.resultIsError ? "error" : data.executing ? "running" : "ok");
    }
}


/**
 * 建一个文本 part
 *
 * B38 行级折叠:收起时只显示头 N 行 + 尾 M 行(规则由 toolFold 给)
 *   用[两份 DOM]而不是重新渲染 - 切换时只是 CSS 切显示
 *   它不进 .fold-unit 自己管自己(见 applyFold 的注释)
 */
/**
 * bash 输出 → 每行一个 .term-out-line(供统一行折叠裁头尾)
 *   ANSI 颜色按行解析(保留样式), 普通文本直接 textContent
 */
function buildBashOutput(text: string): HTMLElement {
    const box = document.createElement("div");
    box.className = "part-text bash-out";
    const norm = text.replace(/\n$/, "");
    if (!norm) return box;

    if (hasAnsi(text)) {
        for (const line of splitAnsiLines(norm)) {
            const row = document.createElement("div");
            row.className = "term-out-line";
            appendAnsiLines(row, [wrapToolOutputAnsi(line)]);
            box.appendChild(row);
        }
        return box;
    }
    for (const line of norm.split("\n")) {
        const row = document.createElement("div");
        row.className = "term-out-line";
        row.textContent = wrapToolOutputLine(line);
        box.appendChild(row);
    }
    return box;
}

function buildTextPart(text: string, tool: string): HTMLElement {
    const el = document.createElement("div");
    el.className = "part-text";

    // 带 ANSI 颜色序列的终端输出: 解析成带样式片段来画(不然显示乱码)
    const styled = hasAnsi(text);
    const plain = styled ? stripAnsi(text) : text;

    // 去掉[末尾那一个换行]- 否则 split 会多出一个空元素
    //   ⇒ 尾 3 行实际只显示 2 行(用户实测报的)
    const norm = plain.replace(/\n$/, "");
    // 单行过长时切段加 ... 换行（不改变源行数，折叠仍按源行数算）
    const lines = norm.split("\n").map((line) => wrapToolOutputLine(line));
    const ansiLines = styled
        ? splitAnsiLines(text.replace(/\n$/, "")).map((line) => wrapToolOutputAnsi(line))
        : null;
    const plan = planFold(tool, lines.length, true, tool === "bash");

    /** 往一个容器里写整段/几行(按是否 ANSI 决定走解析还是纯文本) */
    const fill = (target: HTMLElement, fromLine?: number, toLine?: number): void => {
        const chunk = fromLine === undefined || toLine === undefined
            ? lines
            : lines.slice(fromLine, toLine);
        if (ansiLines) {
            const chunkAnsi = fromLine === undefined || toLine === undefined
                ? ansiLines
                : ansiLines.slice(fromLine, toLine);
            appendAnsiLines(target, chunkAnsi);
        } else {
            target.textContent = chunk.join("\n");
        }
    };

    // 不需要裁(行数不够 / 规则是 all)→ 就一份全文
    if (plan.hidden === 0) {
        fill(el);
        return el;
    }

    // ── 全文(展开时用)──
    const full = document.createElement("div");
    full.className = "part-full";
    fill(full);

    // ── 精简版(收起时用):头 + 提示 + 尾 ──
    const peek = document.createElement("div");
    peek.className = "part-peek";
    if (plan.lineHead > 0) {
        const h = document.createElement("div");
        fill(h, 0, plan.lineHead);
        peek.appendChild(h);
    }
    const more = document.createElement("div");
    more.className = "peek-more";
    more.textContent = `...(已折叠 ${plan.hidden} 行 · 点顶栏展开)`;
    peek.appendChild(more);
    if (plan.lineTail > 0) {
        const t = document.createElement("div");
        fill(t, lines.length - plan.lineTail, lines.length);
        peek.appendChild(t);
    }

    el.dataset.peek = "true"; // CSS 靠它决定“收起时显示 peek”
    el.append(full, peek);
    return el;
}
