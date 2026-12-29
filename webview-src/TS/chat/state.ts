/**
 * state.ts - webview 的[所有可变状态]集中处
 *
 * [为什么必须集中?]
 *   ES 模块的 `let` 不能跨模块共享 - 在 A 模块 import 的 `let`,
 *   B 模块里重新赋值不会反映到 A(拿到的是快照 ).
 *   所以把所有可变状态放进[一个对象]里:各模块拿到的是同一个对象的引用
 *
 * [为什么不用 class?]
 *   这些状态彼此独立,没有方法,也不需要多实例 →
 *   一个普通对象最直白 (YAGNI:不为了"优雅"引入类 )
 *
 * [它和插件端 ChatState 的区别]
 *   ChatState = [权威状态](数据源,插件端,webview 销毁也不丢)
 *   本文件    = [UI 过程状态]("当前正在拼哪个气泡"这类纯前端细节)
 *               权威数据(气泡内容,通知)由 snapshot 重放 → 不在这里
 */
import type { UiNotice, ModelPrice } from "../back-type.js";

export interface UiState {
    // 渲染模型
    role: string;
    bubble: HTMLElement | null;
    lastThinkBubble: HTMLElement | null;
    thinkStartAt: number;
    pendingEl: HTMLElement | null;
    retryNoticeEl: HTMLElement | null;
    compactBubbleEl: HTMLElement | null;
    // 行为开关
    autoScroll: boolean;
    userAborted: boolean;
    // 设置派生
    defaultThinkCollapsed: boolean;
    defaultToolCollapsed: boolean;
    showTokenSummary: boolean;
    tokenSummaryHoverExpand: boolean;
    tokenSummaryShareWarnPct: number;
    inPiEnabled: boolean;
    /** 思考过程翻译开关（影响右键翻译与自动翻译总闸） */
    translateEnabled: boolean;
    /** 自动翻译最新思考块开关 */
    translateAutoLatestThinking: boolean;
    noticeAutoOpen: boolean;
    /** 点击进度条目跳转后是否自动收起下拉板 */
    progressCloseOnJump: boolean;
    noticeHeights: { notices: number | null; status: number | null; progress: number | null };
    noticePinned: boolean;
    // 顶栏
    modelLimits: Record<string, number>;
    modelPrices: Record<string, ModelPrice>;
    // 通知板
    notices: UiNotice[];
    panelExpanded: boolean;
    noticeUnread: number;
    cwd: string;
    cwdShort: string;
    workspaceRoots: string[];
}

export const ui: UiState = {
    // ── 渲染模型(每个内容段 = 一个独立气泡)──
    /** 当前消息角色(决定对齐) */
    role: "assistant" as string,
    /** 当前正在流式追加的气泡元素 */
    bubble: null as HTMLElement | null,
    /** 最近一个思考气泡(thinking_end 时用它改文案 ) */
    lastThinkBubble: null as HTMLElement | null,
    /** 思考开始时间(0 = 未在思考) */
    thinkStartAt: 0,
    /** 占位三点(发送后,首个数据包到达前) */
    pendingEl: null as HTMLElement | null,
    /** 重连提示气泡(同一气泡原地更新 ) */
    retryNoticeEl: null as HTMLElement | null,
    /** 本次压缩的气泡(B22)- 同一批压缩原地更新 */
    compactBubbleEl: null as HTMLElement | null,

    // ── 行为开关 ──
    /** 自动滚到底(用户往上翻时自动关闭 ) */
    autoScroll: true,
    /** 用户是否主动中断过当前任务
     *  用途:auto_retry_end 的 success 无法区分[被中断]和[真连上]
     *    实测两者都是 { success:true, attempt:N }(无 finalError)- 结构一模一样 */
    userAborted: false,

    // ── 由设置驱动(applyStyleVars 时更新)──
    /** 默认折叠·思考 */
    defaultThinkCollapsed: false,
    /** 默认折叠·工具 */
    defaultToolCollapsed: false,
    /** 是否显示模型回答末尾的 Token 总结（设置里的 showTokenSummary） */
    showTokenSummary: true,
    /** Token 总结是否悬停展开（由统一 hoverExpand 列表派生；false = 点击展开/收起） */
    tokenSummaryHoverExpand: true,
    /** Token 总结上下文占比超过该百分比时标红（默认 1%） */
    tokenSummaryShareWarnPct: 1,
    /** in-pi 内置扩展注入总开关（配置 pi-bridge.launch.injectInPi，默认关闭） */
    inPiEnabled: false,
    translateEnabled: false,
    translateAutoLatestThinking: false,
    /** 通知到达时自动展开面板(默认关 ) */
    noticeAutoOpen: false,
    progressCloseOnJump: true,
    /** 通知 / 状态下拉板各自记住的高度（px；null = 用默认 CSS 高度） */
    noticeHeights: { notices: null as number | null, status: null as number | null, progress: null as number | null },
    /** 通知/状态下拉板是否被锁定展开（锁住后只能点下方 ⌃ 收起） */
    noticePinned: false,
    /**
     * 工具结果收起时“两头各露几行”
     *   null = 不启用(走 CSS 的 line-clamp,全部折成一行 )
     *   { head, tail } = 分别露开头 / 末尾的行数
     */

    // ── 顶栏 ──
    /** modelId → contextWindow(宿主推送;查不到则电池显示 "?") */
    modelLimits: {} as Record<string, number>,
    /** modelId/provider/id → 输入输出单价（每百万 token；估算费用用） */
    modelPrices: {} as Record<string, ModelPrice>,

    // ── 通知板(B8)──
    /** 通知镜像(权威在插件端 这里只负责显示) */
    notices: [] as UiNotice[],
    /** 面板是否已展开 */
    panelExpanded: false,
    /** 未读数(收起状态下新到的通知数) */
    noticeUnread: 0,
    /** B38:当前工作目录(bash 终端提示符用,宿主推来)*/
    cwd: "",
    /** B38:缩略形式(~/Projects/...,宿主算好)*/
    cwdShort: "",
    /** VS Code 工作区根目录列表（宿主传；判断路径是否在工作区内） */
    workspaceRoots: [] as string[],
};
