/**
 * protocol/host-config.ts - 配置/状态类宿主消息处理器
 *
 * styleVars / promptGate / sessionUsage / modelLimits / modelPrices / workspaceRoots /
 * cwd / modelInfo / theme / commands / modelList / thinkingLevels / inPiGate /
 * inPiGatePrompt / noticePanelHeights / piState
 */
import { ui } from "../state.js";
import { applyStyleVars, autoGrow, setPromptGate, showCwd } from "../input.js";
import { setFoldRules } from "../tool-fold.js";
import { setModelInfo, refreshModelPriceTitle, showModelPicker, showThinkingPicker } from "../model-picker.js";
import { setCommands } from "../slash-menu.js";
import { updatePiState, updateSessionUsage, refreshStatusBar } from "../topbar.js";
import { refreshUsageRatios } from "../usage-bubble.js";
import { setNoticePanelHeights } from "../noticeboard.js";
import { setChatShortcutConfig } from "../shortcuts.js";
import { setEmptyPageTips } from "../empty-page.js";
import { setHighlightTheme } from "../markdown.js";
import { setInPiGateEnabled, openInPiLockModal } from "../inpi-lock.js";
import { trackStyleVarsForReplay } from "./replay.js";
import { createLogger } from "../../log.js";
import type { BackendMessage } from "../../back-type.js";

const log = createLogger("chat/host-config");

export function handleConfigHost(msg: BackendMessage): boolean {
    switch (msg.kind) {
        case "styleVars": {
            const vars = msg.payload;
            applyStyleVars(vars);
            setFoldRules(vars["--pi-tool-fold"] ?? "");
            autoGrow(); // 配置变了(如行数/字号)→ 重新算高度与留白
            // 只有影响 DOM 结构的配置变化才整页重画；状态栏黑白名单/宽度等纯实时更新
            trackStyleVarsForReplay(vars);
            return true;
        }
        // B43:pi 不可用 / 配置读不了 ⇒ 锁住 prompt 口
        case "promptGate":
            setPromptGate(msg.payload);
            return true;
        case "sessionUsage":
            updateSessionUsage(msg.payload);
            return true;
        // 电池分母表: 模型 → contextWindow(宿主读 models.json 推来)
        case "modelLimits": {
            ui.modelLimits = msg.payload;
            refreshStatusBar(); // 分母到了 → 用最近一次 usage 重画电池
            refreshUsageRatios(); // Token 总结的上下文占比也重算
            return true;
        }
        // 模型价目表（估算费用用）
        case "modelPrices": {
            ui.modelPrices = msg.payload;
            refreshModelPriceTitle();
            return true;
        }
        case "workspaceRoots": {
            ui.workspaceRoots = Array.isArray(msg.payload) ? msg.payload : [];
            return true;
        }
        case "cwd":
            showCwd(msg.payload);
            // B35:不再 setCurrentCwd
            //   会话面板已搬到编辑器区 它自己有 currentCwd
            //   (宿主在 sessionList 消息里一起给 )
            return true;
        // 模型 / 思考等级状态(B23)- 探针 + 事件增量推来的
        case "modelInfo": {
            // 加一条日志(B25 调试:模型/思考按钮不显示时排查用 )
            //   → 日志会走到 VS Code 的输出面板
            const mi = msg.payload;
            log.info(
                `[modelInfo] model=${mi.model ?? ""} provider=${mi.provider ?? ""} thinking=${mi.thinkingLevel ?? ""}`,
            );
            setModelInfo(mi);
            return true;
        }
        case "theme":
            setHighlightTheme(msg.payload);
            return true;
        // B27:斜杠补全的命令列表
        case "commands":
            setCommands(msg.payload.commands);
            return true;
        case "modelList":
            showModelPicker(msg.payload);
            return true;
        case "thinkingLevels": {
            const pl = msg.payload;
            showThinkingPicker(pl.levels ?? [], pl.current);
            return true;
        }
        // in-pi 注入总开关：启用后隐藏锁按钮；关闭时显示锁
        case "inPiGate":
            setInPiGateEnabled(msg.payload?.enabled === true, msg.payload?.tools);
            return true;
        // 某个 in-pi 相关功能在关闭状态下被触发 → 弹出锁/启用弹窗
        case "inPiGatePrompt":
            openInPiLockModal();
            return true;
        case "noticePanelHeights":
            setNoticePanelHeights(msg.payload.heights);
            return true;
        case "piState":
            updatePiState(msg.payload);
            return true;
        case "chatShortcuts":
            setChatShortcutConfig(msg.payload);
            return true;
        case "emptyPageTips":
            setEmptyPageTips(msg.payload?.tips);
            return true;
        default:
            return false;
    }
}
