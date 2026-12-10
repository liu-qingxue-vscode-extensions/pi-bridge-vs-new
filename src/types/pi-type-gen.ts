// ⚠️ 自动生成，请勿手动修改
// 生成时间: 2026/12/10 09:45:53
// 数据来源: pi-coding-agent/dist/modes/rpc/rpc-types.d.ts
//           pi-coding-agent/dist/modes/json-event.d.ts
//

import type {
  JsonAgentSessionEvent,
  RpcExtensionUIRequest,
  RpcResponse,
} from "@earendil-works/pi-coding-agent";

// =========================================
//  stdout-type 
// =========================================

/** RpcResponse 的 type 字段字面量 (通常只有 "response") */
export const RPC_RESPONSE_TYPES = [
  "response",
] as const;

/** RpcExtensionUIRequest 的 type 字段字面量 (扩展 UI 请求，发生在 stdout 上) */
export const EXTENSION_UI_REQUEST_TYPES = [
  "extension_ui_request",
] as const;

/** JsonAgentSessionEvent 的 type 字段字面量 (流式 session 事件) */
export const JSON_AGENT_SESSION_EVENT_TYPES = [
  "agent_end",
  "agent_settled",
  "agent_start",
  "auto_retry_end",
  "auto_retry_start",
  "bash_execution_update",
  "compaction_end",
  "compaction_start",
  "entry_appended",
  "message_end",
  "message_start",
  "message_update",
  "queue_update",
  "session_info_changed",
  "summarization_retry_attempt_start",
  "summarization_retry_finished",
  "summarization_retry_scheduled",
  "thinking_level_changed",
  "tool_execution_end",
  "tool_execution_start",
  "tool_execution_update",
  "turn_end",
  "turn_start",
] as const;


/** 上面这个联合的运行时白名单 */
export const PI_STDOUT_TYPES = [
    ...RPC_RESPONSE_TYPES,
    ...EXTENSION_UI_REQUEST_TYPES,
    ...JSON_AGENT_SESSION_EVENT_TYPES,
    ] as const;
    
// =========================================
//   RpcResponse.command 和 RpcExtensionUIRequest.method
// =========================================

/**
 * RpcResponse 的 command 字段字面量 —— 仅成功分支 (success: true)。
 *
 * ⚠️ 不包括失败分支 { type: "response"; command: string; success: false; error },
 */
export const RPC_RESPONSE_COMMANDS = [
  "abort",
  "abort_bash",
  "abort_retry",
  "bash",
  "clear_queue",
  "clone",
  "compact",
  "cycle_model",
  "cycle_thinking_level",
  "export_html",
  "follow_up",
  "fork",
  "get_available_models",
  "get_available_thinking_levels",
  "get_commands",
  "get_entries",
  "get_fork_messages",
  "get_last_assistant_text",
  "get_messages",
  "get_session_stats",
  "get_state",
  "get_tree",
  "new_session",
  "prompt",
  "set_auto_compaction",
  "set_auto_retry",
  "set_follow_up_mode",
  "set_model",
  "set_session_name",
  "set_steering_mode",
  "set_thinking_level",
  "steer",
  "switch_session",
] as const;

 /** RpcExtensionUIRequest 的 method 字段字面量 (UI 请求的九种形态) */
export const EXTENSION_UI_REQUEST_METHODS = [
  "confirm",
  "editor",
  "input",
  "notify",
  "select",
  "setStatus",
  "setTitle",
  "setWidget",
  "set_editor_text",
] as const;


// =========================================
//  检验 
// =========================================


/** stdout 上可能出现的全部记录 type（以 pi 包的定义为权威） */
type PiStdoutRecordType =
      | RpcResponse["type"]
      | RpcExtensionUIRequest["type"]
      | JsonAgentSessionEvent["type"];
      
/** 运行时校验：该字符串是否可能是一条 stdout 记录 */
export function isPiStdoutRecordType(s: string): s is PiStdoutRecordType {
  return (PI_STDOUT_TYPES as readonly string[]).includes(s);
}

/** 运行时校验：是否为合法的 RpcResponse.command（仅成功分支）。 */
export function isRpcResponseCommand(s: string): boolean {
  return (RPC_RESPONSE_COMMANDS as readonly string[]).includes(s);
}

/** 运行时校验：是否为合法的 RpcExtensionUIRequest.method */
export function isExtensionUIRequestMethod(s: string): s is RpcExtensionUIRequest["method"] {
  return (EXTENSION_UI_REQUEST_METHODS as readonly string[]).includes(s);
}
