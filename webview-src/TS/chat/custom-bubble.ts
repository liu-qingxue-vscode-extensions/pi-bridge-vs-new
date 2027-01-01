/**
 * custom-bubble.ts - 扩展注入的自定义消息(custom_message / message role=custom)
 *
 * [它是什么]
 *   pi 扩展通过 pi.sendMessage({ customType, content, display:true }) 塞进上下文的
 *   消息(例: my_pi_plugin 切换模式/切换目录范围时的提示)。
 *   它既进 LLM 上下文, 也会落盘为会话文件里的 type=custom_message 条目。
 *
 * [渲染形态]
 *   对齐 pi TUI 的 CustomMessageComponent: [customType] 标签 + Markdown 正文
 *   display=false 的在事件层就被过滤掉了(只是上下文注入, 不该显示)
 */
import { messagesEl } from "./dom.js";
import { createHead, enableBlockToggle, makeActions, scrollToBottom } from "./bubbles.js";
import { appendMarkdown, finishMarkdown } from "./markdown.js";
import { toggleBlockOpen } from "./hover-expand.js";
import { consumeProposalOutcomeCustom } from "./proposal-outcome.js";

export interface CustomData {
    customType: string;
    text: string;
    time?: string;
    customDetails?: unknown;
}

/** 建一个自定义消息气泡(实时 patch 与快照重放共用) */
export function createCustomBubble(data: CustomData): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "bubble-wrap custom";

    const div = document.createElement("div");
    div.className = "bubble custom";
    div.dataset.customType = data.customType;
    // 跟压缩框一样：默认折起来，只有点击展开才看全文
    div.dataset.open = "false";

    const toggle = (): void => {
        toggleBlockOpen(div);
    };
    const head = createHead(`[${data.customType}]`, toggle);
    const label = head.querySelector(".head-label");
    label?.classList.add("custom-label");
    if (data.time && label instanceof HTMLElement) label.title = data.time;

    const body = document.createElement("div");
    body.className = "custom-body md";

    div.appendChild(head);
    div.appendChild(body);
    enableBlockToggle(div, toggle);
    wrap.appendChild(div);
    wrap.appendChild(makeActions(div));

    appendMarkdown(body, data.text);
    finishMarkdown(body);

    messagesEl.appendChild(wrap);
    if (data.customDetails !== undefined) {
        consumeProposalOutcomeCustom(data.customType, data.customDetails);
    }
    scrollToBottom();
    return wrap;
}
