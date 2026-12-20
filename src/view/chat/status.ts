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
import type { SessionLiveState } from "../../bridge/session-file.js";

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
    /** 当前界面显示的是哪个会话文件(用来拒绝 pi 旧会话状态的覆盖) */
    private displayedFile: string | null = null;
    /** 是否已经有过至少一次状态(webview 重建时原样重发, 不落回默认值) */
    private hasState = false;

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
        // 界面正在预览另一个会话(或 reload 后新起的空进程): pi 的状态不属于当前显示
        //   ⇒ 不能拿它覆盖会话自己的模型; force 时把当前状态原样重发即可
        if (this.displayedFile && st.sessionFile && st.sessionFile !== this.displayedFile) {
            if (force) this.repost(true);
            return true;
        }
        if (!this.displayedFile && st.sessionFile) this.displayedFile = st.sessionFile;
        this.setState(st.model?.id ?? "", st.model?.provider ?? "", st.thinkingLevel, force);
        return true;
    }

    /**
     * 渲染/切换到某个会话文件: 以该会话自己记录的模型/思考等级为准
     *   (会话文件里没有记录时按 pi 的恢复规则落到 settings 默认值)
     */
    showSessionLive(live: SessionLiveState, file: string, force = false): void {
        this.displayedFile = file;
        const d = readPiDefaults();
        const hasModel = typeof live.model === "string" && live.model.length > 0;
        const model = hasModel ? live.model! : (d.model ?? "");
        const provider = hasModel ? (live.provider ?? d.provider ?? "") : (d.provider ?? "");
        const level =
            toThinkingLevel(live.thinkingLevel) ?? toThinkingLevel(d.thinkingLevel);
        this.setState(model, provider, level, force);
    }

    /** 回到空会话/新会话: 不再绑定某个会话文件(之后由 pi 状态或默认值决定) */
    clearDisplayedSession(): void {
        this.displayedFile = null;
    }

    /** pi 未启动/新建空会话: 显示 settings.json 的默认值(不拉起 pi; 只用于新会话) */
    pushDefaults(force = false): void {
        this.displayedFile = null;
        const d = readPiDefaults();
        if (!d.model && !d.thinkingLevel) return;
        this.setState(d.model ?? "", d.provider ?? "", toThinkingLevel(d.thinkingLevel), force);
    }

    /** 把当前已显示的模型/思考原样重发(webview 重建时用; 没有状态返回 false) */
    repost(force = false): boolean {
        if (!this.hasState) return false;
        this.setState(this.model, this.provider, this.thinkingLevel, force);
        return true;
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
        this.hasState = true;
        this.post("modelInfo", { model, provider, thinkingLevel: level });
    }
}
