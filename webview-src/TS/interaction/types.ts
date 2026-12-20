/** types.ts - 交互面板前端用的类型(B26)*/

export type * from "../../../pub-type/backend-interaction-msg.js"

/**
 * 一个答复
 *   · select / input / editor → value
 *   · confirm               → confirmed
 *   · 用户取消               → cancelled
 */
export interface UiRes {
    value?: string;
    confirmed?: boolean;
    cancelled?: boolean;
}
