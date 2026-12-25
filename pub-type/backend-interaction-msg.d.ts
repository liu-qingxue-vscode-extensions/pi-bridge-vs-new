/** 一个待答问题(由宿主从 extension_ui_request 推来 )*/
export interface UiReq {
    id: string;
    method: Method;
    title: string;
    message?: string;
    options?: string[];
    placeholder?: string;
    prefill?: string;
    timeout?: number;
    /**
     * B33:来源
     *   pi    = 扩展在提问
     *   local = 我们自己的参数收集
     * 只用来换文案 不影响交互逻辑
     */
    source?: "pi" | "local";
    /** B33:本地任务分组(只有 local 才带 前端目前不用 )*/
    taskId?: string;
    /** pi-tool-picker 特殊 editor 请求：渲染成工具勾选表单 */
    toolPicker?: ToolPickerReq;
}

export interface ToolPickerTool {
    name: string;
    description?: string;
    enabled?: boolean;
}

export interface ToolPickerReq {
    version: number;
    multiSelect?: boolean;
    title?: string;
    tools: ToolPickerTool[];
}
/** pi 认识的四种需要回复的 method */
export type Method = "select" | "confirm" | "input" | "editor";