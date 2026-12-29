/**
 * dom.ts - 所有 DOM 引用的[集中处]
 *
 * [为什么集中?]
 *   原来 `document.getElementById(...)` 散在文件各处(20 多个)
 *   集中后有两个好处:
 *     ① 新增/改名元素时只改这里
 *     ② 各渲染模块 import 即可,不用各自 getElementById
 *
 * [约束]这里的引用都是[只读的 const]- 模块只应操作它们的属性/子节点,
 *         不要重新赋值(元素本身不会换 )
 */
/**
 * 安全拿 DOM(找不到时不抛错,而是记一笔并返回一个占位元素 )
 *
 * [为什么需要?]
 *   之前用 `document.getElementById(...)!` → 找不到时[返回 null]
 *   而 `!` 只是骗过编译器 → null.addEventListener → 直接搞崩整个 webview
 *   而且崩在[初始化阶段]→ 后面的 setupHostBridge 都不会跑
 *   → 用户的感受就是“界面啥也没有”(连宿主推送都收不到 )
 *
 * 宁可这个控件不工作,也不能搞崩整个界面
 */
import { needEl } from "../get-dom";
// ── 会话 ──
export const messagesEl = needEl("messages");
// ── 输入区 ──
export const inputBoxEl = needEl("input-box");
export const inputEl = needEl("input") as HTMLTextAreaElement;
export const sendBtn = needEl("send");
// ── 输入区下方极简栏 ──
export const footModel = needEl("foot-model");
export const footCwd = needEl("foot-cwd");
export const inputAreaEl = needEl("input-area");
// 输入区状态栏（扩展 setStatus）
export const extStatusSlots = needEl("ext-status-slots");
// ── 顶部 ──
/** 重启 pi 按钮(应用最新启动参数 )*/
export const btnReload = needEl("btn-reload");
/** in-pi 注入总开关关闭时的锁按钮 */
export const btnInPiLock = needEl("btn-inpi-lock");
/** 锁弹窗元素 */
export const inpiLockOverlay = needEl("inpi-lock-overlay");
export const inpiLockTitle = needEl("inpi-lock-title");
export const inpiLockWarning = needEl("inpi-lock-warning");
export const inpiLockDesc = needEl("inpi-lock-desc");
export const inpiLockTools = needEl("inpi-lock-tools");
export const inpiLockClose = needEl("inpi-lock-close");
export const inpiLockCancel = needEl("inpi-lock-cancel");
export const inpiLockEnable = needEl("inpi-lock-enable");
/** 压缩上下文(B22)-放在按钮行最右端 */
export const btnCompact = needEl("btn-compact");
/** 「待插话」条容器(挂在输入框上方 不进消息流 )*/
export const queueBarEl = needEl("queue-bar");
/** 扩展交互请求容器(B25 回复桥)- 同 queue-bar 放在输入区内部 */
export const uiRequestEl = needEl("ui-request");
/** 模型按钮(B23)+ 思考深度按钮 - 左键弹列表 */
export const footThinking = needEl("foot-thinking");

// ── 设置面板(B24)──
export const btnSettings = needEl("btn-settings");
// B35:设置面板也搬到编辑器区了
//   settingsPanel / settingsBody / settingsSave / settingsReload / settingsPath
//   - 全部删掉(它们现在在 media/settings.html 里 )
//   留着会启动时报一串“找不到 DOM 元素”

// ── 技能面板(B25)──
export const btnSkills = needEl("btn-skills");
/** 剧本面板入口 */
export const btnTours = needEl("btn-tours");
// B31:侧栏技能面板的容器已删 现在只有按钮(打开编辑器区面板 )

// ── 顶栏(topbar):统计栏 + 电池 ──
export const statusBarEl = needEl("status-bar");
export const sbCost = needEl("sb-cost");
export const sbOut = needEl("sb-out");
export const sbCache = needEl("sb-cache");
export const sbBattery = needEl("sb-battery");
export const sbBatteryFill = needEl("sb-battery-fill");
export const sbBatteryPct = needEl("sb-battery-pct");
export const sbPiState = needEl("sb-pi-state");



// ── 通知板(B8)──
export const topArea = needEl("top-area");
export const noticeToolbar = needEl("notice-toolbar");
export const noticeActions = needEl("notice-actions");
export const noticeTabs = needEl("notice-tabs");
export const noticePanel = needEl("notice-panel");
export const noticeList = needEl("notice-list");
export const noticeEmpty = needEl("notice-empty");
export const noticeCount = needEl("notice-count");
export const noticeBell = needEl("notice-bell");
export const noticeBadge = needEl("notice-badge");

// ── 按钮行(B15)──
//   B35:会话面板搬到编辑器区了
//     下面这几个 DOM 已经不存在(原位置:media/chat.html 的 #session-panel )
//       sessionPanel / sessionList / sessionEmpty /「方案选单」
//       sessionPanelClose / btnRefreshSessions
//     留着会启动时报一串“找不到 DOM 元素”「方案选单」
export const btnSessions = needEl("btn-sessions");
export const btnNewSession = needEl("btn-new-session");
/** 按钮行中间的[当前会话名](点击改名 )*/
export const sessionTitle = needEl("session-title");
export const noticeCollapse = needEl("notice-collapse");
export const noticeClear = needEl("notice-clear");
export const noticeResize = needEl("notice-resize");
export const statusPin = needEl("status-pin");
export const statusBoard = needEl("status-board");
export const statusBoardList = needEl("status-board-list");
export const statusBoardEmpty = needEl("status-board-empty");
export const progressBoard = needEl("progress-board");
export const progressBoardList = needEl("progress-board-list");
export const progressBoardEmpty = needEl("progress-board-empty");
export const progressCloseOnJump = needEl("progress-close-on-jump");
export const progressCloseCheck = needEl("progress-close-check") as HTMLInputElement;
export const progressRoundCount = needEl("progress-round-count");
// ── 空会话页 ──
export const emptyPage = needEl("empty-page");
export const emptyShortcutList = needEl("empty-shortcut-list");
export const emptyShortcutMore = needEl("empty-shortcut-more") as HTMLButtonElement;
export const emptyTipCard = needEl("empty-tip-card");
export const emptyTipTitle = needEl("empty-tip-title");
export const emptyTipText = needEl("empty-tip-text");
