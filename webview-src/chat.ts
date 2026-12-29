/**
 * index.ts - webview 的[入口]
 *
 * [它只做三件事]
 *   ① 绑定交互(输入区 / 通知板的点击与手势)
 *   ② 绑定宿主消息监听
 *   ③ 告诉宿主"我准备好了" → 请求重放快照
 *
 * [模块依赖(单向,无循环 )]
 *   index → apply ─┬→ bubbles → (thinking / segments / tool / notices)
 *                  ├→ topbar / noticeboard / input
 *                  └→ dom · state · format(叶子模块)
 *
 * [为什么 index.ts 必须存在?]
 *   构建工具(esbuild)需要一个人口文件;而且"启动顺序"本身就是一种信息
 */
import { setupInput } from "./TS/chat/input.js";
import { setupScrollbar } from "./TS/chat/scrollbar.js";
import { setupFoot } from "./TS/chat/foot-cwd.js";
import { setupTop } from "./TS/chat/top-bar.js";
import { setupNoticeBoard } from "./TS/chat/noticeboard.js";
import { setupSessions } from "./TS/chat/sessions.js";
import { setupCompact } from "./TS/chat/compact.js";
import { setupModelPicker } from "./TS/chat/model-picker.js";
import { setupSettingsPanel } from "./TS/chat/settings-panel.js";
import { setupShortcuts } from "./TS/chat/shortcuts.js";
import { setupEmptyPage } from "./TS/chat/empty-page.js";
import { btnSkills, btnTours } from "./TS/chat/dom.js";
import { setupMarkdown } from "./TS/chat/markdown.js";
import { setupSlashMenu } from "./TS/chat/slash-menu.js";
import { setupUiRequest } from "./TS/chat/ui-request.js";
import { setupInPiLock } from "./TS/chat/inpi-lock.js";
import { setupHoverExpand } from "./TS/chat/hover-expand.js";
// B32:自由按钮容器
import { setupCmdRail } from "./TS/chat/cmdrail.js";
import { setupHostBridge } from "./TS/chat/apply.js";
// 后端
import { post } from "./TS/post.js";
import { createLogger } from "./TS/log.js";
const log = createLogger("chat")
/**
 * 每个 setup 都独立 try/catch - [一处出错不能搞崩整个界面]
 *
 * [为什么要这样?](真实教训 )
 *   之前 setupSessions() 里有个 null.addEventListener → 抛错
 *   → 它[后面]的 setupHostBridge() 就不会执行
 *   → 宿主推什么都收不到 → OCR“界面啥也没有”(非常难排查 )
 *   → 现在:谁崩谁自己记一笔,其他照常工作
 */
function safe(name: string, fn: () => void): void {
    try {
        fn();
    } catch (err) {
        // 双写:console(devtools 能看到完整堆栈 )+ 输出面板(随手可见 )
        console.error(`[pi-bridge] ${name} 初始化失败:`, err);
        log.error(
            `${name} 初始化失败(其余功能继续): ${err instanceof Error ? err.message : String(err)}`,
        );
    }
}

// ① 交互绑定(幂等,只会绑一次 )
safe("input", setupInput);
safe("footCwd", setupFoot);
safe("reload", setupTop);
safe("noticeBoard", setupNoticeBoard);
safe("sessions", setupSessions);
safe("compact", setupCompact);
safe("modelPicker", setupModelPicker);
safe("settings", setupSettingsPanel);
safe("shortcuts", setupShortcuts);
safe("emptyPage", setupEmptyPage);

safe("uiRequest", setupUiRequest);
// B32:自由按钮容器(气泡区左侧那根竖条 )
safe("cmdRail", setupCmdRail);
safe("slashMenu", setupSlashMenu);
// B31:技能面板搬到编辑器区 侧栏这个按钮只负责[打开面板]
btnSkills.addEventListener("click", () => post({ kind: "openSkills" }));
btnTours.addEventListener("click", () => post({ kind: "openTours" }));
safe("markdown", setupMarkdown);

// ② 宿主消息监听(最关键:无论前面谁崩,它必须挂上 )
safe("inPiLock", setupInPiLock);
safe("hoverExpand", setupHoverExpand);
safe("hostBridge", setupHostBridge);
// 自定义滚动条(整页进度条: 点击跳转/拖动/左边界高亮)
safe("scrollbar", setupScrollbar);

// ③ 通知宿主:webview 已就绪 → 请求重放快照
//    (webview 被销毁重建后靠这个恢复画面 - "显示器"没脑子,状态都在插件端)
post({ kind: "ready" });
// B29:主动要一次 VS Code 主题 (代码高亮用 )
post({ kind: "getTheme" });

