import { BackendChatMessage, BackendMessage } from "../../../pub-type/backend-msg";

// 定义一个辅助工具：给定联合类型 T 和字段值 K，提取对应类型
export type BackMsg<K extends BackendChatMessage["kind"]> =
    Extract<BackendChatMessage, { kind: K }>;
export { BackendChatMessage, BackendMessage }