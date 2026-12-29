/**
 * cmdrail.ts - 自由按钮容器的前端入口(B32 )
 *
 * [消息方向]
 *   宿主 → 这里:railCommands(整份按钮列表 )
 *   这里 → 宿主:commandRun / commandNew / commandDelete / commandMove
 *
 * 实现拆分：
 *   · cmdrail/rules.ts  纯规则（显示名/图标兜底/弹层定位/落点计算）
 *   · cmdrail/drag.ts   拖拽重排
 *   · cmdrail/render.ts 渲染 + 弹层 + 点击/右键
 */
import { needEl } from "../get-dom.js";
import { renderRail, setRailCommands, getRailCommands, setupPopoverDismissal, closePopover } from "./cmdrail/render.js";
import { wireContainer } from "./cmdrail/drag.js";

export { setRailCommands, getRailCommands };

const railEl = needEl("cmd-rail-list");

/** 初始化(index.ts 调 )*/
export function setupCmdRail(): void {
    if (!railEl) return;
    setupPopoverDismissal();
    // B34:竖条是顶层容器 落点判定挂在它身上(纵向 )
    wireContainer(railEl, "", false);
    renderRail(); // 先画一个空态(免得竖条里空荡荡 )
}

export { closePopover };
