
// ================= chat =========================
// railCommands
export type CmdItem = {
    id: string;
    label: string;
    hint?: string;
    icon?: string;
    /** B33:data URI 兜底(宿主给的 不走网络 )*/
    iconData?: string;
    type: "button" | "group";
    command?: string;
    lockCommand?: boolean;
    fields?: {
        id: string;
        label: string;
        kind: "fixed" | "select" | "any";
        value?: string;
        options?: string[];
        subType?: "text" | "number";
    }[];
    inputMode?: "serial" | "panel";
    children?: CmdItem[];
}
// proposalList
export interface ProposalItem {
    proposalId: string;
    file: string;
    startLine?: number;
    endLine?: number;
    status: "pending" | "accepted" | "rejected";
    invalid?: string;
}
// SnapBlock
/**
 * 气泡快照的形状(对应插件端 Bubble )
 * B40:工具字段[继承共享定义 ToolBlockFields]不再手写一份
 *   (B39 就是这里和 ToolData 两份手写 ⇒ 漏传 details ⇒ diff 画不出来)
 */
export interface SnapBlock extends ToolBlockFields, CompactionFields {
    type: string;
    text?: string;
}
/**
 * B40:工具块的[共享字段]- 宿主气泡 / 快照块 / 前端渲染入口 三者唯一来源
 *
 * [为什么要抽出来]
 *   这几个字段原先在[四个地方]各手写一遍:
 *     Block(宿主)· SnapBlock(前端快照)· ToolData(前端渲染入口)· ToolSnapshotData
 *   而且命名还不一致(宿主 resultIsError 前端 isError)
 *   ⇒ "某处漏一个字段"或"两处名字对不上"是必然 而且 grep 看不出来
 *      (B39 的 bug 就是这样:edit 的 details 在快照路径漏传 ⇒ diff 画不出来)
 *
 * ⇒ 现在[加字段只改这里]三处自动同步 ⇒ 编译期就能发现问题
 */
export interface ToolBlockFields {
    // ===== 身份 =====
    /** 工具名 */
    toolName?: string;
    /** 调用 id(把「工具结果消息」关联回这个块的关键)*/
    toolCallId?: string;

    // ===== 参数(toolcall_* 阶段)=====
    /** 参数拼装完毕 */
    toolDone?: boolean;
    /** 参数的原始 JSON 文本(流式拼装中 仅宿主备查)*/
    argsText?: string;
    /** 解析后的参数对象 */
    args?: unknown;

    // ===== 结果(toolResult 消息)=====
    /** 结果内容 parts(原样 → 前端按 type 分发渲染)*/
    resultParts?: unknown[];
    /** 结果是否为错误(名字以宿主为准 前端不再翻译成 isError)*/
    resultIsError?: boolean;
    /** edit 的结果附加信息(diff / patch)- 丢了 ⇒ diff 画不出来 */
    details?: unknown;

    // ===== 执行阶段(tool_execution_*)=====
    /** 执行中的实时输出(累积全文 不是增量)*/
    partialParts?: unknown[];
    /** 是否正在执行 */
    executing?: boolean;
}

/**
 * B46:压缩块的字段
*
* [为什么要独立一个气泡类型]
*   压缩摘要[不是任何人的话]也不属于某个工具
*   强行塞进 text 气泡会错位(它出现在历史最前面 而它是"后来才发生的事")
*
 * [它代表什么]
 *   此时刻之前的所有对话[已被压缩成这段摘要]之后的才是原文
 */
export interface CompactionFields {
    /** 摘要正文(markdown 源文 前端渲染 )*/
    summary?: string;
    /** 压缩前的 token 数(显示 "已压缩 ≈N tokens" )*/
    tokensBefore?: number;
    /** 压缩发生的时间(ISO 串)*/
    time?: string;
    /** 块 id(跳转编辑器时靠它从宿主找回这个块 前端自己生成 )*/
    compId?: string;
}
// patch
/**
 * B39:工具气泡的[数据]- 前端唯一的权威状态
 *   以前这些字段散在 DOM 的 dataset 和几条渲染路径里 没有一份权威数据
 *
 * B40:字段本体[Pick 自共享定义 ToolBlockFields]不再手写
 *   ⇒ 宿主改了字段名/加了字段 ⇒ 这里自动跟着变(对不上就编译错误)
 *   ⚠️ 命名也统一了:用宿主的 resultIsError(原先前端自己叫 isError 那种翻译是漏字段的温床)
 */
export type ToolData = Pick<
    ToolBlockFields,
    "args" | "resultParts" | "resultIsError" | "details" | "partialParts" | "executing"
> & {
    /** bash 的命令主体(宿主用 bash-parser 解析后推来 不在共享字段里)*/
    commands?: string[];
};
export type Patch =
    {
        kind: "startBubble"; role: "user" | ""; text: string;
    }
    | { kind: "append"; block: "thinking" | "text"; text: string; }
    | {
        kind: "endBubble"; stopReason?: "aborted" | "length" | "error";
        usage: {
            input?: number;
            output?: number;
            cacheRead?: number;
            totalTokens?: number;
            cost?: { total?: number };
        };
        /** 没用????? */
        model: string;
    }
    | {
        kind: "retryNotice";
        /** 自定义的嵌套一层 */
        retryPatch: {
            attempt?: number;
            maxAttempts?: number;
            delayMs?: number;
            message?: string;
            final?: boolean;
            success?: boolean;
        }
    }
    | {
        kind: "compactionBubble";
        compactionData: {
            compId?: string;
            summary: string;
            tokensBefore?: number;
            time?: string;
        }
    }
    | {
        kind: "compaction"; phase: "start" | "end";
        data: {
            reason?: string;
            aborted?: boolean;
            willRetry?: boolean;
            errorMessage?: string;
            tokensBefore?: number;
            tokensAfter?: number;
        }
    }
    | { kind: "toolStart"; callId: string; name: string }
    | { kind: "thinkStart" }
    | { kind: "thinkEnd" }
    | { kind: "toolArgs"; text: string }
    | { kind: "toolEnd"; args: ToolData }
    | { kind: "toolResult"; callId: string; args: ToolData }
    | { kind: "toolExecStart"; callId: string; args: ToolData }
    | { kind: "toolExecUpdate"; callId: string; args: ToolData }
    | { kind: "toolExecEnd"; callId: string; args: ToolData }
    | {
        kind: "notice";
        uiNotice: {
            id: number;
            text: string;
            level: string;
            time: number;
        }
    }
    | { kind: "noticeRemove"; id: number }
    ;