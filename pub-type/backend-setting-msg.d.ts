export interface FieldView {
    key: string;
    label: string;
    desc: string | null;
    kind: "text" | "number" | "boolean" | "select" | "list" | "extlist" | "providers" | "json" | "rules";
    options: {
        value: string;
        label: string;
        title?: string;
        unit?: string;
        min?: number;
        max?: number;
    }[] | null;
    min: number | null;
    max: number | null;
    needsRestart: boolean;
    /** 规则表格的值类型；非 rules 字段为 null */
    ruleValueKind: "number" | "key" | "css" | "color" | null;
    value: unknown;
    exists: boolean;
}


/** 设置分组(支持嵌套: 如 "VS Code" 下按分类有多个子分组 ) */
export interface SettingGroup {
    title: string;
    items: FieldView[];
    /** 子分组(递归; 有子分组时父组自己的 items 一般为空) */
    children?: SettingGroup[];
}
