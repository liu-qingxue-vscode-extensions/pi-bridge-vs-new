/** 扩展 setStatus 注册的状态项（聊天输入区状态栏） */
export interface ExtStatusItem {
    /** 扩展传给 ctx.ui.setStatus 的 key（注册后位置固定） */
    key: string;
    /** 当前状态文本；null = 已清空（位置仍保留，避免后续项跳动） */
    text: string | null;
}
