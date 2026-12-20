import { PI_STDOUT_TYPES } from "./pi-type-gen.js";
export type * from "./pi-type-gen.js"

import { PiLocalType } from "../../pub-type/pi-event.js"
export type * from "../../pub-type/pi-event.js";

import { localPiType } from "./pi-local.js"


export type piPkgType = (typeof PI_STDOUT_TYPES)[number];
export type PiAllType = PiLocalType | piPkgType;

/** pi的事件的type的数组值 */
export const PI_ALL_TYPES = [
    ...PI_STDOUT_TYPES,
    ...localPiType
] as const
/** 运行时校验:判断type字符是否合法 */
export function isPiType(s: string): s is PiAllType {
    return (PI_ALL_TYPES as readonly string[]).includes(s);
}
