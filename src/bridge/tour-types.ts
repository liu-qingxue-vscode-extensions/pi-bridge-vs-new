export interface StepInput {
    file: string;
    /** 1-based */
    line: number;
    /** 1-based，可选 */
    endLine?: number;
    note: string;
}

export interface TourStep extends StepInput {
    /** 创建/更新这一帧时的 Git commit（每帧独立绑定） */
    commit: string;
    /** 最近一次校验找不到对应代码时标记失效 */
    broken?: boolean;
    brokenReason?: string;
}

export interface Tour {
    version: 1;
    id: string;
    title: string;
    createdAt: string;
    updatedAt?: string;
    steps: TourStep[];
}

export interface TourSummary {
    id: string;
    title: string;
    createdAt: string;
    updatedAt?: string;
    stepCount: number;
    brokenCount: number;
}

export interface TourOutlineStep {
    index: number;
    file: string;
    line: number;
    endLine?: number;
    commit: string;
    broken?: boolean;
    brokenReason?: string;
    notePreview: string;
}

export interface TourOutline extends TourSummary {
    steps: TourOutlineStep[];
}

export type TourEditOp =
    | { op: "set_title"; title: string }
    | {
          op: "patch_step";
          index: number;
          note?: string;
          file?: string;
          line?: number;
          endLine?: number | null;
      }
    | { op: "replace_step"; index: number; step: StepInput }
    | { op: "insert"; after: number; step: StepInput }
    | { op: "append"; steps: StepInput[] }
    | { op: "delete"; index: number }
    | { op: "move"; from: number; to: number };

export interface FrameResolution {
    ok: boolean;
    file?: string;
    line?: number;
    endLine?: number;
    relocated?: boolean;
    reason?: string;
}
