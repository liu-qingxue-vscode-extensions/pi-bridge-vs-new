import * as piout from "./pi-type-gen.js";
import type { piPkgType } from "./pi-type-gen.js";
import { localPiType } from "./pi-local.js"
export * from "../../pub-type/pi-event.js"
export type {
    RpcCommand,
    RpcResponse,
    RpcExtensionUIResponse,
    JsonAgentSessionEvent,
} from "@earendil-works/pi-coding-agent";
import type {
    RpcResponse,
    JsonAgentSessionEvent,
} from "@earendil-works/pi-coding-agent";
/**
 * 来自 pi 进程 stderr 的一行(诊断信息 / 错误)
 *
 * 它不是 pi 的 RPC 协议消息,而是我们从进程的第三通道(stderr)捕获的.
 * 纳入类型空间的原因:它是 pi 对我们的输出,必须能被前端展示(不得被"捂着").
 */
export type PiStderrLine = { type: "stderr"; text: string };

export type PiLocalEvent = {
    /** 坏的pi std 输出行*/
    type: "pi_stdout_raw";
    text: string;
} | {
    /** Pi退出了 */
    type: "pi_exit";
    code: number | null;
    signal: string | null
} | {
    type: "pi_spawn_error";
    text: string
} | PiStderrLine;


/**pi的事件类型 */
export type PiAllEvent = RpcResponse | JsonAgentSessionEvent | PiLocalEvent;
export type PiAllEventHandler = (event: PiAllEvent,) => void;
export type stdOutEvent = RpcResponse | JsonAgentSessionEvent;

/** pi的事件的type的联合类型 */
type OtherType = "pi_stdout_raw" | "pi_exit" | "pi_spawn_error" | "stderr";
export type PiAllType = OtherType | piPkgType;


/** pi的事件的type的数组值 */
export const PI_ALL_TYPES = [
    ...piout.PI_RESPONSE_TYPES,
    ...localPiType
] as const
/** 运行时校验:判断type字符是否合法 */
export function isPiType(s: string): s is PiAllType {
    return (PI_ALL_TYPES as readonly string[]).includes(s);
}
