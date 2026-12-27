/**
 * protocol/patches/misc.ts - 状态/通知类 ChatPatch 处理器
 */
import { applyExtStatus } from "../../ext-status.js";
import { appendNotice, removeNotice } from "../../noticeboard.js";
import type { ChatPatch } from "../../../back-type.js";

export function handleMiscPatch(patch: ChatPatch): boolean {
    switch (patch.kind) {
        case "extStatus":
            applyExtStatus(patch.key, patch.text);
            return true;
        case "notice":
            // 新通知(extension_ui_request.notify / stderr)
            appendNotice(patch.uiNotice);
            return true;
        case "noticeRemove":
            // 插件端确认移除(回显)
            removeNotice(patch.id);
            return true;
        default:
            return false;
    }
}
