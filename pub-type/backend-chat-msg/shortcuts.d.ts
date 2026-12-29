/** 聊天区单键快捷键配置（值均为单个字符） */
export interface ChatShortcutConfig {
    sessions: string;
    settings: string;
    skills: string;
    tours: string;
    noticeboard: string;
    fontIncrease: string;
    fontDecrease: string;
    editInput: string;
    /** 已配置自由按钮 id → 单键（动态对象，来自 commands.buttons） */
    freeButtons: Record<string, string>;
}
