/**
 * apply.ts - 宿主消息总入口（薄桥）
 *
 * 职责收束为三件事：
 *   ① 绑定窗口尺寸监听（代码块过宽缩放）
 *   ② 绑定 window message 监听，把消息依次交给领域 handler
 *   ③ 保持原入口 setupHostBridge 供 chat.ts 启动
 *
 * 具体协议处理：
 *   · protocol/host-config.ts  配置/状态类消息
 *   · protocol/host-chat.ts    聊天流/交互/队列/工具摘要类消息
 *   · protocol/patches/*.ts    ChatPatch 气泡/工具/通知处理
 *   · protocol/replay.ts       快照重放与配置变化重画
 *   · protocol/rules.ts        纯规则（已转为单测）
 */
import { messagesEl } from "./dom.js";
import { fitCodeBlocks } from "./code-fit.js";
import { handleConfigHost } from "./protocol/host-config.js";
import { handleChatHost } from "./protocol/host-chat.js";
import type { BackendMessage } from "../../../pub-type/backend-msg.js";

const hostHandlers = [handleConfigHost, handleChatHost];

/** 绑定宿主消息监听(入口调用一次 ) */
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
        if (!data || typeof data !== "object" || typeof (data as { kind?: unknown }).kind !== "string") return;
        for (const handler of hostHandlers) {
            if (handler(data)) return;
        }
    });
}
