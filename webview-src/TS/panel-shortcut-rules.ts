/** panel-shortcut-rules - 面板关闭快捷键纯规则（不碰 DOM/post，可单测） */
export interface PanelCloseShortcutInput {
    key: string;
    expected: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    editable: boolean;
    composing: boolean;
}

/** 是否命中本面板的关闭键（输入框/修饰键/输入法组词不命中） */
export function matchPanelCloseShortcut(input: PanelCloseShortcutInput): boolean {
    if (input.composing || input.editable) return false;
    if (input.ctrlKey || input.metaKey || input.altKey) return false;
    return input.key.toLowerCase() === input.expected.toLowerCase();
}
