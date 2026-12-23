/**
 * inpi-lock.ts - in-pi 注入总开关的锁按钮 + 自定义启用弹窗
 *
 * 原子边界在宿主侧 src/pi/in-pi-gate.ts；这里只负责用户可见的启闭:
 *   · 关闭：顶部按钮行显示锁（在 ⟳ 左侧）
 *   · 开启：锁隐藏（不常驻）
 *   · 弹出：锁按钮点击，或宿主/前端某个 in-pi 功能触发时通过 requireInPi() 弹出
 *
 * 弹窗文案统一放在 INPI_LOCK_COPY（后续功能稳定后只改这一处）。
 */
import {
    btnInPiLock,
    inpiLockOverlay,
    inpiLockTitle,
    inpiLockWarning,
    inpiLockDesc,
    inpiLockClose,
    inpiLockCancel,
    inpiLockEnable,
} from "./dom.js";
import { ui } from "./state.js";
import { post } from "../post.js";

/** 弹窗文案（唯一真相，后续直接改这里） */
export const INPI_LOCK_COPY = {
    title: "启用内置扩展注入？",
    warning: "测试阶段，暂未完善：开启后可能不稳定或出现未预期的行为。",
    desc:
        "pi-bridge 的代码提案等能力依赖注入到 pi 进程的内置扩展（in-pi）。" +
        "默认关闭以尊重你的选择；启用后将在启动或重启 pi 时注入，相关功能才会生效。" +
        "可随时在设置「启动」中关闭。",
    cancel: "取消",
    enable: "启用",
};

let initialized = false;

function fillCopy(): void {
    inpiLockTitle.textContent = INPI_LOCK_COPY.title;
    inpiLockWarning.textContent = INPI_LOCK_COPY.warning;
    inpiLockDesc.textContent = INPI_LOCK_COPY.desc;
    inpiLockCancel.textContent = INPI_LOCK_COPY.cancel;
    inpiLockEnable.textContent = INPI_LOCK_COPY.enable;
}

/** 打开锁弹窗（已启用时不弹） */
export function openInPiLockModal(): void {
    if (ui.inPiEnabled) return;
    fillCopy();
    inpiLockOverlay.hidden = false;
    inpiLockCancel.focus();
}

/** 关闭弹窗（取消/×/遮罩/Esc 都只是关掉，不改配置） */
export function closeInPiLockModal(): void {
    inpiLockOverlay.hidden = true;
}

/** 宿主推来的总开关状态：同步锁按钮显隐与弹窗关闭 */
export function setInPiGateEnabled(enabled: boolean): void {
    ui.inPiEnabled = enabled === true;
    btnInPiLock.hidden = ui.inPiEnabled;
    if (ui.inPiEnabled) closeInPiLockModal();
}

/**
 * 未来 in-pi 相关功能触发前的统一闸门：
 *   已启用 → true；未启用 → 弹出同一个锁弹窗并返回 false。
 */
export function requireInPi(): boolean {
    if (ui.inPiEnabled) return true;
    openInPiLockModal();
    return false;
}

export function setupInPiLock(): void {
    if (initialized) return;
    initialized = true;
    fillCopy();
    // 默认关闭：初始显示锁（宿主 ready 后会按真实配置纠正）
    btnInPiLock.hidden = ui.inPiEnabled;

    btnInPiLock.addEventListener("click", () => openInPiLockModal());
    inpiLockClose.addEventListener("click", closeInPiLockModal);
    inpiLockCancel.addEventListener("click", closeInPiLockModal);
    inpiLockOverlay.addEventListener("click", (e) => {
        if (e.target === inpiLockOverlay) closeInPiLockModal();
    });
    inpiLockEnable.addEventListener("click", () => {
        // 只发启用请求；宿主写入成功后推 inPiGate → 这里自动关弹窗/隐藏锁
        post({ kind: "enableInPi" });
    });
    document.addEventListener(
        "keydown",
        (e) => {
            if (e.key !== "Escape" || inpiLockOverlay.hidden) return;
            e.preventDefault();
            e.stopPropagation();
            closeInPiLockModal();
        },
        true,
    );
}
