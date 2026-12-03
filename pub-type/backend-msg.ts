import { PiAllEvent } from "./pi-type";
export type BackendMessage =
    // debug板子
    {
        kind: "debug-fold"; label: string; count: number; ts: number,
    } | {
        kind: "debug", payload: PiAllEvent, ts: string
    } | { kind: "debug-clear" };
// 
;