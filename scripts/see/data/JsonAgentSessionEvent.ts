type JsonAgentSessionEvent =
    | {
        type: 'agent_start';
    }
    | {
        type: 'turn_start';
    }
    | {
        type: 'turn_end';
        message: AgentMessage;
        toolResults: Array<{
            role: 'toolResult';
            toolCallId: string;
            toolName: string;
            content: Array<
                | {
                    type: 'text';
                    text: string;
                    textSignature?: undefined | string;
                }
                | {
                    type: 'image';
                    data: string;
                    mimeType: string;
                }
            >;
            details?: undefined | null | string | number | false | true | Array<JsonValue> | JsonObject;
            usage?:
            | undefined
            | {
                input: number;
                output: number;
                cacheRead: number;
                cacheWrite: number;
                cacheWrite1h?: undefined | number;
                reasoning?: undefined | number;
                imageOutput?: undefined | number;
                totalTokens: number;
                cost: {
                    input: number;
                    output: number;
                    cacheRead: number;
                    cacheWrite: number;
                    total: number;
                    totalFromProvider?: undefined | false | true;
                };
            };
            nestedCalls?:
            | undefined
            | {
                calls: Array<{
                    id: string;
                    name: string;
                    arguments?: undefined | JsonObject;
                    argumentsBytes?: undefined | number;
                    status: 'ok' | 'error' | 'unfinished';
                    durationMs?: undefined | number;
                    error?: undefined | string;
                }>;
                complete: false | true;
            };
            isError: false | true;
            timestamp: number;
            durationMs?: undefined | number;
        }>;
    }
    | {
        type: 'message_start';
        message: AgentMessage;
    }
    | {
        type: 'message_end';
        message: AgentMessage;
    }
    | ({
        type: 'tool_execution_start';
        toolCallId: string;
        toolName: string;
        args: any;
    } & {
        parentToolCallId?: undefined | string;
    })
    | ({
        type: 'tool_execution_update';
        toolCallId: string;
        toolName: string;
        args: any;
        partialResult: any;
    } & {
        parentToolCallId?: undefined | string;
    })
    | ({
        type: 'tool_execution_end';
        toolCallId: string;
        toolName: string;
        result: any;
        isError: false | true;
        durationMs?: undefined | number;
    } & {
        parentToolCallId?: undefined | string;
    })
    | {
        type: 'agent_end';
        messages: Array<AgentMessage>;
        willRetry: false | true;
    }
    | {
        type: 'agent_settled';
        aborted: false | true;
    }
    | {
        type: 'queue_update';
        steering: Array<string>;
        followUp: Array<string>;
    }
    | {
        type: 'compaction_start';
        reason: 'manual' | 'threshold' | 'overflow';
    }
    | {
        type: 'entry_appended';
        entry: SessionEntry;
    }
    | {
        type: 'session_info_changed';
        name: undefined | string;
    }
    | {
        type: 'thinking_level_changed';
        level: ThinkingLevel;
    }
    | {
        type: 'compaction_end';
        reason: 'manual' | 'threshold' | 'overflow';
        result:
        | undefined
        | {
            summary: string;
            firstKeptEntryId: string;
            tokensBefore: number;
            estimatedTokensAfter?: undefined | number;
            usage?:
            | undefined
            | {
                input: number;
                output: number;
                cacheRead: number;
                cacheWrite: number;
                cacheWrite1h?: undefined | number;
                reasoning?: undefined | number;
                imageOutput?: undefined | number;
                totalTokens: number;
                cost: {
                    input: number;
                    output: number;
                    cacheRead: number;
                    cacheWrite: number;
                    total: number;
                    totalFromProvider?: undefined | false | true;
                };
            };
            details?: unknown;
        };
        aborted: false | true;
        willRetry: false | true;
        errorMessage?: undefined | string;
    }
    | {
        type: 'auto_retry_start';
        attempt: number;
        maxAttempts: number;
        delayMs: number;
        errorMessage: string;
    }
    | {
        type: 'auto_retry_end';
        success: false | true;
        attempt: number;
        finalError?: undefined | string;
    }
    | {
        type: 'summarization_retry_scheduled';
        attempt: number;
        maxAttempts: number;
        delayMs: number;
        errorMessage: string;
    }
    | {
        type: 'summarization_retry_attempt_start';
        source: 'branchSummary';
    }
    | {
        type: 'summarization_retry_attempt_start';
        source: 'compaction';
        reason: 'manual' | 'threshold' | 'overflow';
    }
    | {
        type: 'summarization_retry_finished';
    }
    | {
        type: 'bash_execution_update';
        id?: undefined | string;
        delta: string;
    }
    | JsonMessageUpdateEvent;