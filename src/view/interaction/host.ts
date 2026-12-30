/**
 * interaction-host - 交互面板的接线(host)
 *
 * [它负责什么]
 *   把两端接起来:
 *     · pi 事件流里"需要回复"的 4 种 extension_ui_request → 交互面板(编辑器区)
 *     · 面板/侧栏的答复 → pi.reply(直接写 stdin, pi 不回执)
 *     · 队列变化 → 侧栏的 interactionHint 提示条
 *
 * [不归它的]
 *   notify / setStatus 等 → 交给 format 层(toChatPatch)变通知, handleEvent 返回 false
 *   内部请求(pi-bridge: 前缀, 给 in-pi 扩展用的) → 尚未接(见 docs/PORTING.md)
 */
import type { ChatPost } from "../chat/chat-post.js";

import * as vscode from "vscode";
import { InteractionPanel, type UiRes } from "./index.js";
import type { PiClient } from "../../pi/client.js";
import type { PiAllEvent } from "../../types/pi-type.js";
import type { UiReq } from "../../../pub-type/backend-interaction-msg.js";
import { parseToolPicker } from "../../bridge/tool-picker.js";
import {
    WAIT_TRANSLATE_GATE_CONFIG,
    isWaitTranslateGateTitle,
    shouldHoldToolResultForTranslation,
} from "../../bridge/translate-gate.js";
import { vsSettings } from "../../vs-settings.js";
import { createVSLogger } from "../../logger.js";

const log = createVSLogger("interaction-host");

type SidebarUiResponse = {
    id: string;
    value?: string;
    confirmed?: boolean;
    cancelled?: boolean;
};

export class InteractionHost {
    private readonly panel: InteractionPanel;
    /** 本地任务(命令参数收集)的答复分流器: 返回 true = 已被消费 */
    private localReplyHandler: ((id: string, res: UiRes) => boolean) | null = null;
    /** 交互页“本轮交互提交后立即中断”回调（main 接到 ChatHost 的延迟中断登记） */
    private interruptAfterHandler: (() => void | Promise<void>) | null = null;
    /** 待答队列变化 → 宿主同步顶栏「请求交互中」 */
    private pendingObserver: ((pending: UiReq | null) => void) | null = null;
    /** 前端思考翻译是否正在进行 */
    private thinkingTranslationBusy = false;
    /** 当前展示中的「等待思考翻译」确认请求 id */
    private readonly waitTranslateGateIds = new Set<string>();

    constructor(
        extensionUri: vscode.Uri,
        private readonly pi: PiClient,
        /** 向侧栏推消息(interactionHint) */
        private readonly postChat: ChatPost,
        /** 面板关闭后 → 焦点回聊天输入框 */
        onClosed: () => void,
    ) {
        this.panel = new InteractionPanel(
            extensionUri,
            (id, res, from) => this.reply(id, res, from),
            () => this.pushHint(),
            onClosed,
            () => {
                if (this.interruptAfterHandler) return this.interruptAfterHandler();
                log.warn("交互页请求本轮后中断，但 interruptAfterHandler 尚未注册");
            },
        );
    }

    /** 注册交互页“本轮交互提交后立即中断”的延迟中断登记回调 */
    setInterruptAfterHandler(handler: () => void | Promise<void>): void {
        this.interruptAfterHandler = handler;
    }

    /** 注册待答队列观察者（顶栏状态用） */
    setPendingObserver(observer: (pending: UiReq | null) => void): void {
        this.pendingObserver = observer;
    }

    /** 前端通知思考翻译忙闲：翻译完成时自动放行仍在等待的工具结果确认 */
    setThinkingTranslationBusy(busy: boolean): void {
        this.thinkingTranslationBusy = busy;
        if (!busy) this.resolveWaitTranslateGate();
    }

    /** 翻译已完成/无需等待 → 自动确认所有等待中的闸门请求 */
    private resolveWaitTranslateGate(): void {
        if (this.waitTranslateGateIds.size === 0) return;
        const pending = new Set(this.panel.pendingIds());
        for (const id of [...this.waitTranslateGateIds]) {
            this.waitTranslateGateIds.delete(id);
            if (pending.has(id)) this.reply(id, { confirmed: true }, "panel");
        }
    }

    /** 点聊天中断时取消所有未答交互请求（不等扩展继续阻塞） */
    interrupt(): void {
        const ids = this.panel.pendingIds();
        for (const id of ids) this.reply(id, { cancelled: true }, "panel");
    }

    /**
     * pi 事件流入口: 需要回复的问答 → 推交互面板
     * @returns true = 已消费(调用方不要再交给 format 层)
     */
    handleEvent(event: PiAllEvent): boolean {
        if (event.type !== "extension_ui_request") return false;

        // 等思考翻译闸门：开关关闭或翻译已完成/无翻译 → 直接放行，不弹面板
        if (event.method === "confirm" && isWaitTranslateGateTitle(event.title)) {
            const enabled = vsSettings.get(WAIT_TRANSLATE_GATE_CONFIG) === true;
            if (!shouldHoldToolResultForTranslation(enabled, this.thinkingTranslationBusy)) {
                this.pi.reply({ type: "extension_ui_response", id: event.id, confirmed: true });
                log.info(
                    enabled
                        ? "思考翻译已完成或未在运行，自动放行工具结果"
                        : "等思考翻译开关关闭，自动放行工具结果",
                );
                return false;
            }
            this.waitTranslateGateIds.add(event.id);
        }

        switch (event.method) {
            case "select":
                this.panel.push({
                    id: event.id,
                    method: "select",
                    title: event.title,
                    options: event.options,
                    timeout: event.timeout,
                    source: "pi",
                });
                break;
            case "confirm":
                this.panel.push({
                    id: event.id,
                    method: "confirm",
                    title: event.title,
                    message: event.message,
                    timeout: event.timeout,
                    source: "pi",
                });
                break;
            case "input":
                this.panel.push({
                    id: event.id,
                    method: "input",
                    title: event.title,
                    placeholder: event.placeholder,
                    timeout: event.timeout,
                    source: "pi",
                });
                break;
            case "editor": {
                const picker = parseToolPicker(event.title, event.prefill);
                if (picker) {
                    this.panel.push({
                        id: event.id,
                        method: "editor",
                        title: picker.title?.trim() || "选择要启用的工具",
                        prefill: event.prefill,
                        toolPicker: picker,
                        source: "pi",
                    });
                } else {
                    this.panel.push({
                        id: event.id,
                        method: "editor",
                        title: event.title,
                        prefill: event.prefill,
                        source: "pi",
                    });
                }
                break;
            }
            default:
                // notify / setStatus / ... → 不归交互面板(交给 format 层)
                return false;
        }
        log.info(`扩展交互请求: ${event.method} ← ${event.title}`);
        return true;
    }

    /** 侧栏 [取消] 等前端消息 → 同一个出口 */
    replyFromSidebar(msg: SidebarUiResponse): void {
        this.reply(
            msg.id,
            { value: msg.value, confirmed: msg.confirmed, cancelled: msg.cancelled },
            "sidebar",
        );
    }

    /** 侧栏 [前往] → 把面板弹到前面 */
    focus(): void {
        this.panel.show();
    }

    /** 注册本地任务的答复分流器(命令参数收集用; 传 null 注销) */
    setLocalReplyHandler(handler: ((id: string, res: UiRes) => boolean) | null): void {
        this.localReplyHandler = handler;
    }

    /** 一次推入多个本地请求(命令参数收集) */
    pushMany(reqs: UiReq[]): void {
        this.panel.pushMany(reqs);
    }

    /** 撒掉某任务的待答请求(命令参数收集被取消) */
    dropTask(taskId: string): void {
        this.panel.dropTask(taskId);
    }

    /** 标记某个请求已答复(本地任务用) */
    resolved(id: string): void {
        this.panel.resolved(id);
    }

    /**
     * 扩展交互回复的唯一出口
     *   pi 对 extension_ui_response 不发回执 → 直接写 stdin(pi.reply), 不走 send
     */
    private reply(id: string, res: UiRes, from: "panel" | "sidebar"): void {
        this.waitTranslateGateIds.delete(id);
        // 本地任务(命令参数收集)的答复不归 pi
        if (this.localReplyHandler?.(id, res)) return;
        if (res.cancelled) {
            this.pi.reply({ type: "extension_ui_response", id, cancelled: true });
        } else if (typeof res.confirmed === "boolean") {
            this.pi.reply({ type: "extension_ui_response", id, confirmed: res.confirmed });
        } else {
            this.pi.reply({ type: "extension_ui_response", id, value: res.value ?? "" });
        }
        log.info(`回复扩展交互(${from}): ${id.slice(0, 8)}`);
        this.panel.resolved(id); // 内部会 onStateChange → 刷新侧栏提示
    }

    /** 队列变化 → 侧栏提示条 + 顶栏状态观察者 */
    private pushHint(): void {
        const cur = this.panel.current();
        this.pendingObserver?.(cur ?? null);
        this.postChat("interactionHint", {
            active: !!cur,
            id: cur?.id,
            title: cur?.title ?? "",
        });
    }
}
