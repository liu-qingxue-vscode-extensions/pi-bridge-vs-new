/**
 * thinking.ts - 思考气泡(thinking_start / thinking_end 驱动)
 *
 * [它负责什么]
 *   · 建思考气泡(可折叠;默认是否收起由设置决定 )
 *   · thinking_end 时把头部文案改成「已思考(用时 X 秒)」
 */
import { messagesEl } from "./dom.js";
import { ui } from "./state.js";
import { createHead, enableBlockToggle, makeActions, scrollToBottom } from "./bubbles.js";
import { finishMarkdown } from "./markdown.js";
import { toggleBlockOpen } from "./hover-expand.js";

/** 建思考气泡(可折叠:点头部切展开/收起) */
export function createThinkingBubble(label?: string): HTMLElement {
    // 包 wrapper(与正文/工具同构 )
    const wrap = document.createElement("div");
    wrap.className = "bubble-wrap thinking";

    const div = document.createElement("div");
    div.className = "bubble thinking";
    div.dataset.open = ui.defaultThinkCollapsed ? "false" : "true";

    const toggle = (): void => {
        toggleBlockOpen(div);
    };
    // 整块点击 = 折叠/展开(和工具块同一套)
    enableBlockToggle(div, toggle);

    const head = createHead(label || "正在思考...", toggle);
    head.querySelector(".head-label")!.classList.add("think-label");

    const body = document.createElement("div");
    body.className = "think-body";
    div.appendChild(head);
    div.appendChild(body);
    wrap.appendChild(div);
    // 动作区(用户实测报的:思考气泡也要有克隆/分叉 )
    //   它是不是“组尾”由 refreshForkButtons 事后判定
    wrap.appendChild(makeActions(div));
    messagesEl.appendChild(wrap);
    scrollToBottom();
    ui.lastThinkBubble = div; // 记气泡本体(改文案时用 )
    return div;
}

/** 思考结束 → 把头部改成「已思考(用时 X 秒)」+ 封掉 MD 尾块(公式等 rich 排版生效) */
export function markThinkDone(): void {
    if (!ui.lastThinkBubble) return;
    const sec = ui.thinkStartAt ? ((Date.now() - ui.thinkStartAt) / 1000).toFixed(1) : null;
    const label = ui.lastThinkBubble.querySelector(".think-label");
    if (label) label.textContent = sec ? `已思考(用时 ${sec} 秒)` : "已思考";
    const body = ui.lastThinkBubble.querySelector<HTMLElement>(".think-body");
    if (body) finishMarkdown(body);
}
