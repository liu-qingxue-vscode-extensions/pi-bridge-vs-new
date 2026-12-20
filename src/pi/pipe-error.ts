/**
 * pipe-error - pi 传输层的统一错误
 *
 * [message 给人看, detail 给程序判断]
 *   detail 复用 start-err.ts 的分类(超时 / stdin / 握手 / 退出 / 找不到 pi ...)
 *   → 上层想按原因分支(例如 not_found 提示去改设置)时不用咬字符串
 */
import type { PiStartErr } from "./start-err.js";

/** 把 detail 翻成一句人话(类型穷尽: 新加变体会在这里编译报错) */
function describe(d: PiStartErr): string {
    switch (d.type) {
        case "timeout": return `pi 响应超时(${d.t}ms)`;
        case "stdin_writable": return "pi 的 stdin 不可写";
        case "stdin_write": return `写入 pi stdin 失败: ${d.error}`;
        case "getPack": return `pi 握手失败: ${JSON.stringify(d.response).slice(0, 200)}`;
        case "bad_stdout": return `pi 输出无法解析: ${d.badData.slice(0, 120)}`;
        case "pi_quit": return `pi 进程退出 (code=${d.code} signal=${d.signal})`;
        case "pi_proc": return `无法启动 pi: ${d.error}`;
        case "not_found":
            return d.cliPath
                ? `pi 的路径不存在: ${d.cliPath}(检查 pi-bridge.piCliPath 设置)`
                : "没找到 pi(未配置 pi-bridge.piCliPath,自动探测也没找到)";
        default: {
            const never: never = d;
            return String(never);
        }
    }
}

export class PiPipeError extends Error {
    constructor(
        readonly detail: PiStartErr,
        message: string = describe(detail),
    ) {
        super(message);
        this.name = "PiPipeError";
    }
}
