import * as piout from "./pi-type-gen.js";
import type { piPkgType } from "./pi-type-gen.js";
import { localPiType } from "./pi-local.js"
export * from "../../pub-type/pi-event.js";
import { PiLocalType } from "../../pub-type/pi-event.js"
export type {
    RpcCommand,
    RpcResponse,
    RpcExtensionUIResponse,
    JsonAgentSessionEvent,
} from "@earendil-works/pi-coding-agent";

export type PiAllType = PiLocalType | piPkgType;

/** pi的事件的type的数组值 */
export const PI_ALL_TYPES = [
    ...piout.PI_RESPONSE_TYPES,
    ...localPiType
] as const
/** 运行时校验:判断type字符是否合法 */
export function isPiType(s: string): s is PiAllType {
    return (PI_ALL_TYPES as readonly string[]).includes(s);
}
