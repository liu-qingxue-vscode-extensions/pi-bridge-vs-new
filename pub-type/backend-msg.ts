import { PiAllEvent } from "./pi-type";
import { BackendChatMessage } from "./backend-chat-msg/index";
export type BackendMessage = DebugMessage | BackendChatMessage

export type DebugMessage =
    // debug板子
    {
        kind: "debug-fold"; label: string; count: number; ts: number,
    } | {
        kind: "debug", payload: PiAllEvent, ts: string
    } | { kind: "debug-clear" };
export type Message = {}