/**
 * input/styles.ts - 应用宿主推送的 styleVars（先清旧 --pi-*，再写新值并同步 UI 状态）
 */
import { messagesEl } from "../dom.js";
import { ui } from "../state.js";
import { setHoverExpandTargets } from "../hover-expand.js";
import { refreshUsageRatios } from "../usage-bubble.js";
import { setStatusBlacklist, setStatusItemCount, setStatusPriority } from "../ext-status.js";
import { setCodeAutoFit } from "../code-fit.js";
import { syncProgressCloseCheckbox } from "../progress-board.js";
import { applyTranslateSettings } from "../thinking/translate.js";
import {
    parseHoverExpand,
    parseShareWarn,
    parseStatusItemCount,
    parseStringArray,
} from "./rules.js";
import type { BackMsg } from "../../back-type.js";

type StyleVars = BackMsg<"styleVars">["payload"];

/**
 * 应用样式变量(设置变化时由宿主推送)
 * 先清掉所有旧 --pi-* 再写新的:否则用户把某项改回"空"时,残留的旧值会继续生效
 */
export function applyStyleVars(vars: StyleVars): void {
    const root = document.documentElement;
    const names: string[] = [];
    for (let i = 0; i < root.style.length; i++) names.push(root.style[i]);
    for (const n of names) {
        if (n.startsWith("--pi-")) root.style.removeProperty(n);
    }
    for (const [k, v] of Object.entries(vars ?? {})) {
        root.style.setProperty(k, v);
    }
    // 居中内容列开关 + 默认折叠开关(布尔不能当 CSS 变量用 → 切类 / 存状态)
    root.classList.toggle("centered", vars["--pi-centered-mode"] === "on");
    ui.defaultThinkCollapsed = vars["--pi-think-collapsed"] === "on";
    applyTranslateSettings(
        vars["--pi-translate-enabled"] === "on",
        vars["--pi-translate-auto-latest-thinking"] === "on",
    );
    ui.defaultToolCollapsed = vars["--pi-tool-collapsed"] === "on";
    ui.showTokenSummary = vars["--pi-show-token-summary"] !== "off";

    const hoverTargets = parseHoverExpand(vars);
    setHoverExpandTargets(hoverTargets);
    const prevHoverExpand = ui.tokenSummaryHoverExpand;
    ui.tokenSummaryHoverExpand = hoverTargets.includes("tokenSummary");
    root.classList.toggle("usage-click", !ui.tokenSummaryHoverExpand);
    // 展开方式切换 → 把所有 Token 总结重置为收起，避免点击模式遗留的展开状态带进悬停模式
    if (prevHoverExpand !== ui.tokenSummaryHoverExpand) {
        for (const el of messagesEl.querySelectorAll<HTMLElement>(".bubble.usage")) {
            el.dataset.open = "false";
        }
    }

    const shareWarn = parseShareWarn(vars);
    if (ui.tokenSummaryShareWarnPct !== shareWarn) {
        ui.tokenSummaryShareWarnPct = shareWarn;
        refreshUsageRatios();
    }
    setStatusItemCount(parseStatusItemCount(vars));
    setStatusBlacklist(parseStringArray(vars["--pi-status-blacklist"]));
    setStatusPriority(parseStringArray(vars["--pi-status-priority"]));
    ui.noticeAutoOpen = vars["--pi-notice-auto-open"] === "on";
    ui.progressCloseOnJump = vars["--pi-progress-close-on-jump"] !== "off";
    syncProgressCloseCheckbox();
    // B41:代码过宽自动缩放(默认开 只有显式 "0" 才关)
    setCodeAutoFit(vars["--pi-code-autofit"] !== "0");

    // B38:工具气泡的两个滚动开关已删(现在没有内滚动 长内容交给折叠 )
    // B38:toolPeekLines 已删(行级折叠改由 toolFold 管 )
}
