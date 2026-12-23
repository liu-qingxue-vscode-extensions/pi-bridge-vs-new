export type {
    RpcCommand,
    RpcResponse,
    RpcExtensionUIResponse,
    RpcExtensionUIRequest,
    JsonAgentSessionEvent,
} from "@earendil-works/pi-coding-agent";
import type {
    RpcResponse,
    RpcExtensionUIResponse,
    RpcExtensionUIRequest,
    JsonAgentSessionEvent,
} from "@earendil-works/pi-coding-agent";
/**
 * 来自 pi 进程 stderr (诊断信息 / 错误)
 * 进程的第三通道(stderr)捕获的.
 * 它不是 pi 的 RPC 协议消息.
 */
export type PiStderrLine = { type: "stderr"; text: string };

export type PiLocalEvent = {
    /** 坏的pi std 输出行*/
    type: "pi_stdout_raw";
    text: string;
} | {
    /** 准备启动/正在握手 */
    type: "pi_starting";
} | {
    /** 握手成功，进程可用 */
    type: "pi_ready";
} | {
    /** 启动失败（找不到 CLI / 握手失败 / 超时等） */
    type: "pi_start_failed";
    error: string;
} | {
    /** Pi退出了 */
    type: "pi_exit";
    code: number | null;
    signal: string | null
} | {
    type: "pi_spawn_error";
    text: string
} | PiStderrLine;

/** pi的`相关非标准事件`的type的联合类型 */
export type PiLocalType =
    | "pi_stdout_raw"
    | "pi_starting"
    | "pi_ready"
    | "pi_start_failed"
    | "pi_exit"
    | "pi_spawn_error"
    | "stderr";

/**pi`标准输出`的事件类型 
 *   RpcResponse          - 命令回执({type:"response", command, success, ...})
 *   JsonAgentSessionEvent - 事件流(message_update / tool_execution_end / ...)大头
 *   RpcExtensionUIRequest - pi 扩展要求 UI 交互(select/confirm/input/notify)
*/
export type stdOutEvent = RpcResponse | JsonAgentSessionEvent | RpcExtensionUIResponse | RpcExtensionUIRequest;

/**pi`全部输出`的事件类型 */
export type PiAllEvent = stdOutEvent | PiLocalEvent;
export type PiAllEventHandler = (event: PiAllEvent,) => void;

