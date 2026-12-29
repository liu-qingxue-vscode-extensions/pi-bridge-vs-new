/**
 * thinking.ts - 思考气泡(thinking_start / thinking_end 驱动)
 *
 * [它负责什么]
 *   · 历史（快照）思考块创建时一律收起；活跃块创建时展开
 *   · thinking_end 时把头部文案改成「已思考(用时 X 秒)」，并按配置决定新气泡是否收起
 */
import { messagesEl } from "./dom.js";
import { ui } from "./state.js";
import { createHead, enableBlockToggle, makeActions, scrollToBottom } from "./bubbles.js";
import { finishMarkdown } from "./markdown.js";
import { toggleBlockOpen } from "./hover-expand.js";
import { showContextMenu } from "./context-menu.js";
import { finishedThinkingOpen, initialThinkingOpen } from "./thinking/rules.js";
import {
    discardThinkingTranslation,
    finishAutoThinking,
    translateThinkingBubble,
} from "./thinking/translate.js";

export interface CreateThinkingOptions {
    /** 正在流式输出的活跃思考块；不传表示历史快照块（一律收起） */
    active?: boolean;
}

/** 建思考气泡(可折叠:点头部切展开/收起) */
export function createThinkingBubble(label?: string, opts?: CreateThinkingOptions): HTMLElement {
    // 包 wrapper(与正文/工具同构 )
    const wrap = document.createElement("div");
    wrap.className = "bubble-wrap thinking";

    const div = document.createElement("div");
    div.className = "bubble thinking";
    const active = opts?.active === true;
    div.dataset.thinkDone = active ? "false" : "true";
    div.dataset.open = initialThinkingOpen(active) ? "true" : "false";

    const toggle = (): void => {
        toggleBlockOpen(div);
        // 收起思考块 → 丢弃翻译结果并还原原文
        if (div.dataset.open !== "true") discardThinkingTranslation(div);
    };
    // 整块点击 = 折叠/展开(和工具块同一套)
    enableBlockToggle(div, toggle);
    // 悬停展开被收起时同样丢弃翻译（与点击收起一致）
    wrap.addEventListener("pi-hover-expand", (e) => {
        const detail = (e as CustomEvent<{ open?: boolean }>).detail;
        if (detail?.open === false) discardThinkingTranslation(div);
    });

    // 右键翻译（翻译开关开启、思考块已完整且展开时提供）
    div.addEventListener("contextmenu", (e) => {
        if (!ui.translateEnabled || div.dataset.thinkDone !== "true" || div.dataset.open !== "true") return;
        showContextMenu(e, [{ label: "翻译", onClick: () => translateThinkingBubble(div) }]);
    });

    const head = createHead(label || "正在思考...", toggle);
    head.querySelector(".head-label")!.classList.add("think-label");
    // 箭头与延伸线之间预留固定状态位：翻译请求在途时显示「翻译 + 转圈」
    const toggleBtn = head.querySelector<HTMLElement>(".head-toggle");
    if (toggleBtn) {
        const status = document.createElement("span");
        status.className = "think-translate-status";
        status.dataset.active = "false";
        const statusText = document.createElement("span");
        statusText.className = "think-translate-status-text";
        statusText.textContent = "翻译";
        const spinner = document.createElement("span");
        spinner.className = "think-translate-spinner";
        status.append(statusText, spinner);
        toggleBtn.appendChild(status);
    }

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

/**
 * 思考块封口（幂等）：可被 thinking_end / 正文/工具开始 / message_end 调用。
 * 只对尚未封口的活跃思考块生效，避免把历史或已封口气泡重复处理。
 */
export function markThinkDone(): void {
    const bubble = ui.lastThinkBubble;
    if (!bubble || !bubble.isConnected) return;
    if (bubble.dataset.thinkDone === "true") return;
    const sec = ui.thinkStartAt ? ((Date.now() - ui.thinkStartAt) / 1000).toFixed(1) : null;
    const label = bubble.querySelector(".think-label");
    if (label) label.textContent = sec ? `已思考(用时 ${sec} 秒)` : "已思考";
    const body = bubble.querySelector<HTMLElement>(".think-body");
    if (body) finishMarkdown(body);
    // 思考结束 → 标记完整并按配置的默认规则收起或保持展开
    bubble.dataset.thinkDone = "true";
    const open = finishedThinkingOpen(ui.defaultThinkCollapsed);
    bubble.dataset.open = open ? "true" : "false";
    if (!open) discardThinkingTranslation(bubble);
    else finishAutoThinking(bubble);
    ui.thinkStartAt = 0;
}
