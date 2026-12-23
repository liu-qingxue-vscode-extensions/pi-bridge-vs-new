/**
 * in-pi-gate - 「向 pi 注入内置扩展」的原子边界
 *
 * 所有 in-pi 功能（提案工具、vs_pause、决定注入等）共用一个总开关：
 *   · 配置：pi-bridge.launch.injectInPi（启动分类，默认关闭）
 *   · 决策：只有开关开启且扩展产物存在时才把扩展路径交给 pi 启动参数
 * 以后往 in-pi 加功能，统一挂在这个边界下，不再各自新增注入开关。
 */
import { existsSync } from "node:fs";
import { vsSettings } from "../vs-settings.js";

/** VS Code 配置项 key（package.json 的唯一真相） */
export const IN_PI_INJECT_SETTING = "pi-bridge.launch.injectInPi";

export type InPiGateReason = "injected" | "disabled" | "no-extension" | "missing-file";

export interface InPiGateResult {
    /** 要传给 pi 的扩展路径；null = 本次不注入 */
    path: string | null;
    reason: InPiGateReason;
}

/** 纯决策：开关 + 扩展路径 + 文件存在性 → 是否注入 */
export function resolveInPiGate(
    extensionPath: string | null,
    enabled: boolean,
    exists: (path: string) => boolean = existsSync,
): InPiGateResult {
    if (!enabled) return { path: null, reason: "disabled" };
    if (!extensionPath) return { path: null, reason: "no-extension" };
    if (!exists(extensionPath)) return { path: null, reason: "missing-file" };
    return { path: extensionPath, reason: "injected" };
}

/** 当前配置是否开启（只读配置；不检查产物是否存在） */
export function isInPiInjectionEnabled(): boolean {
    return vsSettings.get(IN_PI_INJECT_SETTING) === true;
}

/** 运行时读取当前配置并决策（PiClient 每次启动 pi 时调用） */
export function currentInPiGate(extensionPath: string | null): InPiGateResult {
    return resolveInPiGate(extensionPath, isInPiInjectionEnabled());
}
