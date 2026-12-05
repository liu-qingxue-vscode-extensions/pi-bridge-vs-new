import { PiAllEvent } from "./pi-type";
import { ChatMessage } from "./backend-chat-msg/index";

export type BackendMessage = DebugMessage | ChatMessage | HistoryMessage

// 将一个巨大的联合类型按一个字段的取值提出其中一个分支。
export type BackMsg<K extends BackendMessage["kind"]> = Extract<BackendMessage,
    { kind: K }>;

/** debug板子*/
export type DebugMessage =
    {
        kind: "debug-fold"; label: string; count: number; ts: number,
    } | {
        kind: "debug", payload: PiAllEvent, ts: string
    } | { kind: "debug-clear" };
/**完整的历史(包含压缩)渲染 */
export type HistoryMessage =
    {
        kind: "fullHistory"
        /** 和chat的那个保持一致 */
        payload: BackMsg<"snapshot">["payload"]
    } | {
        kind: "historyMeta", payload: {
            name: string;
            path: string;
            messages: number
        }
    };// 还有一个 {kind: "styleVars"} 与chat共用