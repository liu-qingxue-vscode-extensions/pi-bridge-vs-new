/**
 * chat-post.ts - 宿主 → chat webview 消息的强类型发送契约
 *
 * 约定：直接静态调用（如 post("cwd", {...})）由 ChatPost 在编译期校验 kind/payload；
 * 只有协议桥接处（转发动态 BackendMessage）才使用 Chat.postRaw 逃逸口。
 */
import type { ChatMessage } from "../../../pub-type/backend-chat-msg/index.js";

type PayloadOf<M> = M extends { payload: infer P } ? P : undefined;

export type ChatPayload<K extends ChatMessage["kind"]> = PayloadOf<Extract<ChatMessage, { kind: K }>>;

/** 没有 payload 的消息允许省略第二参数；有 payload 的消息必须传匹配 payload */
export type ChatPostArgs<K extends ChatMessage["kind"]> = [ChatPayload<K>] extends [undefined]
    ? [payload?: undefined]
    : [payload: ChatPayload<K>];

export type ChatPost = <K extends ChatMessage["kind"]>(kind: K, ...args: ChatPostArgs<K>) => void;
