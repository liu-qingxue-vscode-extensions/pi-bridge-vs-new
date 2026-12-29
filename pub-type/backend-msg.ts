import { PiAllEvent } from "./pi-event.js";
import { ChatMessage } from "./backend-chat-msg/index.js";
import { Draft } from "./backend-cmd-msg.js"
import { UiReq as interactionUiReq } from "./backend-interaction-msg.js"
import { SessionInfo } from "./backend-session-msg.js"
import { FieldView as PiSettingFieldView } from "./backend-setting-msg.js"
import { SkillView } from "./backend-skill-msg.js"
import { TourView } from "./backend-tour-msg.js"
/** 独立面板通用控制消息（焦点 / 快捷键键位） */
export type PanelControlMessage =
    | { kind: "focusPanel" }
    | { kind: "panelShortcut"; payload: { key: string } };

export type BackendMessage = DebugMessage | ChatMessage | HistoryMessage
    | CmdCMessage | InteractionMessage | SessionMessage
    | PiSettingMessage | SkillMessage | TourMessage | PanelControlMessage

// 将一个巨大的联合类型按一个字段的取值提出其中一个分支。
export type BackMsg<K extends BackendMessage["kind"]> = Extract<BackendMessage,
    { kind: K }>;
// ================= 定义后端的字段形状 ===========================
/** ------debug板子-------*/
export type DebugMessage =
    {
        kind: "debug-fold"; payload: {
            label: string;
            count: number;
            ts: number
        },
    } | {
        kind: "debug", payload: {
            event: PiAllEvent,
            /** 宿主侧的毫秒时间戳(与 debug-fold.ts 同单位) */
            ts: number
        }
    } | { kind: "debug-clear" };
/** ---------完整的历史(包含压缩)渲染------------ */
export type HistoryMessage =
    {
        kind: "fullHistory"
        /** 和chat的那个保持一致 */
        payload: BackMsg<"snapshot">["payload"]
    } | {
        kind: "historyMeta", payload: {
            name: string;
            path: string;
            messages: number
        }
    };// 还有一个 {kind: "styleVars"} 与chat共用

/** -----------cmd的配置页面---------- */
export type CmdCMessage =
    {
        kind: "commandDraft", payload: {
            draft?: Partial<Draft>;
            isNew: boolean
        }
    } |
    /** 后端疑似没有发过*/
    {
        kind: "commandToast", payload: {
            text: string;
            err: boolean
        }
    };
/** -----------提案--------------- */
export type InteractionMessage = {
    kind: "queue", payload: interactionUiReq[]
}
/**------------会话面板----------- */
export type SessionMessage =
    {
        kind: "sessionList", payload: {
            list?: SessionInfo[];
            currentCwd?: string;
            emptyHint?: string;
        }
    } | {
        kind: "sessionToast", payload: {
            text?: string;
            err?: boolean
        }
    }

/**------------设置面板----------- */
export type PiSettingMessage =
    {
        kind: "settings", payload: {
            path: string;
            groups: { title: string; items: PiSettingFieldView[] }[];
            /** settings.json 解析失败时锁定整个设置面板，禁止保存 */
            locked: boolean;
            lockReason: string | null;
        }
    } | {
        /** 只改了 VS Code 设置时的轻量回执（不整页重载） */
        kind: "settingsSaved"; payload: { keys: string[] };
    } | {
        /** 滚动定位到某个设置项（可带规则对象行 id） */
        kind: "settingsTarget"; payload: { key: string; objectId?: string };
    }//共用了chat的 [styleVars]!
/**------------技能面板----------- */
export type SkillMessage = {
    kind: "skills"; payload: {
        skills: SkillView[];
        clickAction: "send" | "insert";
        dir: string
    }
} | {
    kind: "skillToast"; payload: {
        text: string;
        err: boolean
    };
} | {
    kind: "skillsRefresh"
};
/**------------剧层面板----------- */
export type TourMessage = {
    kind: "tours"; payload: {
        dir: string;
        tours: TourView[];
    }
} | {
    kind: "tourToast"; payload: {
        text: string;
        err: boolean;
    }
};