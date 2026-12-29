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
    inpiLockTools,
    inpiLockClose,
    inpiLockCancel,
    inpiLockEnable,
} from "./dom.js";
import { ui } from "./state.js";
import { post } from "../post.js";

interface InPiToolInfo {
    name: string;
    label: string;
    description: string;
}

/** 从现有工具描述取简洁摘要（首句/限长），不另写一份文案 */
function summarizeToolDescription(desc: string): string {
    const t = desc.replace(/\s+/g, " ").trim();
    const end = t.indexOf("。");
    const sentence = end >= 0 ? t.slice(0, end + 1) : t;
    return sentence.length > 90 ? `${sentence.slice(0, 89)}…` : sentence;
}

/** 弹窗固定文案（工具清单由宿主实时推来，不写死在文案里） */
export const INPI_LOCK_COPY = {
    title: "启用内置扩展注入？",
    warning: "开启后需在启动或重启 pi 时注入；可随时在设置「启动」中关闭。",
    desc: "pi-bridge 注入到 pi 进程的内置扩展包含以下工具：",
    cancel: "取消",
    enable: "启用",
};

let initialized = false;
let injectedTools: InPiToolInfo[] = [];

function normalizeTools(raw: unknown): InPiToolInfo[] {
    if (!Array.isArray(raw)) return [];
    const out: InPiToolInfo[] = [];
    for (const item of raw) {
        if (!item || typeof item !== "object") continue;
        const rec = item as { name?: unknown; label?: unknown; description?: unknown };
        if (typeof rec.name !== "string" || typeof rec.label !== "string" || typeof rec.description !== "string") {
            continue;
        }
        if (!rec.name) continue;
        out.push({ name: rec.name, label: rec.label, description: rec.description });
    }
    return out;
}

function renderTools(): void {
    inpiLockTools.textContent = "";
    inpiLockTools.hidden = injectedTools.length === 0;
    for (const tool of injectedTools) {
        const row = document.createElement("div");
        row.className = "lock-tool";
        row.title = `${tool.label}\n${tool.description}`;
        const name = document.createElement("code");
        name.className = "lock-tool-name";
        name.textContent = tool.name;
        const summary = document.createElement("span");
        summary.className = "lock-tool-summary";
        summary.textContent = summarizeToolDescription(tool.description);
        row.append(name, summary);
        inpiLockTools.appendChild(row);
    }
}

function fillCopy(): void {
    inpiLockTitle.textContent = INPI_LOCK_COPY.title;
    inpiLockWarning.textContent = INPI_LOCK_COPY.warning;
    inpiLockDesc.textContent = INPI_LOCK_COPY.desc;
    inpiLockCancel.textContent = INPI_LOCK_COPY.cancel;
    inpiLockEnable.textContent = INPI_LOCK_COPY.enable;
    renderTools();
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
export function setInPiGateEnabled(enabled: boolean, tools?: unknown): void {
    ui.inPiEnabled = enabled === true;
    if (tools !== undefined) injectedTools = normalizeTools(tools);
    btnInPiLock.hidden = ui.inPiEnabled;
    if (!inpiLockOverlay.hidden) renderTools();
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
