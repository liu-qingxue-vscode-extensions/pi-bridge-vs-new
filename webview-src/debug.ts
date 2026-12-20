/**
 *  为什么是 .js 不是 .ts?
 *     它是纯 DOM 脚本(没有类型需求 )
 *     而且恢复时要[逐字保真]改成 TS 会引入没必要的改动
 *     esbuild 两者都吃 tsconfig.webview.json 只查 .ts 不冲突
 *
 * 宿主 = src/view/debug
 * [消息协议]
 *   宿主 → 前端:{ kind:"debug", payload, ts }        普通条目(原始数据包 )
 *                { kind:"debug-fold", label, count, ts } 折叠条目(被忽略的,只计数 )
 *                { kind:"debug-clear" }                  清空(改设置后重放前先清 )
 *   前端 → 宿主:debug-ready(我刚打开,把缓冲刷给我 )
 *                clear(清空你的环形缓冲 )
 *                export(导出成 JSON )
 */
import { post } from "./TS/post";
import { escapeHtml } from "./TS/util"
import { DebugMessage } from "../pub-type/backend-msg";
import { PiAllEvent } from "../pub-type/pi-event";
import { needEl } from "./TS/get-dom";
const logEl = needEl("log");
const countEl = needEl("count");
let count = 0;
/** 是否跟随最新(用户往上翻时自动关闭; 回到底部附近再恢复) */
let followTail = true;
logEl.addEventListener("scroll", () => {
    followTail = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 40;
});
function followIfNeeded(): void {
    if (followTail) logEl.scrollTop = logEl.scrollHeight;
}

// ===== 分类:决定色条颜色(一眼看出这是哪类事件)=====
function categorize(type: PiAllEvent["type"]) {
    if (!type) return "other";
    if (type === "stderr") return "error";
    if (type.startsWith("message_update")) return "stream"; // 流式增量(高频)
    if (type.startsWith("message_")) return "message"; // 消息边界
    if (type.startsWith("extension_")) return "extension"; // pi 扩展请求
    if (type.startsWith("tool")) return "tools"; // 工具调用
    if (type.startsWith("agent_") || type.startsWith("turn_")) return "lifecycle";
    return "other";
}

// ===== JSON 语法高亮 =====
// 一次正则扫描所有 token(多次 replace 会互相破坏,这里一次搞定)
function highlightJson(obj: PiAllEvent) {
    const s = escapeHtml(JSON.stringify(obj, null, 2));
    return s.replace(
        /("(?:\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g,
        (m) => {
            let cls = "n"; // 数字
            if (m.startsWith('"')) {
                cls = m.trim().endsWith(":") ? "k" : "s"; // key / 字符串
            } else if (m === "true" || m === "false") {
                cls = "b";
            } else if (m === "null") {
                cls = "x";
            }
            return '<span class="' + cls + '">' + m + "</span>";
        },
    );
}

function bumpCount() {
    count++;
    countEl.textContent = count + " 条";
}

/** 普通条目:一节完整车厢(时间戳 + 类型 + JSON 内容) */
function renderEntry(payload: PiAllEvent, ts: number) {
    const type = payload.type;
    const div = document.createElement("div");
    div.className = "entry";
    div.dataset.cat = categorize(type);
    div.innerHTML =
        '<div class="meta"><span class="ts">' +
        new Date(ts).toLocaleTimeString() +
        "</span>" +
        '<span class="kind">' +
        escapeHtml(type) +
        "</span></div>" +
        '<div class="j">' +
        highlightJson(payload) +
        "</div>";
    return div;
}

/**
 * 折叠条目:[同样是一节完整车厢]- 有自己的时间戳,不搭别人的车头
 *
 * label 可能是:[type] 或更细的 [type › 字段=值]
 * (后者来自 ignored 列表里的"路径=值"规则 - 这就是"更细的颗粒度" )
 */
function renderFolded(label: string, n: number, ts: number) {
    const div = document.createElement("div");
    div.className = "entry folded";
    const type = String(label).split(" › ")[0] as PiAllEvent["type"];
    div.dataset.cat = categorize(type); // 用 type 部分取色
    div.dataset.fold = label;
    div.innerHTML =
        '<div class="meta"><span class="ts">' +
        new Date(ts).toLocaleTimeString() +
        "</span>" +
        '<span class="kind">' +
        escapeHtml(label) +
        "</span>" +
        '<span class="fold-count">×' +
        n +
        "</span>" +
        '<span class="fold-hint">(已忽略,仅计数)</span></div>';
    return div;
}

// ===== 接收宿主消息 =====
window.addEventListener("message", (event) => {
    const msg: DebugMessage = event.data;

    if (msg.kind === "debug") {
        bumpCount();
        logEl.appendChild(renderEntry(msg.payload.event, msg.payload.ts));
        followIfNeeded();
        return;
    }

    if (msg.kind === "debug-fold") {
        const fold = msg.payload
        bumpCount();
        const last = logEl.lastElementChild;

        // 1. 判断 last 非空，且必须是 HTMLElement 才能用 dataset
        if (last instanceof HTMLElement && last.dataset.fold === fold.label) {
            // 同一折叠段 -> 只更新计数（时间戳保持段开始的时间）

            // 2. 查找到内部元素后，可能为空，所以要判空
            const countEl = last.querySelector(".fold-count");
            if (countEl) {
                countEl.textContent = "×" + fold.count;
            }
        } else {
            logEl.appendChild(renderFolded(fold.label, fold.count, fold.ts));
        }

        followIfNeeded();
        return;
    }

    // 宿主要求清空(改设置后重放历史时先清 → 避免重复累计 )
    if (msg.kind === "debug-clear") {
        logEl.innerHTML = "";
        count = 0;
        countEl.textContent = "0 条";
        followTail = true;
    }
});

needEl("clear")!.addEventListener("click", () => {
    logEl.innerHTML = "";
    count = 0;
    countEl.textContent = "0 条";
    followTail = true;
    // 通知宿主清空它的环形缓冲(否则关掉面板重开会把旧数据刷回来)
    post({ kind: "clear" });
});

// 导出:把宿主[环形缓冲]里的数据导出成 JSON 文件
needEl("export")!.addEventListener("click", () => {
    post({ kind: "export" });
});

// 通知扩展:调试板已打开,请把缓冲刷过来
post({ kind: "debug-ready" });
