export interface FieldView {
    key: string;
    label: string;
    desc?: string;
    kind: "text" | "number" | "boolean" | "select" | "list" | "extlist" | "providers";
    options?: { value: string; label: string; title?: string }[];
    min?: number;
    max?: number;
    needsRestart?: boolean;
    value: unknown;
    exists?: boolean;
}