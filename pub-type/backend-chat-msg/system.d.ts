/** 系统上下文里的一条工具声明（只保留展示需要的字段） */
export interface SystemToolDecl {
    name: string;
    description: string;
    /** 参数 JSON Schema；没有就是 null */
    parameters: unknown | null;
}

/**
 * 一次 role="system" 消息携带的上下文内容
 *   · 初始系统提示：sections 全量 + toolsAdded 初始工具声明
 *   · 后续上下文更新：只有变更的 sections / toolsAdded / toolsRemoved
 *   · sections 值为 null 表示该章节被移除
 */
export interface SystemContextData {
    /** 消息时间（ISO 字符串，没有就是 null） */
    time: string | null;
    sections: Record<string, string | null>;
    toolsAdded: SystemToolDecl[];
    toolsRemoved: string[];
}

/** SnapBlock 里系统块的可选字段（与 SystemContextData 同形） */
export interface SystemBlockFields {
    systemTime?: string | null;
    sections?: Record<string, string | null>;
    toolsAdded?: SystemToolDecl[];
    toolsRemoved?: string[];
}
