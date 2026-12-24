/**
 * panel-switch - 编辑器区面板的"互斥协调器"
 *
 * [参与者] 会话 / 设置 / 技能 —— 用户主动打开的"工作页面"
 * [不参与] 交互面板(pi 提问时自动弹出) / 调试板 / 命令配置页
 *
 * [语义]
 *   show(name)            打开它 → 先把别的都关掉, 再让目标自己 show()
 *   show(name, true)      侧栏按钮的 toggle: 目标正显示着 → 关掉它
 *                         (用 isVisible 而非 isOpen: 被别的 tab 盖住时应当露出来)
 *   register 在面板建好后调用 → 允许先用 show 回调, 避免构造期循环依赖
 */
import { createVSLogger } from "../logger.js";

const log = createVSLogger("view/panel-switch");

export type PanelName = "session" | "settings" | "skills" | "tours";

export interface PanelHandle {
    isVisible(): boolean;
    show(): void;
    hide(): void;
}

export interface PanelSwitch {
    register(name: PanelName, handle: PanelHandle): void;
    show(name: PanelName, toggle?: boolean): void;
}

export function createPanelSwitch(): PanelSwitch {
    const handles = new Map<PanelName, PanelHandle>();

    return {
        register(name, handle) {
            handles.set(name, handle);
        },
        show(name, toggle = false) {
            const target = handles.get(name);
            if (!target) {
                log.warn(`面板还没注册: ${name}`);
                return;
            }
            if (toggle && target.isVisible()) {
                target.hide();
                log.info(`再点一次 → 关掉「${name}」面板`);
                return;
            }
            for (const [other, h] of handles) {
                if (other !== name) h.hide();
            }
            target.show();
        },
    };
}
