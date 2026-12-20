export interface FieldView {
    key: string;
    label: string;
    desc: string | null;
    kind: "text" | "number" | "boolean" | "select" | "list" | "extlist" | "providers";
    options: { value: string; label: string; title?: string }[] | null;
    min: number | null;
    max: number | null;
    needsRestart: boolean;
    value: unknown;
    exists: boolean;
}
