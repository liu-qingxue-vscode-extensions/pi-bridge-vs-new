import { BackendMessage } from "../../pub-type/backend-msg.js";

export * from "../../pub-type/backend-chat-msg/index.js"
export * from "../../pub-type/backend-msg.js"

// 定义一个辅助工具：给定联合类型 T 和字段值 K，提取对应类型
export type BackMsg<K extends BackendMessage["kind"]> =
    Extract<BackendMessage, { kind: K }>;