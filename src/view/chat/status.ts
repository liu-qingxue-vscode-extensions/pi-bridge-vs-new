/**
 * chat-status - 聊天页的"模型 / 思考等级"状态
 *
 * [状态只有两个来源]
 *   ① 初始事实: PiClient 握手时缓存的 get_state 回执(零额外请求)
 *   ② 增量:     pi 事件 thinking_level_changed / entry_appended(model_change)
 *   pi 未启动时: settings.json 的默认值(⚠️ 绝不为显示拉起 pi)
 *
 * [为什么不再每次探测]
 *   get_state 是协议回执, 不是"刷新按钮"。旧做法"每次需要就 pushPiState() 探测"
 *   本质是用请求代替状态订阅 → 改成: 读事实(缓存) + 订事件(增量)。
 *
 * [去重] 值没变就不推 modelInfo。
 */
import type { PiClient } from "../../pi/client.js";
import type { PiAllEvent } from "../../types/pi-type.js";
import type { ThinkingLevel } from "../../../pub-type/frontend-msg.js";
import { readPiDefaults } from "../../pi/settings.js";

export type ChatPost = (kind: string, payload: unknown) => void;

/** 运行时校验: settings.json 里的字符串是不是合法思考等级 */
function toThinkingLevel(v: unknown): ThinkingLevel | null {
    switch (v) {
        case "off":
        case "minimal":
        case "low":
        case "medium":
        case "high":
        case "xhigh":
        case "max":
            return v;
        default:
            return null;
    }
}

export class ChatStatus {
    private model = "";
    private provider = "";
    private thinkingLevel: ThinkingLevel | null = null;

    constructor(
        private readonly pi: PiClient,
        private readonly post: ChatPost,
    ) {}

    /** 当前模型键 provider/id(未知 = "") */
    get currentModelKey(): string {
        return this.provider && this.model ? `${this.provider}/${this.model}` : "";
    }

    /** 当前思考等级(未知 = null) */
    get currentThinkingLevel(): ThinkingLevel | null {
        return this.thinkingLevel;
    }

    /**
     * 用 pi 握手缓存的 get_state 初始化并推一次
     * @param force webview 重建时强制重发(值没变也要发, 否则新页面永远收不到)
     * @returns 缓存未就绪(握手还没完成) → false
     */
    syncFromPi(force = false): boolean {
        const st = this.pi.getStateSnapshot();
        if (!st) return false;
        this.setState(st.model?.id ?? "", st.model?.provider ?? "", st.thinkingLevel, force);
        return true;
    }

    /** pi 未启动时: 显示 settings.json 的默认值(不拉起 pi) */
    pushDefaults(force = false): void {
        const d = readPiDefaults();
        if (!d.model && !d.thinkingLevel) return;
        this.setState(d.model ?? "", d.provider ?? "", toThinkingLevel(d.thinkingLevel), force);
    }

    /** pi 事件 → 增量更新(只处理会改变这两个字段的事件) */
    onPiEvent(event: PiAllEvent): void {
        if (event.type === "thinking_level_changed") {
            this.setState(this.model, this.provider, event.level);
        } else if (event.type === "entry_appended" && event.entry.type === "model_change") {
            this.setState(event.entry.modelId, event.entry.provider, this.thinkingLevel);
        }
    }

    /** set_model 成功后显式更新(不等事件); 事件到了值相同会去重 */
    noteModel(provider: string, modelId: string): void {
        this.setState(modelId, provider, this.thinkingLevel);
    }

    /** set_thinking_level 成功后显式更新 */
    noteThinking(level: ThinkingLevel): void {
        this.setState(this.model, this.provider, level);
    }

    /** 值变了才推 modelInfo(force = webview 重建时不管变没变都推) */
    private setState(
        model: string,
        provider: string,
        level: ThinkingLevel | null,
        force = false,
    ): void {
        const changed = this.model !== model || this.provider !== provider || this.thinkingLevel !== level;
        if (!changed && !force) return;
        this.model = model;
        this.provider = provider;
        this.thinkingLevel = level;
        this.post("modelInfo", { model, provider, thinkingLevel: level });
    }
}
