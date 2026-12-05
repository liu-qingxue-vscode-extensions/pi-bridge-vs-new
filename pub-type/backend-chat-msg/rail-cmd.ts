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